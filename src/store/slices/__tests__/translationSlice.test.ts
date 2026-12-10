/**
 * Translation slice: translate a message, errors, "Show original", and the
 * on-device cache kept in step (saved, restored, dropped with deleted
 * messages/chats, never written after sign-out). ML Kit is the in-memory
 * mock (jest/mocks/mlkit-translate.js); the cache is an in-memory map.
 */
import { configureStore } from '@reduxjs/toolkit';

import MlkitTranslate from '../../../../modules/mlkit-translate';
import * as cache from '../../../services/cache';
import { forceLogout } from '../authSlice';
import chatReducer, {
  loadMessagesThunk,
  markMessageDeletedForEveryone,
  Message,
  removeConversation,
  removeMessage,
} from '../chatSlice';
import translationReducer, {
  clearTranslationError,
  hydrateTranslationsThunk,
  toggleShowOriginal,
  translateMessageThunk,
  translationCacheListener,
} from '../translationSlice';

jest.mock('../../../services/cache', () => {
  const disk = new Map<string, string>();
  return {
    CACHE_KEYS: jest.requireActual('../../../services/cache').CACHE_KEYS,
    cacheGet: jest.fn(async (key: string) => (disk.has(key) ? JSON.parse(disk.get(key)!) : null)),
    cacheSet: jest.fn(async (key: string, value: unknown) => {
      disk.set(key, JSON.stringify(value));
    }),
    clearCache: jest.fn(async () => disk.clear()),
    __disk: disk,
  };
});

const mlkit = MlkitTranslate as unknown as {
  identifyLanguage: jest.Mock;
  translate: jest.Mock;
  downloadModel: jest.Mock;
  __reset: () => void;
};
const disk = (cache as unknown as { __disk: Map<string, string> }).__disk;
const cacheSet = cache.cacheSet as jest.Mock;

const saved = (conversationId: string) => {
  const raw = disk.get(cache.CACHE_KEYS.translations(conversationId));
  return raw === undefined ? undefined : JSON.parse(raw);
};
const save = (conversationId: string, value: unknown) =>
  disk.set(cache.CACHE_KEYS.translations(conversationId), JSON.stringify(value));

// Listener effects and cache writes are promise chains: let them settle.
const flush = () => new Promise((resolve) => setImmediate(resolve));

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

function makeStore(messages: Message[] = [makeMessage()]) {
  return configureStore({
    reducer: { chat: chatReducer, translation: translationReducer },
    middleware: (getDefault) =>
      getDefault({ serializableCheck: false }).prepend(translationCacheListener.middleware),
    preloadedState: {
      chat: { ...chatReducer(undefined, { type: '@@init' }), activeMessages: messages },
    },
  });
}

const translate = (store: ReturnType<typeof makeStore>, m: Message, to = 'en', from?: string) =>
  store.dispatch(translateMessageThunk({ message: m, to, from }));

beforeEach(async () => {
  mlkit.__reset();
  mlkit.identifyLanguage.mockResolvedValue('ko');
  await MlkitTranslate!.downloadModel('ko', { wifiOnly: false });
  disk.clear();
  cacheSet.mockClear();
});

