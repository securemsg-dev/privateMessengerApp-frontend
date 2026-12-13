/**
 * store/slices/translationSlice.ts
 * ─────────────────────────────────
 * On-device message translations (services/translate.ts), keyed by message
 * id. Kept apart from chatSlice so message reconciliation (upsertMessage,
 * loadMessagesThunk) is untouched.
 *
 * Saved per conversation in the on-device cache (services/cache.ts, wiped on
 * logout with the rest of it) so a reopened chat shows its translations
 * instantly. A deleted message or chat loses its translations, in memory and
 * on disk.
 */
import {
  createAsyncThunk,
  createListenerMiddleware,
  createSlice,
  isAnyOf,
  PayloadAction,
  UnknownAction,
} from '@reduxjs/toolkit';

import { cacheGet, cacheSet, CACHE_KEYS } from '../../services/cache';
import {
  Connection,
  DOWNLOAD_TIMEOUT_MS,
  downloadModels,
  hasTranslatableText,
  identifyLanguage,
  isSupportedLanguage,
  isTranslationError,
  LangCode,
  missingModels,
  normalizeLanguageTag,
  translateText,
  TranslationErrorCode,
} from '../../services/translate';
import {
  confirmDeleteFromLoginThunk,
  deleteAccountThunk,
  forceLogout,
  logoutThunk,
} from './authSlice';
import {
  deleteSelectedConversationsThunk,
  hydrateMessagesThunk,
  loadMessagesThunk,
  loadOlderMessagesThunk,
  markMessageDeletedForEveryone,
  Message,
  refreshConversationThunk,
  removeConversation,
  removeMessage,
} from './chatSlice';

/* ── Types ─────────────────────────────────────────────── */

export interface Translation {
  conversationId: string;
  text: string;
  from: LangCode;
  to: LangCode;
  /** "Show original" toggle. Not saved: a reopened chat shows the translation. */
  showOriginal: boolean;
}

/** What the cache holds per conversation: { [messageId]: SavedTranslation }. */
export type SavedTranslation = Pick<Translation, 'text' | 'from' | 'to'>;

export interface TranslationState {
  byMessageId: Record<string, Translation>;
  /** Translating right now (inline spinner). */
  pending: Record<string, true>;
  /** Why the last attempt failed. 'model_missing' is never stored — the UI asks to download instead. */
  errors: Record<string, TranslationErrorCode>;
  /** Language packs being downloaded to translate this message (inline spinner). */
  downloading: Record<string, LangCode[]>;
}

/** Why translateMessageThunk stopped, with what the UI needs to react. */
export interface TranslateFailure {
  code: TranslationErrorCode;
  /** The message's language, when known ("Download Korean?", "already in English"). */
  from?: LangCode;
  /** Language packs to download before trying again ('model_missing'). */
  missing?: LangCode[];
}

const initialState: TranslationState = {
  byMessageId: {},
  pending: {},
  errors: {},
  downloading: {},
};

type WithTranslation = { translation: TranslationState };
type WithChat = { chat: { activeMessages: Message[]; activeConversationId: string | null } };

/* ── Cache ─────────────────────────────────────────────── */

// Read-modify-write per conversation, one at a time, so updates never race.
const cacheWrites = new Map<string, Promise<void>>();

// Bumped when sign-out (or account deletion) starts: a write still queued
// from the old session is dropped, so it can't land after clearCache().
let session = 0;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function updateSaved(
  conversationId: string,
  change: (saved: Record<string, SavedTranslation>) => void,
): Promise<void> {
  const key = CACHE_KEYS.translations(conversationId);
  const mySession = session;
  const run = (cacheWrites.get(conversationId) ?? Promise.resolve()).then(async () => {
    if (mySession !== session) return;
    const stored = await cacheGet<Record<string, SavedTranslation>>(key);
    const saved = isRecord(stored) ? stored : {};
    change(saved);
    if (mySession !== session) return;
    if (stored || Object.keys(saved).length > 0) await cacheSet(key, saved);
  });
  cacheWrites.set(conversationId, run.catch(() => undefined));
  return run;
}

