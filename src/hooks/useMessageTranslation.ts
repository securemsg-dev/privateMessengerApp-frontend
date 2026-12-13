/**
 * hooks/useMessageTranslation.ts
 * ───────────────────────────────
 * "Translate" in a message's long-press menu: translate on the phone, ask
 * before downloading a language pack, and explain why when it can't.
 * Message text never leaves the phone (services/translate.ts).
 */
import { useDispatch, useSelector, useStore } from 'react-redux';
import { Alert } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { AppDispatch, RootState } from '../store';
import { Message } from '../store/slices/chatSlice';
import { selectTranslateTo } from '../store/slices/settingsSlice';
import {
  clearTranslationError,
  downloadLanguagesThunk,
  dropTranslation,
  toggleShowOriginal,
  translateMessageThunk,
} from '../store/slices/translationSlice';
import {
  APPROX_PACK_MB,
  Connection,
  getConnection,
  hasTranslatableText,
  isTranslationAvailable,
} from '../services/translate';
import { languageLabel } from '../i18n/languages';

/** What the long-press menu offers for a message. */
export type TranslateMenuItem = 'translate' | 'showOriginal' | 'showTranslation' | null;

type T = (key: string, options?: Record<string, unknown>) => string;

export interface Prompts {
  notify(title: string, body?: string): void;
  /** Resolves true when the user picks `confirmLabel`. */
  confirm(title: string, body: string, confirmLabel: string, cancelLabel: string): Promise<boolean>;
}

/**
 * Only other people's text messages with real words in them. Not: my own,
 * voice, photos, videos, documents, view-once, deleted, system lines.
 */
export function canTranslate(m: Message, isMine: boolean): boolean {
  return (
    isTranslationAvailable() &&
    !isMine &&
    m.type === 'text' &&
    !m.deletedAt &&
    !m.viewOnce &&
    hasTranslatableText(m.content)
  );
}

/**
 * Menu-item press: toggle an existing translation, or translate. A missing
 * language pack downloads straight away on Wi-Fi; on mobile data the user
 * is asked first; offline they're told to connect.
 */
export async function translateMessage(
  message: Pick<Message, 'id' | 'conversationId' | 'content'>,
  deps: {
    dispatch: AppDispatch;
    getState: () => RootState;
    t: T;
    prompts: Prompts;
    getConnection?: () => Promise<Connection>;
  },
): Promise<void> {
  const { dispatch, getState, t, prompts } = deps;
  const state = getState();
  const to = selectTranslateTo(state);
  // A translation into an earlier app language is redone into the current one.
  const existing = state.translation.byMessageId[message.id];
  if (existing && existing.to === to) {
    dispatch(toggleShowOriginal(message.id));
    return;
  }
  const name = (code: string) => languageLabel(t, code);

  let result = await dispatch(translateMessageThunk({ message, to }));

  if (translateMessageThunk.rejected.match(result) && result.payload?.code === 'model_missing') {
    const { from, missing = [] } = result.payload;
    const names = missing.map(name);
    const language =
      names.length > 1 ? t('translate.twoLanguages', { first: names[0], second: names[1] }) : names[0];
    const connection = await (deps.getConnection ?? getConnection)();
    if (connection === 'offline') {
      prompts.notify(t('translate.offlineTitle'), t('translate.offlineBody', { language }));
      return;
    }
    if (connection === 'cellular') {
      const ok = await prompts.confirm(
        t('translate.downloadTitle', { language }),
        t('translate.downloadBody', { size: APPROX_PACK_MB * missing.length }),
        t('translate.download'),
        t('common.cancel'),
      );
      if (!ok) return;
    }
    const download = await dispatch(
      downloadLanguagesThunk({ messageId: message.id, langs: missing, connection }),
    );
    if (downloadLanguagesThunk.rejected.match(download)) {
      const timedOutOnData = download.payload?.code === 'download_timeout' && connection === 'cellular';
      prompts.notify(
        t('translate.downloadFailedTitle'),
        timedOutOnData
          ? t('translate.downloadTimeoutMobile', { language })
          : t('translate.downloadFailedBody'),
      );
      return;
    }
    result = await dispatch(translateMessageThunk({ message, to, from }));
  }

  if (!translateMessageThunk.rejected.match(result) || result.meta.condition) return;
  // Told now in a dialog; nothing left to show in the bubble.
  dispatch(clearTranslationError(message.id));
  const failure = result.payload ?? { code: 'failed' as const };
  // Already in the new app language: an old translation into another one is no use.
  if (existing && failure.code === 'same_language') dispatch(dropTranslation(message.id));
  switch (failure.code) {
    case 'undetected':
      prompts.notify(t('translate.cantTranslateTitle'), t('translate.undetected'));
      break;
    case 'same_language':
      prompts.notify(
        t('translate.cantTranslateTitle'),
        t('translate.sameLanguage', { language: name(failure.from ?? to) }),
      );
      break;
    case 'unsupported':
      prompts.notify(t('translate.cantTranslateTitle'), t('translate.unsupported'));
      break;
    default:
      prompts.notify(t('translate.failedTitle'), t('common.tryAgain'));
  }
}

const alertPrompts: Prompts = {
  notify: (title, body) => Alert.alert(title, body),
  confirm: (title, body, confirmLabel, cancelLabel) =>
    new Promise((resolve) =>
      Alert.alert(
        title,
        body,
        [
          { text: cancelLabel, style: 'cancel', onPress: () => resolve(false) },
          { text: confirmLabel, onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      ),
    ),
};

/**
 * For the chat screen: the menu item to offer for the long-pressed message
 * (`target`), and what pressing it does.
 */
export function useMessageTranslation(target: Message | null, targetIsMine: boolean) {
  const dispatch = useDispatch<AppDispatch>();
  const store = useStore<RootState>();
  const { t } = useTranslation();
  const existing = useSelector((s: RootState) =>
    target ? s.translation.byMessageId[target.id] : undefined,
  );
  const to = useSelector(selectTranslateTo);

  const menuItem: TranslateMenuItem =
    !target || !canTranslate(target, targetIsMine)
      ? null
      : !existing || existing.to !== to
      ? 'translate'
      : existing.showOriginal
      ? 'showTranslation'
      : 'showOriginal';

  const run = (message: Message) => {
    void translateMessage(message, {
      dispatch,
      getState: store.getState,
      t: t as T,
      prompts: alertPrompts,
    });
  };

  return { menuItem, run };
}