describe('translateMessageThunk', () => {
  it('translates, stores the translation and saves it on the phone', async () => {
    const store = makeStore();
    const result = await translate(store, makeMessage());
    await flush();

    expect(result.type).toBe(translateMessageThunk.fulfilled.type);
    expect(store.getState().translation.byMessageId.m1).toEqual({
      conversationId: 'c1',
      text: '[ko>en] 안녕하세요',
      from: 'ko',
      to: 'en',
      showOriginal: false,
    });
    expect(store.getState().translation.pending).toEqual({});
    expect(saved('c1')).toEqual({ m1: { text: '[ko>en] 안녕하세요', from: 'ko', to: 'en' } });
  });

  it('shows pending while translating and ignores a second tap', async () => {
    const store = makeStore();
    const first = translate(store, makeMessage());
    expect(store.getState().translation.pending.m1).toBe(true);
    await translate(store, makeMessage());
    await first;

    expect(mlkit.translate).toHaveBeenCalledTimes(1);
    expect(store.getState().translation.pending).toEqual({});
  });

  it('asks for missing language packs without storing an error, then retries with the known language', async () => {
    await MlkitTranslate!.deleteModel('ko');
    const store = makeStore();
    const result = await translate(store, makeMessage());

    expect(result.payload).toEqual({ code: 'model_missing', from: 'ko', missing: ['ko'] });
    expect(store.getState().translation.errors).toEqual({});

    await MlkitTranslate!.downloadModel('ko', { wifiOnly: true });
    mlkit.identifyLanguage.mockClear();
    await translate(store, makeMessage(), 'en', 'ko');

    expect(mlkit.identifyLanguage).not.toHaveBeenCalled();
    expect(store.getState().translation.byMessageId.m1.text).toBe('[ko>en] 안녕하세요');
  });

  it('remembers why it failed until cleared or retried', async () => {
    mlkit.identifyLanguage.mockResolvedValue('und');
    const store = makeStore();
    await translate(store, makeMessage());
    expect(store.getState().translation.errors.m1).toBe('undetected');

    store.dispatch(clearTranslationError('m1'));
    expect(store.getState().translation.errors).toEqual({});

    mlkit.translate.mockRejectedValueOnce(new Error('boom'));
    mlkit.identifyLanguage.mockResolvedValue('ko');
    await translate(store, makeMessage());
    expect(store.getState().translation.errors.m1).toBe('failed');

    await translate(store, makeMessage());
    expect(store.getState().translation.errors).toEqual({});
    expect(store.getState().translation.byMessageId.m1).toBeDefined();
  });

  it('reports a message already in the target language', async () => {
    mlkit.identifyLanguage.mockResolvedValue('en');
    const store = makeStore([makeMessage({ content: 'Hello there' })]);
    const result = await translate(store, makeMessage({ content: 'Hello there' }));

    expect(result.payload).toEqual({ code: 'same_language', from: 'en' });
    expect(mlkit.translate).not.toHaveBeenCalled();
  });

  it('never calls ML Kit for emoji or link-only messages', async () => {
    const m = makeMessage({ content: '👍 https://example.com' });
    const store = makeStore([m]);
    const result = await translate(store, m);

    expect(result.payload).toEqual({ code: 'unsupported' });
    expect(mlkit.identifyLanguage).not.toHaveBeenCalled();
  });

  it('drops the result when the message was deleted while translating', async () => {
    const store = makeStore();
    const pending = translate(store, makeMessage());
    store.dispatch(
      markMessageDeletedForEveryone({ messageId: 'm1', byUserId: 'them', timestamp: '2026-12-01T00:01:00Z' }),
    );
    await pending;
    await flush();

    expect(store.getState().translation.byMessageId).toEqual({});
    expect(saved('c1')).toBeUndefined();
  });
});

describe('show original', () => {
  it('toggles without touching the saved copy', async () => {
    const store = makeStore();
    await translate(store, makeMessage());
    await flush();
    cacheSet.mockClear();

    store.dispatch(toggleShowOriginal('m1'));
    expect(store.getState().translation.byMessageId.m1.showOriginal).toBe(true);
    store.dispatch(toggleShowOriginal('m1'));
    expect(store.getState().translation.byMessageId.m1.showOriginal).toBe(false);
    await flush();

    expect(cacheSet).not.toHaveBeenCalled();
  });
});

describe('hydrateTranslationsThunk', () => {
  it('restores saved translations without overwriting newer ones', async () => {
    const store = makeStore([makeMessage(), makeMessage({ id: 'm2' })]);
    await translate(store, makeMessage());
    await flush();
    save('c1', {
      m1: { text: 'old', from: 'ko', to: 'en' },
      m2: { text: 'Hi', from: 'ko', to: 'en' },
    });
    cacheSet.mockClear();

    await store.dispatch(hydrateTranslationsThunk('c1'));
    await flush();

    const { byMessageId } = store.getState().translation;
    expect(byMessageId.m1.text).toBe('[ko>en] 안녕하세요');
    expect(byMessageId.m2).toEqual({ conversationId: 'c1', text: 'Hi', from: 'ko', to: 'en', showOriginal: false });
    expect(cacheSet).not.toHaveBeenCalled(); // restoring writes nothing back
  });

  it('drops deleted messages and broken entries, on the phone too', async () => {
    save('c1', {
      m1: { text: 'Hi', from: 'ko', to: 'en' },
      m3: { text: 'gone', from: 'ko', to: 'en' },
      m4: { text: 42 },
    });
    const store = makeStore([
      makeMessage(),
      makeMessage({ id: 'm3', content: '', deletedAt: '2026-12-01T00:01:00Z', deletedBy: 'them' }),
    ]);

    await store.dispatch(hydrateTranslationsThunk('c1'));
    await flush();

    expect(Object.keys(store.getState().translation.byMessageId)).toEqual(['m1']);
    expect(saved('c1')).toEqual({ m1: { text: 'Hi', from: 'ko', to: 'en' } });
  });

  it('copes with nothing saved', async () => {
    const store = makeStore();
    await store.dispatch(hydrateTranslationsThunk('c1'));
    await flush();

    expect(store.getState().translation.byMessageId).toEqual({});
    expect(cacheSet).not.toHaveBeenCalled();
  });
});