const isSaved = (v: unknown): v is SavedTranslation =>
  !!v &&
  typeof (v as SavedTranslation).text === 'string' &&
  typeof (v as SavedTranslation).from === 'string' &&
  typeof (v as SavedTranslation).to === 'string';

/* ── Thunks ────────────────────────────────────────────── */

/**
 * Detect the message's language (unless `from` is given, e.g. on the retry
 * after a download) and translate it into `to`. Rejects with a
 * TranslateFailure; on 'model_missing' the caller asks the user, downloads
 * `missing`, then dispatches again with `from`.
 */
export const translateMessageThunk = createAsyncThunk<
  { messageId: string; translation: Translation },
  { message: Pick<Message, 'id' | 'conversationId' | 'content'>; to: LangCode; from?: LangCode },
  { state: WithTranslation & WithChat; rejectValue: TranslateFailure }
>(
  'translation/translate',
  async ({ message, to, from }, { getState, rejectWithValue }) => {
    let source: LangCode | null = from ? normalizeLanguageTag(from) : null;
    try {
      if (!hasTranslatableText(message.content)) return rejectWithValue({ code: 'unsupported' });
      source = source ?? (await identifyLanguage(message.content));
      if (!source) return rejectWithValue({ code: 'undetected' });
      const target = normalizeLanguageTag(to) ?? to;
      if (source === target) return rejectWithValue({ code: 'same_language', from: source });
      if (!isSupportedLanguage(source) || !isSupportedLanguage(target)) {
        return rejectWithValue({ code: 'unsupported', from: source });
      }
      const missing = await missingModels(source, target);
      if (missing.length > 0) return rejectWithValue({ code: 'model_missing', from: source, missing });

      const text = await translateText(message.content, source, target);
      // Deleted while it was being translated: deleted messages aren't translatable.
      // Only the open chat's messages are known; if the user left the chat
      // meanwhile (a pack download can take minutes) the translation is kept,
      // and a later delete still removes it.
      const chat = getState().chat;
      const current = chat.activeMessages.find((m) => m.id === message.id);
      const deleted = current ? !!current.deletedAt : chat.activeConversationId === message.conversationId;
      if (deleted) return rejectWithValue({ code: 'unsupported', from: source });
      return {
        messageId: message.id,
        translation: {
          conversationId: message.conversationId,
          text,
          from: source,
          to: target,
          showOriginal: false,
        },
      };
    } catch (e) {
      return rejectWithValue({
        code: isTranslationError(e) ? e.code : 'failed',
        from: source ?? undefined,
      });
    }
  },
  { condition: ({ message }, { getState }) => !getState().translation.pending[message.id] },
);

/**
 * Download the language packs a message needs (translateMessageThunk
 * rejected with 'model_missing'). `connection` picks how long to wait.
 */
export const downloadLanguagesThunk = createAsyncThunk<
  void,
  { messageId: string; langs: LangCode[]; connection?: Exclude<Connection, 'offline'> },
  { rejectValue: { code: TranslationErrorCode } }
>('translation/downloadLanguages', async ({ langs, connection = 'cellular' }, { rejectWithValue }) => {
  try {
    await downloadModels(langs, { wifiOnly: false, timeoutMs: DOWNLOAD_TIMEOUT_MS[connection] });
  } catch (e) {
    return rejectWithValue({ code: isTranslationError(e) ? e.code : 'download_failed' });
  }
});

/**
 * Load a conversation's saved translations (call when the chat opens).
 * Translations of messages already known to be deleted are dropped, on disk too.
 */
export const hydrateTranslationsThunk = createAsyncThunk<
  { conversationId: string; saved: Record<string, SavedTranslation> },
  string,
  { state: WithChat }
