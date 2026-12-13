/**
 * Every app language × every sender language × every connection state,
 * through the real Translate flow (store, thunks, locale strings). ML Kit is
 * the in-memory mock, so this checks our logic and wording, not ML Kit's
 * translation quality.
 *
 * For each case: the right packs download (or don't), the user is asked or
 * told the right thing, and every string they see is filled in and in their
 * language.
 */
import { configureStore } from '@reduxjs/toolkit';

import MlkitTranslate from '../../../modules/mlkit-translate';
import i18n, { Language, LANGUAGES } from '../../i18n';
import en from '../../i18n/locales/en.json';
import type { AppDispatch, RootState } from '../../store';
import chatReducer, { Message } from '../../store/slices/chatSlice';
import settingsReducer from '../../store/slices/settingsSlice';
import translationReducer, { translationCacheListener } from '../../store/slices/translationSlice';
import { normalizeLanguageTag, toMlKitLanguage, type Connection } from '../../services/translate';
import { Prompts, translateMessage } from '../useMessageTranslation';

jest.mock('../../services/push', () => ({
  registerPushToken: jest.fn(),
  setNotificationsEnabledFlag: jest.fn(),
}));
jest.mock('../../services/cache', () => ({
  CACHE_KEYS: jest.requireActual('../../services/cache').CACHE_KEYS,
  cacheGet: jest.fn(async () => null),
  cacheSet: jest.fn(async () => undefined),
  clearCache: jest.fn(async () => undefined),
}));

const mlkit = MlkitTranslate as unknown as {
  identifyLanguage: jest.Mock;
  translate: jest.Mock;
  downloadModel: jest.Mock;
  getDownloadedModels: jest.Mock;
  __reset: () => void;
};

/** What ML Kit's language identifier may say about a friend's message. */
const SENDERS: { tag: string; sample: string }[] = [
  { tag: 'en', sample: 'See you tomorrow' },
  { tag: 'zh', sample: '明天见' },
  { tag: 'ms', sample: 'Jumpa esok' },
  { tag: 'th', sample: 'แล้วพบกันพรุ่งนี้' },
  { tag: 'fil', sample: 'Kita tayo bukas' }, // ML Kit language-id says "fil"
  { tag: 'tl', sample: 'Kita tayo bukas' },
  { tag: 'vi', sample: 'Hẹn gặp lại ngày mai' },
  { tag: 'ko', sample: '내일 봐요' },
  { tag: 'ja', sample: 'また明日' },
  { tag: 'id', sample: 'Jumpa esok ya' }, // Malay ML Kit takes for Indonesian
  { tag: 'zh-Latn', sample: 'mingtian jian' }, // pinyin: can't be translated
  { tag: 'und', sample: 'hmm ok lol' },
  { tag: 'la', sample: 'Carpe diem' }, // identified, but ML Kit can't translate Latin
];

const CONNECTIONS: { connection: Connection; accept?: boolean; label: string }[] = [
  { connection: 'wifi', label: 'Wi-Fi' },
  { connection: 'cellular', accept: true, label: 'mobile data, accepts' },
  { connection: 'cellular', accept: false, label: 'mobile data, declines' },
  { connection: 'offline', label: 'offline' },
];

const message = (content: string): Message => ({
  id: 'm1',
  conversationId: 'c1',
  senderId: 'them',
  receiverId: 'me',
  content,
  type: 'text',
  timestamp: '2026-12-01T00:00:00Z',
  status: 'delivered',
  reactions: [],
  isStarred: false,
  replyToId: null,
  replyPreview: null,
  deletedAt: null,
  deletedBy: null,
  mediaEnvelope: null,
});

const enStrings = new Set(
  Object.values(en as Record<string, Record<string, string>>).flatMap((section) => Object.values(section)),
);

/** Problems with a string the user would see; empty when it's fine. */
function problems(text: string, language: Language): string[] {
  const out: string[] = [];
  if (!text.trim()) out.push('empty');
  if (/\{\{|\}\}/.test(text)) out.push('unfilled placeholder');
  if (/\b(translate|languages|common)\.[a-zA-Z]/.test(text)) out.push('raw key');
  if (language !== 'en' && enStrings.has(text) && !['OK'].includes(text)) out.push('still English');
  return out;
}

