/**
 * The "Translate" menu flow: who gets the item, the download prompt, and
 * what the user is told when a message can't be translated. Real store,
 * real locale strings; ML Kit is the in-memory mock.
 */
import { configureStore } from '@reduxjs/toolkit';
import * as ExpoLocalization from 'expo-localization';
import * as ExpoSecureStore from 'expo-secure-store';

import MlkitTranslate from '../../../modules/mlkit-translate';
import i18n from '../../i18n';
import type { AppDispatch, RootState } from '../../store';
import chatReducer, { Message } from '../../store/slices/chatSlice';
import settingsReducer, {
  loadSettingsThunk,
  LANGUAGE_PREF_KEY,
  OLD_TRANSLATE_TO_PREF_KEY,
  phoneAppLanguage,
  selectTranslateTo,
  setLanguageThunk,
} from '../../store/slices/settingsSlice';
import translationReducer, { translationCacheListener } from '../../store/slices/translationSlice';
import * as SecureStore from '../../utils/secureStorage';
import type { Connection } from '../../services/translate';
import { canTranslate, Prompts, translateMessage } from '../useMessageTranslation';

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
  deleteModel(lang: string): Promise<void>;
  __reset: () => void;
};

const makeMessage = (overrides: Partial<Message> = {}): Message => ({
  id: 'm1',
  conversationId: 'c1',
  senderId: 'them',
  receiverId: 'me',
  content: '안녕하세요',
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
  ...overrides,
});

function setup({
  language = 'en',
  confirm = true,
  connection = 'cellular',
}: { language?: 'en' | 'zh'; confirm?: boolean; connection?: Connection } = {}) {
  const store = configureStore({
    reducer: { chat: chatReducer, translation: translationReducer, settings: settingsReducer },
    middleware: (getDefault) =>
      getDefault({ serializableCheck: false }).prepend(translationCacheListener.middleware),
    preloadedState: {
      chat: { ...chatReducer(undefined, { type: '@@init' }), activeMessages: [makeMessage()] },
      settings: { notificationsEnabled: true, language },
    },
  });
  const prompts = {
    notify: jest.fn(),
    confirm: jest.fn(async () => confirm),
  } satisfies Prompts;
  const run = (m: Message = makeMessage()) =>
    translateMessage(m, {
      dispatch: store.dispatch as AppDispatch,
      getState: store.getState as unknown as () => RootState,
      t: i18n.getFixedT(language) as never,
      prompts,
      getConnection: async () => connection,
    });
  return { store, prompts, run };
}

beforeEach(async () => {
  mlkit.__reset();
  mlkit.identifyLanguage.mockResolvedValue('ko');
  await MlkitTranslate!.downloadModel('ko', { wifiOnly: false });
  mlkit.downloadModel.mockClear();
});

describe('canTranslate', () => {
  it("offers Translate on other people's text messages only", () => {
    expect(canTranslate(makeMessage(), false)).toBe(true);
    expect(canTranslate(makeMessage(), true)).toBe(false);
    for (const type of ['voice', 'image', 'video', 'document', 'system'] as const) {
      expect(canTranslate(makeMessage({ type }), false)).toBe(false);
    }
    expect(canTranslate(makeMessage({ deletedAt: '2026-12-01T00:01:00Z' }), false)).toBe(false);
    expect(canTranslate(makeMessage({ viewOnce: true }), false)).toBe(false);
    expect(canTranslate(makeMessage({ content: '👍👍 https://example.com' }), false)).toBe(false);
  });
});