>('translation/hydrate', async (conversationId, { getState }) => {
  const stored = await cacheGet<unknown>(CACHE_KEYS.translations(conversationId));
  const deleted = new Set(
    getState()
      .chat.activeMessages.filter((m) => m.deletedAt)
      .map((m) => m.id),
  );
  const saved: Record<string, SavedTranslation> = {};
  const dropped: string[] = [];
  for (const [id, value] of Object.entries(isRecord(stored) ? stored : {})) {
    if (isSaved(value) && !deleted.has(id)) saved[id] = value;
    else dropped.push(id);
  }
  if (dropped.length > 0) {
    // Not awaited: nothing may run between reading chat state and returning.
    void updateSaved(conversationId, (s) => dropped.forEach((id) => delete s[id])).catch(
      () => undefined,
    );
  }
  return { conversationId, saved };
});

/* ── Slice ─────────────────────────────────────────────── */

const sessionEnded = isAnyOf(
  logoutThunk.fulfilled,
  forceLogout,
  deleteAccountThunk.fulfilled,
  confirmDeleteFromLoginThunk.fulfilled,
);

function forget(state: TranslationState, messageId: string) {
  delete state.byMessageId[messageId];
  delete state.pending[messageId];
  delete state.errors[messageId];
  delete state.downloading[messageId];
}

function forgetDeleted(state: TranslationState, messages: Message[]) {
  for (const m of messages) if (m.deletedAt) forget(state, m.id);
}

/** Conversations the action deleted, or that we lost access to. */
function goneConversations(action: UnknownAction): string[] {
  if (removeConversation.match(action)) return [action.payload.id];
  if (deleteSelectedConversationsThunk.fulfilled.match(action)) return action.payload;
  if (refreshConversationThunk.fulfilled.match(action) && !action.payload.conversation) {
    return [action.payload.id];
  }
  return [];
}

const conversationGone = isAnyOf(
  removeConversation,
  deleteSelectedConversationsThunk.fulfilled,
  refreshConversationThunk.fulfilled,
);