async function runCase(appLanguage: Language, sender: (typeof SENDERS)[number], c: (typeof CONNECTIONS)[number], packsReady: boolean) {
  mlkit.__reset();
  mlkit.identifyLanguage.mockResolvedValue(sender.tag);
  if (packsReady) {
    for (const lang of LANGUAGES.map(toMlKitLanguage)) await MlkitTranslate!.downloadModel(lang, { wifiOnly: false });
    await MlkitTranslate!.downloadModel('id', { wifiOnly: false });
    mlkit.downloadModel.mockClear();
  }
  const msg = message(sender.sample);
  const store = configureStore({
    reducer: { chat: chatReducer, translation: translationReducer, settings: settingsReducer },
    middleware: (getDefault) =>
      getDefault({ serializableCheck: false }).prepend(translationCacheListener.middleware),
    preloadedState: {
      chat: { ...chatReducer(undefined, { type: '@@init' }), activeMessages: [msg] },
      settings: { notificationsEnabled: true, language: appLanguage },
    },
  });
  const shown: string[] = [];
  const prompts: Prompts & { confirm: jest.Mock; notify: jest.Mock } = {
    notify: jest.fn((title: string, body?: string) => void shown.push(title, ...(body ? [body] : []))),
    confirm: jest.fn(async (title: string, body: string, ok: string, cancel: string) => {
      shown.push(title, body, ok, cancel);
      return c.accept ?? false;
    }),
  };
  await translateMessage(msg, {
    dispatch: store.dispatch as AppDispatch,
    getState: store.getState as unknown as () => RootState,
    t: i18n.getFixedT(appLanguage) as never,
    prompts,
    getConnection: async () => c.connection,
  });
  return { state: store.getState().translation, prompts, shown, msg };
}

const t = (language: Language) => i18n.getFixedT(language);

describe.each(LANGUAGES)('app in %s', (appLanguage) => {
  const target = toMlKitLanguage(appLanguage);
  const name = (code: string) => t(appLanguage)(`languages.${code}`);

  describe.each(CONNECTIONS)('$label', (c) => {
    it.each(SENDERS)('message identified as $tag', async (sender) => {
      const { state, prompts, shown, msg } = await runCase(appLanguage, sender, c, false);
      const tag = normalizeLanguageTag(sender.tag);
      const source = tag === 'id' ? 'ms' : tag; // Indonesian is read as Malay
      const translatable = !!source && source !== 'la' && source !== target;
      const needed = translatable ? [...new Set([source!, target])].filter((l) => l !== 'en') : [];

      // Nothing the user sees is blank, half-filled, a key or left in English.
      for (const text of shown) expect([text, problems(text, appLanguage)]).toEqual([text, []]);
      expect(state.pending).toEqual({});
      expect(state.downloading).toEqual({});
      expect(state.errors).toEqual({});

      if (!source) {
        expect(prompts.notify).toHaveBeenCalledWith(
          t(appLanguage)('translate.cantTranslateTitle'),
          t(appLanguage)('translate.undetected'),
        );
      } else if (source === target) {
        expect(prompts.notify).toHaveBeenCalledWith(
          t(appLanguage)('translate.cantTranslateTitle'),
          t(appLanguage)('translate.sameLanguage', { language: name(target) }),
        );
      } else if (source === 'la') {
        expect(prompts.notify).toHaveBeenCalledWith(
          t(appLanguage)('translate.cantTranslateTitle'),
          t(appLanguage)('translate.unsupported'),
        );
      }
      if (!translatable) {
        expect(prompts.confirm).not.toHaveBeenCalled();
        expect(mlkit.downloadModel).not.toHaveBeenCalled();
        expect(state.byMessageId).toEqual({});
        return;
      }

      // Asked only on mobile data, once, naming the packs and their size.
      if (c.connection === 'cellular') {
        expect(prompts.confirm).toHaveBeenCalledTimes(1);
        const [title, body] = prompts.confirm.mock.calls[0];
        for (const lang of needed) expect(title).toContain(name(lang));
        expect(body).toContain(String(30 * needed.length));
      } else {
        expect(prompts.confirm).not.toHaveBeenCalled();
      }

      const downloads = c.connection === 'wifi' || c.accept;
      if (c.connection === 'offline') {
        expect(prompts.notify).toHaveBeenCalledTimes(1);
        expect(prompts.notify.mock.calls[0][0]).toBe(t(appLanguage)('translate.offlineTitle'));
        for (const lang of needed) expect(prompts.notify.mock.calls[0][1]).toContain(name(lang));
      }
      if (downloads) {
        expect(mlkit.downloadModel.mock.calls.map(([lang]) => lang)).toEqual(needed);
        expect(state.byMessageId.m1).toMatchObject({
          text: `[${source}>${target}] ${msg.content}`,
          from: source,
          to: target,
        });
        expect(prompts.notify).not.toHaveBeenCalled();
      } else {
        expect(mlkit.downloadModel).not.toHaveBeenCalled();
        expect(state.byMessageId).toEqual({});
      }
    });
  });

  it.each(SENDERS.filter((s) => !['und', 'zh-Latn', 'la'].includes(s.tag)))(
    'with the packs already on the phone, $tag translates offline without a word',
    async (sender) => {
      const tag = normalizeLanguageTag(sender.tag)!;
      const source = tag === 'id' ? 'ms' : tag;
      const { state, prompts } = await runCase(appLanguage, sender, CONNECTIONS[3], true);
      if (source === target) return;
      expect(prompts.confirm).not.toHaveBeenCalled();
      expect(prompts.notify).not.toHaveBeenCalled();
      expect(mlkit.downloadModel).not.toHaveBeenCalled();
      expect(state.byMessageId.m1.to).toBe(target);
    },
  );

  it('names every app language and Indonesian in its own words', () => {
    for (const code of [...LANGUAGES.map(toMlKitLanguage), 'id']) {
      expect(i18n.exists(`languages.${code}`, { lng: appLanguage, fallbackLng: false } as never)).toBe(true);
    }
  });

  it('has every translate message the user can be shown, filled in and translated', () => {
    const keys = [
      'menuTranslate', 'showOriginal', 'showTranslation', 'translating', 'download',
      'downloadFailedTitle', 'downloadFailedBody', 'offlineTitle', 'cantTranslateTitle',
      'undetected', 'unsupported', 'failedTitle',
    ];
    const vars = { language: name('ko'), size: 30, first: name('ko'), second: name('ja') };
    const withVars = ['translatedFrom', 'downloading', 'twoLanguages', 'downloadTitle', 'downloadBody',
      'downloadTimeoutMobile', 'offlineBody', 'sameLanguage'];
    for (const key of keys) {
      const text = t(appLanguage)(`translate.${key}`);
      expect([key, problems(text, appLanguage)]).toEqual([key, []]);
    }
    for (const key of withVars) {
      const text = t(appLanguage)(`translate.${key}`, vars);
      expect([key, problems(text, appLanguage)]).toEqual([key, []]);
    }
  });
});