describe('translateMessage', () => {
  it('translates without asking anything when the packs are there', async () => {
    const { store, prompts, run } = setup();
    await run();

    expect(store.getState().translation.byMessageId.m1.text).toBe('[ko>en] 안녕하세요');
    expect(prompts.confirm).not.toHaveBeenCalled();
    expect(prompts.notify).not.toHaveBeenCalled();
  });

  it('pressing again toggles between original and translation', async () => {
    const { store, run } = setup();
    await run();
    await run();
    expect(store.getState().translation.byMessageId.m1.showOriginal).toBe(true);
    await run();
    expect(store.getState().translation.byMessageId.m1.showOriginal).toBe(false);
    expect(mlkit.translate).toHaveBeenCalledTimes(1);
  });

  it('downloads straight away on Wi-Fi, without asking', async () => {
    await mlkit.deleteModel('ko');
    const { store, prompts, run } = setup({ connection: 'wifi', confirm: false });
    await run();

    expect(prompts.confirm).not.toHaveBeenCalled();
    expect(mlkit.downloadModel).toHaveBeenCalledWith('ko', { wifiOnly: false });
    expect(store.getState().translation.byMessageId.m1.text).toBe('[ko>en] 안녕하세요');
  });

  it('tells the user to connect when offline, and downloads nothing', async () => {
    await mlkit.deleteModel('ko');
    const { store, prompts, run } = setup({ connection: 'offline' });
    await run();

    expect(prompts.notify).toHaveBeenCalledWith(
      "You're offline",
      'Connect to the internet to download Korean. After that, translation works offline.',
    );
    expect(prompts.confirm).not.toHaveBeenCalled();
    expect(mlkit.downloadModel).not.toHaveBeenCalled();
    expect(store.getState().translation.byMessageId).toEqual({});
  });

  it('asks before using mobile data for a pack, with its size', async () => {
    await mlkit.deleteModel('ko');
    const { store, prompts, run } = setup({ confirm: false });
    await run();

    expect(prompts.confirm).toHaveBeenCalledWith(
      'Download Korean for translation?',
      'About 30 MB of mobile data. After that, translation works offline.',
      'Download',
      'Cancel',
    );
    expect(mlkit.downloadModel).not.toHaveBeenCalled();
    expect(store.getState().translation.byMessageId).toEqual({});
    expect(prompts.notify).not.toHaveBeenCalled();
  });

  it('downloads on mobile data once agreed, then translates', async () => {
    await mlkit.deleteModel('ko');
    const { store, run } = setup();
    mlkit.identifyLanguage.mockClear();
    await run();

    expect(mlkit.downloadModel).toHaveBeenCalledWith('ko', { wifiOnly: false });
    expect(mlkit.identifyLanguage).toHaveBeenCalledTimes(1); // not again after the download
    expect(store.getState().translation.byMessageId.m1.text).toBe('[ko>en] 안녕하세요');
    expect(store.getState().translation.downloading).toEqual({});
  });

  it('asks for both packs at once into a non-English language', async () => {
    await mlkit.deleteModel('ko');
    const { store, prompts, run } = setup();
    await store.dispatch(setLanguageThunk('ms'));
    await run();
    await store.dispatch(setLanguageThunk('en'));

    expect(prompts.confirm).toHaveBeenCalledWith(
      'Download Korean and Malay for translation?',
      'About 60 MB of mobile data. After that, translation works offline.',
      'Download',
      'Cancel',
    );
    expect(store.getState().translation.byMessageId.m1.text).toBe('[ko>ms] 안녕하세요');
  });

  it('says so when the download fails', async () => {
    await mlkit.deleteModel('ko');
    mlkit.downloadModel.mockRejectedValueOnce(new Error('offline'));
    const { store, prompts, run } = setup();
    await run();

    expect(prompts.notify).toHaveBeenCalledWith('Download failed', 'Check your connection and try again.');
    expect(store.getState().translation.byMessageId).toEqual({});
    expect(store.getState().translation.downloading).toEqual({});
  });

  it('explains a download stuck on mobile data, and stops the spinner', async () => {
    await mlkit.deleteModel('ko');
    let finish!: () => void;
    mlkit.downloadModel.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    jest.useFakeTimers();
    try {
      const { store, prompts, run } = setup({ connection: 'cellular' });
      const done = run();
      await jest.advanceTimersByTimeAsync(2 * 60_000);
      await done;

      expect(prompts.notify).toHaveBeenCalledWith(
        'Download failed',
        "Korean didn't download. Your phone may only allow large downloads on Wi-Fi. Connect to Wi-Fi and try again.",
      );
      expect(store.getState().translation.downloading).toEqual({});
      expect(store.getState().translation.byMessageId).toEqual({});
    } finally {
      jest.useRealTimers();
      finish();
    }
  });

  it("explains an undetected language and leaves no error behind", async () => {
    mlkit.identifyLanguage.mockResolvedValue('und');
    const { store, prompts, run } = setup();
    await run();

    expect(prompts.notify).toHaveBeenCalledWith("Can't translate", "Couldn't tell which language this is.");
    expect(store.getState().translation.errors).toEqual({});
  });

  it('explains a message already in the target language', async () => {
    mlkit.identifyLanguage.mockResolvedValue('en');
    const { prompts, run } = setup();
    await run(makeMessage({ content: 'Hello there' }));

    expect(prompts.notify).toHaveBeenCalledWith("Can't translate", 'This message is already in English.');
  });

  it('reports a failed translation', async () => {
    mlkit.translate.mockRejectedValueOnce(new Error('boom'));
    const { store, prompts, run } = setup();
    await run();

    expect(prompts.notify).toHaveBeenCalledWith('Translation failed', 'Please try again.');
    expect(store.getState().translation.byMessageId).toEqual({});
  });

  it('speaks the interface language, and translates into it by default', async () => {
    await mlkit.deleteModel('ko');
    const { prompts, run } = setup({ language: 'zh', confirm: false });
    await run();

    expect(prompts.confirm).toHaveBeenCalledWith(
      '下载韩语和中文翻译包？',
      '将使用约 60 MB 移动数据。下载后即可离线翻译。',
      '下载',
      '取消',
    );
  });
});