describe('deleted messages and chats', () => {
  async function storeWithTranslations() {
    const store = makeStore([makeMessage(), makeMessage({ id: 'm2' })]);
    await translate(store, makeMessage());
    await translate(store, makeMessage({ id: 'm2' }));
    await flush();
    return store;
  }

  it('delete for everyone removes the translation, on the phone too', async () => {
    const store = await storeWithTranslations();
    store.dispatch(
      markMessageDeletedForEveryone({ messageId: 'm1', byUserId: 'them', timestamp: '2026-12-01T00:01:00Z' }),
    );
    await flush();

    expect(Object.keys(store.getState().translation.byMessageId)).toEqual(['m2']);
    expect(Object.keys(saved('c1'))).toEqual(['m2']);
  });

  it('delete for me removes the translation', async () => {
    const store = await storeWithTranslations();
    store.dispatch(removeMessage({ messageId: 'm2' }));
    await flush();

    expect(Object.keys(saved('c1'))).toEqual(['m1']);
  });

  it('a message found deleted on reload loses its translation', async () => {
    const store = await storeWithTranslations();
    store.dispatch(
      loadMessagesThunk.fulfilled(
        {
          messages: [makeMessage(), makeMessage({ id: 'm2', content: '', deletedAt: '2026-12-01T00:01:00Z' })],
          nextCursor: null,
        },
        'req',
        { conversationId: 'c1', crypto: {} as never },
      ),
    );
    await flush();

    expect(Object.keys(store.getState().translation.byMessageId)).toEqual(['m1']);
    expect(Object.keys(saved('c1'))).toEqual(['m1']);
  });

  it('a deleted chat loses all its translations; other chats keep theirs', async () => {
    save('c1', { m9: { text: 'not loaded yet', from: 'ko', to: 'en' } });
    const store = makeStore([makeMessage(), makeMessage({ id: 'x1', conversationId: 'c2' })]);
    await translate(store, makeMessage());
    await translate(store, makeMessage({ id: 'x1', conversationId: 'c2' }));
    await flush();

    store.dispatch(removeConversation({ id: 'c1' }));
    await flush();

    expect(Object.keys(store.getState().translation.byMessageId)).toEqual(['x1']);
    expect(saved('c1')).toEqual({});
    expect(Object.keys(saved('c2'))).toEqual(['x1']);
  });
});

describe('sign-out', () => {
  it('clears translations from memory without writing to the phone', async () => {
    const store = makeStore();
    await translate(store, makeMessage());
    await flush();
    cacheSet.mockClear();

    store.dispatch(forceLogout());
    await flush();

    expect(store.getState().translation).toEqual({
      byMessageId: {},
      pending: {},
      errors: {},
      downloading: {},
    });
    expect(cacheSet).not.toHaveBeenCalled();
  });

  it('a save still queued at sign-out never lands', async () => {
    const store = makeStore();
    const arg = { message: makeMessage(), to: 'en' };
    store.dispatch(
      translateMessageThunk.fulfilled(
        {
          messageId: 'm1',
          translation: { conversationId: 'c1', text: 'Hello', from: 'ko', to: 'en', showOriginal: false },
        },
        'req',
        arg,
      ),
    );
    store.dispatch(forceLogout());
    await flush();

    expect(saved('c1')).toBeUndefined();
  });
});
