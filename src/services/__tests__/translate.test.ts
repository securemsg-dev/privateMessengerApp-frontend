import * as ExpoNetwork from 'expo-network';

import Native from '../../../modules/mlkit-translate';
import {
  deleteModel,
  downloadModels,
  getConnection,
  hasTranslatableText,
  identifyLanguage,
  isModelDownloaded,
  isTranslationError,
  languageNames,
  listDownloadedModels,
  MAX_CHUNK,
  missingModels,
  normalizeLanguageTag,
  splitForTranslation,
  SUPPORTED_LANGUAGES,
  toMlKitLanguage,
  translateText,
  TranslationError,
} from '../translate';

// jest/mocks/mlkit-translate.js — the in-memory ML Kit stand-in.
const mock = Native as unknown as {
  supportedLanguages: string[];
  identifyLanguage: jest.Mock;
  getDownloadedModels: jest.Mock;
  downloadModel: jest.Mock;
  deleteModel: jest.Mock;
  translate: jest.Mock;
  __reset: () => void;
};

beforeEach(() => mock.__reset());

/** The TranslationError code a promise rejects with. */
async function errorCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (isTranslationError(e)) return e.code;
    throw e;
  }
  throw new Error('expected a TranslationError');
}

// The jest/mocks/expo-network.js stand-in.
const Network = ExpoNetwork as unknown as {
  __setState(state: object): void;
  __reset(): void;
  getNetworkStateAsync: jest.Mock;
};

describe('getConnection', () => {
  afterEach(() => Network.__reset());

  it('tells Wi-Fi, mobile data and offline apart', async () => {
    expect(await getConnection()).toBe('wifi');
    Network.__setState({ type: 'ETHERNET', isConnected: true, isInternetReachable: true });
    expect(await getConnection()).toBe('wifi');
    Network.__setState({ type: 'CELLULAR', isConnected: true, isInternetReachable: true });
    expect(await getConnection()).toBe('cellular');
    Network.__setState({ type: 'NONE', isConnected: false, isInternetReachable: false });
    expect(await getConnection()).toBe('offline');
    Network.__setState({ type: 'WIFI', isConnected: true, isInternetReachable: false });
    expect(await getConnection()).toBe('offline');
  });

  it('asks (mobile data) when the connection is unclear', async () => {
    Network.__setState({ type: 'VPN', isConnected: true, isInternetReachable: true });
    expect(await getConnection()).toBe('cellular');
    Network.__setState({ type: 'UNKNOWN', isConnected: true });
    expect(await getConnection()).toBe('cellular');
    Network.getNetworkStateAsync.mockRejectedValueOnce(new Error('no permission'));
    expect(await getConnection()).toBe('cellular');
  });
});

describe('language codes', () => {
  it('maps the app interface languages to ML Kit codes', () => {
    expect(toMlKitLanguage('en')).toBe('en');
    expect(toMlKitLanguage('zh')).toBe('zh');
    expect(toMlKitLanguage('ms')).toBe('ms');
    expect(toMlKitLanguage('th')).toBe('th');
    expect(toMlKitLanguage('fil')).toBe('tl');
    expect(toMlKitLanguage('vi')).toBe('vi');
    expect(toMlKitLanguage('ko')).toBe('ko');
    expect(toMlKitLanguage('ja')).toBe('ja');
    expect(toMlKitLanguage('xx')).toBe('en');
  });

  it('normalises platform tags to bare ML Kit codes', () => {
    expect(normalizeLanguageTag('ko')).toBe('ko');
    expect(normalizeLanguageTag('pt-BR')).toBe('pt');
    expect(normalizeLanguageTag('zh_CN')).toBe('zh');
    expect(normalizeLanguageTag('iw')).toBe('he');
    expect(normalizeLanguageTag('in')).toBe('id');
    expect(normalizeLanguageTag('nb')).toBe('no');
    expect(normalizeLanguageTag('fil')).toBe('tl');
  });

  it('treats unknown and romanised text as undetected', () => {
    expect(normalizeLanguageTag('und')).toBeNull();
    expect(normalizeLanguageTag('')).toBeNull();
    expect(normalizeLanguageTag(null)).toBeNull();
    expect(normalizeLanguageTag('zh-Latn')).toBeNull();
    expect(normalizeLanguageTag('ja-Latn')).toBeNull();
  });

  it('builds the language list from ML Kit, with native names', () => {
    expect(SUPPORTED_LANGUAGES.map((l) => l.code).sort()).toEqual([...mock.supportedLanguages].sort());
    const byCode = Object.fromEntries(SUPPORTED_LANGUAGES.map((l) => [l.code, l]));
    expect(byCode.ko).toEqual({ code: 'ko', nativeName: '한국어', englishName: 'Korean' });
    expect(byCode.ms.nativeName).toBe('Bahasa Melayu');
    expect(byCode.zh.nativeName).toBe('中文');
    expect(byCode.th.nativeName).toBe('ไทย');
    const english = SUPPORTED_LANGUAGES.map((l) => l.englishName);
    expect(english).toEqual([...english].sort());
  });

  it('falls back to the code for a language without a name', () => {
    expect(languageNames('xx')).toEqual({ nativeName: 'xx', englishName: 'xx' });
  });
});