describe('translation target', () => {
  beforeEach(() => (ExpoSecureStore as unknown as { __reset: () => void }).__reset());
  afterEach(() => i18n.changeLanguage('en'));

  it('is always the app language', async () => {
    const { store } = setup();
    expect(selectTranslateTo(store.getState())).toBe('en');
    await store.dispatch(setLanguageThunk('zh'));
    expect(selectTranslateTo(store.getState())).toBe('zh');
    await store.dispatch(setLanguageThunk('ms'));
    expect(selectTranslateTo(store.getState())).toBe('ms');
  });

  it('forgets the removed "Translate messages to" setting', async () => {
    await SecureStore.setItemAsync(OLD_TRANSLATE_TO_PREF_KEY, 'ko');
    const { store } = setup();
    await store.dispatch(loadSettingsThunk());
    expect(selectTranslateTo(store.getState())).toBe('en');
    expect(await SecureStore.getItemAsync(OLD_TRANSLATE_TO_PREF_KEY)).toBeNull();
  });
});

describe('app language', () => {
  const Localization = ExpoLocalization as unknown as {
    __setLocales(locales: { languageTag: string; languageCode: string | null }[]): void;
    __reset(): void;
  };
  beforeEach(() => (ExpoSecureStore as unknown as { __reset: () => void }).__reset());
  afterEach(() => {
    Localization.__reset();
    return i18n.changeLanguage('en');
  });

  it("starts in the phone's language when none was picked, and translates into it", async () => {
    Localization.__setLocales([{ languageTag: 'th-TH', languageCode: 'th' }]);
    const { store } = setup();
    await store.dispatch(loadSettingsThunk());
    expect(store.getState().settings.language).toBe('th');
    expect(i18n.language).toBe('th');
    expect(selectTranslateTo(store.getState())).toBe('th');
  });

  it("uses the first of the phone's languages the app has, else English", () => {
    Localization.__setLocales([
      { languageTag: 'de-DE', languageCode: 'de' },
      { languageTag: 'tl-PH', languageCode: 'tl' },
    ]);
    expect(phoneAppLanguage()).toBe('fil');
    Localization.__setLocales([{ languageTag: 'vi-VN', languageCode: null }]);
    expect(phoneAppLanguage()).toBe('vi');
    Localization.__setLocales([{ languageTag: 'de-DE', languageCode: 'de' }]);
    expect(phoneAppLanguage()).toBe('en');
    Localization.__setLocales([]);
    expect(phoneAppLanguage()).toBe('en');
  });

  it('keeps a language the user picked over the phone language', async () => {
    Localization.__setLocales([{ languageTag: 'ja-JP', languageCode: 'ja' }]);
    await SecureStore.setItemAsync(LANGUAGE_PREF_KEY, 'ms');
    const { store } = setup();
    await store.dispatch(loadSettingsThunk());
    expect(store.getState().settings.language).toBe('ms');
  });

  it('translates into Filipino as ML Kit Tagalog', async () => {
    const { store } = setup();
    await store.dispatch(setLanguageThunk('fil'));
    expect(selectTranslateTo(store.getState())).toBe('tl');
  });
});