describe('real-life situations', () => {
  function storeWith(language: Language, msg: Message) {
    return configureStore({
      reducer: { chat: chatReducer, translation: translationReducer, settings: settingsReducer },
      middleware: (getDefault) =>
        getDefault({ serializableCheck: false }).prepend(translationCacheListener.middleware),
      preloadedState: {
        chat: {
          ...chatReducer(undefined, { type: '@@init' }),
          activeConversationId: msg.conversationId,
          activeMessages: [msg],
        },
        settings: { notificationsEnabled: true, language },
      },
    });
  }
  const prompts = () => ({ notify: jest.fn(), confirm: jest.fn(async () => true) });

  beforeEach(() => mlkit.__reset());

  it('leaving the chat while a pack downloads: no false "can\'t translate", translation kept', async () => {
    mlkit.identifyLanguage.mockResolvedValue('th');
    let finish!: () => void;
    mlkit.downloadModel.mockImplementationOnce(
      (lang: string) =>
        new Promise<void>((resolve) => {
          finish = () => {
            mlkit.getDownloadedModels.mockResolvedValue(['en', lang]);
            resolve();
          };
        }),
    );
    const msg = message('แล้วพบกันพรุ่งนี้');
    const store = storeWith('en', msg);
    const p = prompts();
    const done = translateMessage(msg, {
      dispatch: store.dispatch as AppDispatch,
      getState: store.getState as unknown as () => RootState,
      t: t('en') as never,
      prompts: p,
      getConnection: async () => 'wifi',
    });
    await new Promise((r) => setTimeout(r, 0));
    // Back to the chat list (ChatScreen blur), then the download finishes.
    store.dispatch({ type: 'chat/clearActiveMessages' });
    store.dispatch({ type: 'chat/setActiveConversation', payload: null });
    finish();
    await done;

    expect(p.notify).not.toHaveBeenCalled();
    expect(store.getState().translation.byMessageId.m1?.text).toBe('[th>en] แล้วพบกันพรุ่งนี้');
  });

  it('after switching the app language, Translate gives the new language', async () => {
    mlkit.identifyLanguage.mockResolvedValue('ko');
    const msg = message('내일 봐요');
    const store = storeWith('en', msg);
    const deps = (language: Language) => ({
      dispatch: store.dispatch as AppDispatch,
      getState: store.getState as unknown as () => RootState,
      t: t(language) as never,
      prompts: prompts(),
      getConnection: async () => 'wifi' as const,
    });
    await translateMessage(msg, deps('en'));
    expect(store.getState().translation.byMessageId.m1.to).toBe('en');

    store.dispatch({ type: 'settings/setLanguage/fulfilled', payload: 'ja' });
    await translateMessage(msg, deps('ja'));
    expect(store.getState().translation.byMessageId.m1).toMatchObject({
      to: 'ja',
      text: '[ko>ja] 내일 봐요',
      showOriginal: false,
    });
  });

  it('after switching the app language to the message\'s own language, the old translation goes', async () => {
    mlkit.identifyLanguage.mockResolvedValue('ko');
    const msg = message('내일 봐요');
    const store = storeWith('en', msg);
    const p = prompts();
    const deps = (language: Language) => ({
      dispatch: store.dispatch as AppDispatch,
      getState: store.getState as unknown as () => RootState,
      t: t(language) as never,
      prompts: p,
      getConnection: async () => 'wifi' as const,
    });
    await translateMessage(msg, deps('en'));
    store.dispatch({ type: 'settings/setLanguage/fulfilled', payload: 'ko' });
    await translateMessage(msg, deps('ko'));

    expect(p.notify).toHaveBeenCalledWith(
      t('ko')('translate.cantTranslateTitle'),
      t('ko')('translate.sameLanguage', { language: t('ko')('languages.ko') }),
    );
    expect(store.getState().translation.byMessageId).toEqual({});
  });
});