describe('identifyLanguage', () => {
  it('returns the detected language', async () => {
    mock.identifyLanguage.mockResolvedValueOnce('ko');
    await expect(identifyLanguage('안녕하세요')).resolves.toBe('ko');
  });

  it("returns null when ML Kit isn't sure", async () => {
    mock.identifyLanguage.mockResolvedValueOnce('und');
    await expect(identifyLanguage('ok')).resolves.toBeNull();
  });

  it('reads Indonesian as Malay (ML Kit often mixes them up)', async () => {
    mock.identifyLanguage.mockResolvedValueOnce('id');
    await expect(identifyLanguage('Jom makan tengah hari esok')).resolves.toBe('ms');
  });

  it('returns null for romanised text', async () => {
    mock.identifyLanguage.mockResolvedValueOnce('zh-Latn');
    await expect(identifyLanguage('ni hao ma')).resolves.toBeNull();
  });

  it("doesn't ask ML Kit about emoji, numbers or links", async () => {
    await expect(identifyLanguage('😂😂 123 https://example.com/x')).resolves.toBeNull();
    expect(mock.identifyLanguage).not.toHaveBeenCalled();
  });

  it('identifies the words, not the links', async () => {
    mock.identifyLanguage.mockResolvedValueOnce('ko');
    await identifyLanguage('여기 https://example.com/page 봐요');
    expect(mock.identifyLanguage.mock.calls[0][0]).not.toContain('example.com');
  });
});

describe('language packs', () => {
  it('never asks for English, which is built in', async () => {
    await expect(missingModels('ko', 'en')).resolves.toEqual(['ko']);
    await expect(missingModels('en', 'en')).resolves.toEqual([]);
    await expect(isModelDownloaded('en')).resolves.toBe(true);
  });

  it('lists both packs for two non-English languages', async () => {
    await expect(missingModels('ko', 'ms')).resolves.toEqual(['ko', 'ms']);
  });

  it('downloads only what is needed, on any network by default', async () => {
    await downloadModels(['en', 'ko', 'ko']);
    expect(mock.downloadModel).toHaveBeenCalledTimes(1);
    expect(mock.downloadModel).toHaveBeenCalledWith('ko', { wifiOnly: false });
    await expect(missingModels('ko', 'en')).resolves.toEqual([]);
    await expect(isModelDownloaded('ko')).resolves.toBe(true);
  });

  it('passes the Wi-Fi-only option through', async () => {
    await downloadModels(['ja'], { wifiOnly: true });
    expect(mock.downloadModel).toHaveBeenCalledWith('ja', { wifiOnly: true });
  });

  it('reports a failed download', async () => {
    mock.downloadModel.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'ERR_DOWNLOAD' }));
    expect(await errorCode(downloadModels(['ko']))).toBe('download_failed');
  });

  it('gives up on a download that never finishes', async () => {
    let finish!: () => void;
    mock.downloadModel.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    expect(await errorCode(downloadModels(['th'], { timeoutMs: 20 }))).toBe('download_timeout');
    finish(); // ML Kit finishing later is harmless
  });

  it('shares one download per language between callers', async () => {
    let finish!: () => void;
    mock.downloadModel.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    const first = downloadModels(['th']);
    const second = downloadModels(['th']);
    await Promise.resolve();
    finish();
    await Promise.all([first, second]);
    expect(mock.downloadModel).toHaveBeenCalledTimes(1);
  });

  it('starts a new download after a failed one', async () => {
    mock.downloadModel.mockRejectedValueOnce(new Error('offline'));
    expect(await errorCode(downloadModels(['vi']))).toBe('download_failed');
    await downloadModels(['vi']);
    expect(mock.downloadModel).toHaveBeenCalledTimes(2);
  });

  it('refuses languages ML Kit cannot translate', async () => {
    expect(await errorCode(downloadModels(['xx']))).toBe('unsupported');
    expect(mock.downloadModel).not.toHaveBeenCalled();
  });

  it('deletes a pack but never English', async () => {
    await downloadModels(['ko']);
    await deleteModel('ko');
    await deleteModel('en');
    expect(mock.deleteModel).toHaveBeenCalledTimes(1);
    await expect(listDownloadedModels()).resolves.toEqual(['en']);
  });
});

describe('hasTranslatableText', () => {
  it('needs real words', () => {
    expect(hasTranslatableText('안녕하세요 😊')).toBe(true);
    expect(hasTranslatableText('😂😂😂')).toBe(false);
    expect(hasTranslatableText('12345 !!')).toBe(false);
    expect(hasTranslatableText('https://example.com/a')).toBe(false);
    expect(hasTranslatableText('www.example.com')).toBe(false);
  });
});

