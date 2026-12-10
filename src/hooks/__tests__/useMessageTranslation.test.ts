/**
 * The "Translate" menu flow: who gets the item, the download prompt, and
 * what the user is told when a message can't be translated. Real store,
 * real locale strings; ML Kit is the in-memory mock.
 */
import { configureStore } from '@reduxjs/toolkit';
import * as ExpoSecureStore from 'expo-secure-store';

import MlkitTranslate from '../../../modules/mlkit-translate';
import i18n from '../../i18n';
import type { AppDispatch, RootState } from '../../store';
import chatReducer, { Message } from '../../store/slices/chatSlice';
import settingsReducer, {
  loadSettingsThunk,
  selectTranslateTo,
  setLanguageThunk,
  setTranslateToThunk,
  TRANSLATE_TO_PREF_KEY,
} from '../../store/slices/settingsSlice';
import translationReducer, { translationCacheListener } from '../../store/slices/translationSlice';
import * as SecureStore from '../../utils/secureStorage';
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

function setup({ language = 'en', confirm = true }: { language?: 'en' | 'zh'; confirm?: boolean } = {}) {
  const store = configureStore({
    reducer: { chat: chatReducer, translation: translationReducer, settings: settingsReducer },
    middleware: (getDefault) =>
      getDefault({ serializableCheck: false }).prepend(translationCacheListener.middleware),
    preloadedState: {
      chat: { ...chatReducer(undefined, { type: '@@init' }), activeMessages: [makeMessage()] },
      settings: { notificationsEnabled: true, language, translateTo: null },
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

  it('asks before downloading a pack, with its size', async () => {
    await mlkit.deleteModel('ko');
    const { store, prompts, run } = setup({ confirm: false });
    await run();

    expect(prompts.confirm).toHaveBeenCalledWith(
      'Download Korean for translation?',
      'About 30 MB. Wi-Fi recommended. After that, translation works offline.',
      'Download',
      'Cancel',
    );
    expect(mlkit.downloadModel).not.toHaveBeenCalled();
    expect(store.getState().translation.byMessageId).toEqual({});
    expect(prompts.notify).not.toHaveBeenCalled();
  });

  it('downloads on any network once agreed, then translates', async () => {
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
    await store.dispatch(setTranslateToThunk('ms'));
    await run();

    expect(prompts.confirm).toHaveBeenCalledWith(
      'Download Korean and Malay for translation?',
      'About 60 MB. Wi-Fi recommended. After that, translation works offline.',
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
      '约 60 MB，建议使用 Wi-Fi。下载后即可离线翻译。',
      '下载',
      '取消',
    );
  });
});

describe('translate-to setting', () => {
  beforeEach(() => (ExpoSecureStore as unknown as { __reset: () => void }).__reset());

  it('follows the interface language until a language is picked', async () => {
    const { store } = setup();
    expect(selectTranslateTo(store.getState())).toBe('en');
    await store.dispatch(setLanguageThunk('zh'));
    expect(selectTranslateTo(store.getState())).toBe('zh');

    await store.dispatch(setTranslateToThunk('ko'));
    await store.dispatch(setLanguageThunk('en'));
    expect(selectTranslateTo(store.getState())).toBe('ko'); // an explicit pick survives
  });

  it('is saved on the phone and restored at start', async () => {
    const { store } = setup();
    await store.dispatch(setTranslateToThunk('ja'));
    expect(await SecureStore.getItemAsync(TRANSLATE_TO_PREF_KEY)).toBe('ja');

    const fresh = setup().store;
    await fresh.dispatch(loadSettingsThunk());
    expect(fresh.getState().settings.translateTo).toBe('ja');

    await fresh.dispatch(setTranslateToThunk(null));
    expect(await SecureStore.getItemAsync(TRANSLATE_TO_PREF_KEY)).toBeNull();
  });

  it('ignores a saved language ML Kit cannot translate', async () => {
    await SecureStore.setItemAsync(TRANSLATE_TO_PREF_KEY, 'la');
    const { store } = setup();
    await store.dispatch(loadSettingsThunk());
    expect(store.getState().settings.translateTo).toBeNull();
  });
});