const translationSlice = createSlice({
  name: 'translation',
  initialState,
  reducers: {
    /** "Show original" ⇄ "Show translation". */
    toggleShowOriginal(state, action: PayloadAction<string>) {
      const t = state.byMessageId[action.payload];
      if (t) t.showOriginal = !t.showOriginal;
    },
    clearTranslationError(state, action: PayloadAction<string>) {
      delete state.errors[action.payload];
    },
    /** Drop a translation that no longer applies (e.g. made into an earlier app language). */
    dropTranslation(state, action: PayloadAction<string>) {
      delete state.byMessageId[action.payload];
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(translateMessageThunk.pending, (state, action) => {
        const id = action.meta.arg.message.id;
        state.pending[id] = true;
        delete state.errors[id];
      })
      .addCase(translateMessageThunk.fulfilled, (state, action) => {
        const { messageId, translation } = action.payload;
        delete state.pending[messageId];
        state.byMessageId[messageId] = translation;
      })
      .addCase(translateMessageThunk.rejected, (state, action) => {
        if (action.meta.condition) return; // skipped: already translating
        const id = action.meta.arg.message.id;
        delete state.pending[id];
        const code = action.payload?.code ?? 'failed';
        if (code !== 'model_missing') state.errors[id] = code;
      })
      .addCase(downloadLanguagesThunk.pending, (state, action) => {
        state.downloading[action.meta.arg.messageId] = action.meta.arg.langs;
      })
      .addCase(downloadLanguagesThunk.fulfilled, (state, action) => {
        delete state.downloading[action.meta.arg.messageId];
      })
      .addCase(downloadLanguagesThunk.rejected, (state, action) => {
        delete state.downloading[action.meta.arg.messageId];
      })
      .addCase(hydrateTranslationsThunk.fulfilled, (state, action) => {
        const { conversationId, saved } = action.payload;
        for (const [id, t] of Object.entries(saved)) {
          // A translation made in this session is newer than the saved one.
          if (!state.byMessageId[id]) {
            state.byMessageId[id] = { conversationId, ...t, showOriginal: false };
          }
        }
      })
      // A deleted message takes its translation with it.
      .addCase(markMessageDeletedForEveryone, (state, action) => {
        forget(state, action.payload.messageId);
      })
      .addCase(removeMessage, (state, action) => {
        forget(state, action.payload.messageId);
      })
      .addCase(loadMessagesThunk.fulfilled, (state, action) => {
        forgetDeleted(state, action.payload.messages);
      })
      .addCase(loadOlderMessagesThunk.fulfilled, (state, action) => {
        forgetDeleted(state, action.payload.messages);
      })
      .addCase(hydrateMessagesThunk.fulfilled, (state, action) => {
        if (action.payload) forgetDeleted(state, action.payload.messages);
      })
      .addMatcher(conversationGone, (state, action) => {
        const gone = new Set(goneConversations(action));
        for (const [id, t] of Object.entries(state.byMessageId)) {
          if (gone.has(t.conversationId)) forget(state, id);
        }
      })
      // Session ended: nothing of this account's translations stays in memory
      // (the cache files go with clearCache()).
      .addMatcher(sessionEnded, () => initialState);
  },
});

export const { toggleShowOriginal, clearTranslationError, dropTranslation } = translationSlice.actions;

export default translationSlice.reducer;

/* ── Keep the cache in step with the slice ─────────────── */

/**
 * Saves translations added, changed or dropped by any action to their
 * conversation's cache file. Toggling "Show original" writes nothing; nor do
 * loading from the cache and signing out (clearCache wipes the files).
 */
export const translationCacheListener = createListenerMiddleware();

translationCacheListener.startListening({
  predicate: (action: UnknownAction, current, previous) =>
    !sessionEnded(action) &&
    !hydrateTranslationsThunk.fulfilled.match(action) &&
    (current as WithTranslation).translation.byMessageId !==
      (previous as WithTranslation).translation.byMessageId,
  effect: async (_action, api) => {
    const before = (api.getOriginalState() as WithTranslation).translation.byMessageId;
    const after = (api.getState() as WithTranslation).translation.byMessageId;

    const changes = new Map<string, { upsert: Record<string, SavedTranslation>; remove: string[] }>();
    const changesFor = (conversationId: string) => {
      let c = changes.get(conversationId);
      if (!c) changes.set(conversationId, (c = { upsert: {}, remove: [] }));
      return c;
    };
    for (const [id, old] of Object.entries(before)) {
      if (!after[id]) changesFor(old.conversationId).remove.push(id);
    }
    for (const [id, t] of Object.entries(after)) {
      const old = before[id];
      if (!old || old.text !== t.text || old.from !== t.from || old.to !== t.to) {
        changesFor(t.conversationId).upsert[id] = { text: t.text, from: t.from, to: t.to };
      }
    }

    await Promise.all(
      [...changes].map(([conversationId, { upsert, remove }]) =>
        updateSaved(conversationId, (saved) => {
          for (const id of remove) delete saved[id];
          Object.assign(saved, upsert);
        }),
      ),
    );
  },
});

/** A deleted (or no longer accessible) chat's saved translations go with it. */
translationCacheListener.startListening({
  matcher: conversationGone,
  effect: async (action) => {
    await Promise.all(
      goneConversations(action).map((conversationId) =>
        updateSaved(conversationId, (saved) => {
          for (const id of Object.keys(saved)) delete saved[id];
        }),
      ),
    );
  },
});

translationCacheListener.startListening({
  matcher: isAnyOf(
    logoutThunk.pending,
    forceLogout,
    deleteAccountThunk.pending,
    confirmDeleteFromLoginThunk.pending,
  ),
  effect: () => {
    session += 1;
  },
});