describe('splitForTranslation', () => {
  const join = (text: string) => splitForTranslation(text).map((p) => p.text).join('');

  it('gives back the exact original text when joined', () => {
    const samples = [
      'Hello world',
      '  padded  ',
      'Line one\nLine two\n\n  Line three',
      'See https://example.com/a?b=1, then www.example.org.',
      'x'.repeat(2500),
      'Sentence one. '.repeat(200),
    ];
    for (const s of samples) expect(join(s)).toBe(s);
  });

  it('keeps links out of translation, sentence punctuation in', () => {
    const pieces = splitForTranslation('Look https://example.com/a?b=1. Nice');
    expect(pieces.filter((p) => !p.translate).map((p) => p.text)).toContain('https://example.com/a?b=1');
    expect(pieces.filter((p) => p.translate).map((p) => p.text)).toEqual(['Look', '. Nice']);
  });

  it('cuts long text at sentence ends into pieces of at most MAX_CHUNK', () => {
    const text = 'This is a sentence. '.repeat(150).trim(); // ~3,000 chars
    const chunks = splitForTranslation(text).filter((p) => p.translate);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.text.length).toBeLessThanOrEqual(MAX_CHUNK);
      expect(c.text.endsWith('.')).toBe(true);
    }
  });

  it('cuts CJK text at its own sentence marks', () => {
    const text = '这是一个句子。'.repeat(300); // 2,100 chars, no spaces
    const chunks = splitForTranslation(text).filter((p) => p.translate);
    expect(chunks.length).toBe(3);
    for (const c of chunks) expect(c.text.endsWith('。')).toBe(true);
  });

  it('falls back to a hard cut when there is no sentence end', () => {
    const chunks = splitForTranslation('a'.repeat(2500)).filter((p) => p.translate);
    expect(chunks.map((c) => c.text.length)).toEqual([1000, 1000, 500]);
  });
});

describe('translateText', () => {
  beforeEach(async () => {
    await downloadModels(['ko']);
    mock.downloadModel.mockClear();
  });

  it('translates a message', async () => {
    await expect(translateText('  안녕하세요  ', 'ko', 'en')).resolves.toBe('[ko>en] 안녕하세요');
    expect(mock.translate).toHaveBeenCalledWith('안녕하세요', 'ko', 'en');
  });

  it('keeps links and line breaks untouched', async () => {
    const out = await translateText('여기 봐요\n\nhttps://example.com/x 좋아요', 'ko', 'en');
    expect(out).toBe('[ko>en] 여기 봐요\n\nhttps://example.com/x [ko>en] 좋아요');
    for (const [text] of mock.translate.mock.calls) expect(text).not.toContain('example.com');
  });

  it('translates long text chunk by chunk, in order', async () => {
    const text = Array.from({ length: 60 }, (_, i) => `문장 번호 ${i} 입니다.`).join(' ').repeat(3);
    mock.translate.mockImplementation(async (t: string) => t.toUpperCase());
    const out = await translateText(text, 'ko', 'en');
    expect(mock.translate.mock.calls.length).toBeGreaterThan(1);
    for (const [chunk] of mock.translate.mock.calls) expect(chunk.length).toBeLessThanOrEqual(MAX_CHUNK);
    expect(out).toBe(text.toUpperCase());
  });

  it('skips messages that are only emoji, numbers or links', async () => {
    expect(await errorCode(translateText('😂😂😂', 'ko', 'en'))).toBe('unsupported');
    expect(await errorCode(translateText('2026 12 25', 'ko', 'en'))).toBe('unsupported');
    expect(await errorCode(translateText('https://example.com/a', 'ko', 'en'))).toBe('unsupported');
    expect(mock.translate).not.toHaveBeenCalled();
  });

  it('refuses to translate into the same language', async () => {
    expect(await errorCode(translateText('Hello there', 'en', 'en'))).toBe('same_language');
    expect(await errorCode(translateText('Olá', 'pt-BR', 'pt'))).toBe('same_language');
  });

  it('reports an undetected source language', async () => {
    expect(await errorCode(translateText('hmm ok', 'und', 'en'))).toBe('undetected');
  });

  it('refuses languages ML Kit cannot translate', async () => {
    expect(await errorCode(translateText('Salve', 'la', 'en'))).toBe('unsupported');
  });

  it('asks for a missing language pack instead of translating', async () => {
    expect(await errorCode(translateText('こんにちは', 'ja', 'en'))).toBe('model_missing');
    expect(mock.translate).not.toHaveBeenCalled();
  });

  it('reports a failed translation', async () => {
    mock.translate.mockRejectedValueOnce(Object.assign(new Error('boom'), { code: 'ERR_TRANSLATE' }));
    const err = await translateText('안녕하세요', 'ko', 'en').catch((e) => e);
    expect(err).toBeInstanceOf(TranslationError);
    expect(err.code).toBe('failed');
  });

  it('runs one ML Kit call at a time', async () => {
    let active = 0;
    let maxActive = 0;
    mock.translate.mockImplementation(async (t: string) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      return t;
    });
    await Promise.all([
      translateText('첫 번째\n두 번째', 'ko', 'en'),
      translateText('세 번째', 'ko', 'en'),
    ]);
    expect(mock.translate).toHaveBeenCalledTimes(3);
    expect(maxActive).toBe(1);
  });
});
