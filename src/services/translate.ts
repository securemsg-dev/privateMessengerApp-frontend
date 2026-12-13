/**
 * services/translate.ts
 * ──────────────────────
 * On-device message translation with Google ML Kit, through the local Expo
 * module in modules/mlkit-translate. This is the only file that talks to it.
 *
 * Privacy: message text never leaves the phone. ML Kit detects the language
 * and translates on-device; its only network use is downloading a language
 * pack (straight away on Wi-Fi, after asking on mobile data) and its own
 * usage metrics, which never contain the text (see
 * modules/mlkit-translate/README.md).
 */
import * as Network from 'expo-network';

import MlkitTranslate, { type MlkitTranslateModule } from '../../modules/mlkit-translate';

/** BCP-47 language code as ML Kit uses it ('en', 'zh', 'ms', 'ko', …). */
export type LangCode = string;

export const ENGLISH: LangCode = 'en';

export type TranslationErrorCode =
  | 'unsupported' // nothing to translate, or a language/build ML Kit can't handle
  | 'undetected' // couldn't tell which language the message is in
  | 'same_language' // already in the target language
  | 'model_missing' // a language pack has to be downloaded first
  | 'download_failed'
  | 'download_timeout' // a pack didn't finish downloading in time (often: phone holds big downloads for Wi-Fi)
  | 'failed';

export class TranslationError extends Error {
  readonly code: TranslationErrorCode;

  constructor(code: TranslationErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'TranslationError';
    this.code = code;
  }
}

/** Safer than `instanceof` once Babel has compiled the Error subclass. */
export function isTranslationError(e: unknown): e is TranslationError {
  return (e as { name?: unknown } | null)?.name === 'TranslationError';
}

/* ── Languages ─────────────────────────────────────────── */

/** Native and English names for ML Kit's translation languages. */
const NAMES: Record<LangCode, [nativeName: string, englishName: string]> = {
  af: ['Afrikaans', 'Afrikaans'],
  ar: ['العربية', 'Arabic'],
  be: ['Беларуская', 'Belarusian'],
  bg: ['Български', 'Bulgarian'],
  bn: ['বাংলা', 'Bengali'],
  ca: ['Català', 'Catalan'],
  cs: ['Čeština', 'Czech'],
  cy: ['Cymraeg', 'Welsh'],
  da: ['Dansk', 'Danish'],
  de: ['Deutsch', 'German'],
  el: ['Ελληνικά', 'Greek'],
  en: ['English', 'English'],
  eo: ['Esperanto', 'Esperanto'],
  es: ['Español', 'Spanish'],
  et: ['Eesti', 'Estonian'],
  fa: ['فارسی', 'Persian'],
  fi: ['Suomi', 'Finnish'],
  fr: ['Français', 'French'],
  ga: ['Gaeilge', 'Irish'],
  gl: ['Galego', 'Galician'],
  gu: ['ગુજરાતી', 'Gujarati'],
  he: ['עברית', 'Hebrew'],
  hi: ['हिन्दी', 'Hindi'],
  hr: ['Hrvatski', 'Croatian'],
  ht: ['Kreyòl ayisyen', 'Haitian Creole'],
  hu: ['Magyar', 'Hungarian'],
  id: ['Bahasa Indonesia', 'Indonesian'],
  is: ['Íslenska', 'Icelandic'],
  it: ['Italiano', 'Italian'],
  ja: ['日本語', 'Japanese'],
  ka: ['ქართული', 'Georgian'],
  kn: ['ಕನ್ನಡ', 'Kannada'],
  ko: ['한국어', 'Korean'],
  lt: ['Lietuvių', 'Lithuanian'],
  lv: ['Latviešu', 'Latvian'],
  mk: ['Македонски', 'Macedonian'],
  mr: ['मराठी', 'Marathi'],
  ms: ['Bahasa Melayu', 'Malay'],
  mt: ['Malti', 'Maltese'],
  nl: ['Nederlands', 'Dutch'],
  no: ['Norsk', 'Norwegian'],
  pl: ['Polski', 'Polish'],
  pt: ['Português', 'Portuguese'],
  ro: ['Română', 'Romanian'],
  ru: ['Русский', 'Russian'],
  sk: ['Slovenčina', 'Slovak'],
  sl: ['Slovenščina', 'Slovenian'],
  sq: ['Shqip', 'Albanian'],
  sv: ['Svenska', 'Swedish'],
  sw: ['Kiswahili', 'Swahili'],
  ta: ['தமிழ்', 'Tamil'],
  te: ['తెలుగు', 'Telugu'],
  th: ['ไทย', 'Thai'],
  tl: ['Tagalog', 'Tagalog'],
  tr: ['Türkçe', 'Turkish'],
  uk: ['Українська', 'Ukrainian'],
  ur: ['اردو', 'Urdu'],
  vi: ['Tiếng Việt', 'Vietnamese'],
  zh: ['中文', 'Chinese'],
};

export interface SupportedLanguage {
  code: LangCode;
  nativeName: string;
  englishName: string;
}

/** Display names for a language code; unknown codes fall back to the code. */
export function languageNames(code: LangCode): { nativeName: string; englishName: string } {
  const names = NAMES[code];
  return names
    ? { nativeName: names[0], englishName: names[1] }
    : { nativeName: code, englishName: code };
}

/**
 * Every language this build can translate, from ML Kit's own language enum
 * (never a hand-kept list), sorted by English name. Empty when the native
 * module isn't in this build.
 */
export const SUPPORTED_LANGUAGES: SupportedLanguage[] = (MlkitTranslate?.supportedLanguages ?? [])
  .map((code) => ({ code, ...languageNames(code) }))
  .sort((a, b) => (a.englishName < b.englishName ? -1 : a.englishName > b.englishName ? 1 : 0));

const SUPPORTED_CODES = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));

export function isSupportedLanguage(code: LangCode): boolean {
  return SUPPORTED_CODES.has(code);
}

/** False in builds without the native module (Expo Go, web, older dev clients). */
/** Rough download size of one language pack (ML Kit gives no exact figure). */
export const APPROX_PACK_MB = 30;

export function isTranslationAvailable(): boolean {
  return MlkitTranslate !== null;
}

/**
 * App interface language → ML Kit code. Messages are always translated into
 * the app language, so there is no separate setting to get wrong.
 */
const UI_TO_MLKIT: Record<string, LangCode> = {
  en: 'en',
  zh: 'zh',
  ms: 'ms',
  th: 'th',
  fil: 'tl', // ML Kit calls Filipino "Tagalog"
  vi: 'vi',
  ko: 'ko',
  ja: 'ja',
};

export function toMlKitLanguage(uiLanguage: string): LangCode {
  return UI_TO_MLKIT[uiLanguage] ?? ENGLISH;
}

/** Old/alternative codes some platforms report → the code ML Kit translates with. */
const ALIASES: Record<string, LangCode> = {
  iw: 'he',
  in: 'id',
  ji: 'yi',
  jw: 'jv',
  nb: 'no',
  nn: 'no',
  fil: 'tl',
};

/**
 * Normalise a language tag to the bare ML Kit code: 'pt-BR' → 'pt',
 * 'iw' → 'he'. Null for 'und' (unknown) and for romanised text such as
 * 'zh-Latn' (pinyin) or 'ja-Latn', which those languages' packs can't read.
 */
export function normalizeLanguageTag(tag: string | null | undefined): LangCode | null {
  if (!tag) return null;
  const [primary, ...rest] = tag.trim().toLowerCase().replace(/_/g, '-').split('-');
  if (!primary || primary === 'und') return null;
  if (rest.includes('latn')) return null;
  return ALIASES[primary] ?? primary;
}

/* ── Text handling ─────────────────────────────────────── */

/** Longest piece handed to ML Kit in one call. */
export const MAX_CHUNK = 1000;

const URL_PATTERN = '(?:https?:\\/\\/|www\\.)[^\\s<>"\']+';
const LETTER = /\p{L}/u;
// One sentence with its closing punctuation and trailing spaces, or the
// unpunctuated rest of the text.
const SENTENCE = /[^.!?。！？…]*[.!?。！？…]+["'”’)\]」』]*\s*|[^.!?。！？…]+$/g;

interface Piece {
  text: string;
  /** False for links, spacing, line breaks, emoji and numbers: kept as-is. */
  translate: boolean;
}

function withoutUrls(text: string): string {
  return text.replace(new RegExp(URL_PATTERN, 'gi'), ' ');
}

/** True when there are real words to translate (not only emoji, numbers, links). */
export function hasTranslatableText(text: string): boolean {
  return LETTER.test(withoutUrls(text));
}

/** Split at links; trailing sentence punctuation stays with the text. */
function splitUrls(text: string): { text: string; url: boolean }[] {
  const re = new RegExp(URL_PATTERN, 'gi');
  const out: { text: string; url: boolean }[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const url = m[0].replace(/[.,!?;:)\]]+$/, '');
    if (m.index > last) out.push({ text: text.slice(last, m.index), url: false });
    out.push({ text: url, url: true });
    last = m.index + url.length;
    re.lastIndex = last;
  }
  if (last < text.length) out.push({ text: text.slice(last), url: false });
  return out;
}

/** Translate the words; keep the surrounding spaces exactly as written. */
function pushText(pieces: Piece[], text: string) {
  const lead = text.match(/^\s*/)![0];
  const trail = text.slice(lead.length).match(/\s*$/)![0];
  const core = text.slice(lead.length, text.length - trail.length);
  if (lead) pieces.push({ text: lead, translate: false });
  if (core) pieces.push({ text: core, translate: LETTER.test(core) });
  if (trail) pieces.push({ text: trail, translate: false });
}

/** Last resort for a run with no sentence breaks: cut at a space, else hard. */
function hardSplit(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > MAX_CHUNK) {
    const space = rest.lastIndexOf(' ', MAX_CHUNK);
    const cut = space > MAX_CHUNK / 2 ? space + 1 : MAX_CHUNK;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) parts.push(rest);
  return parts;
}

/** A line longer than MAX_CHUNK → whole sentences packed into chunks. */
function pushLine(pieces: Piece[], line: string) {
  if (line.length <= MAX_CHUNK) {
    pushText(pieces, line);
    return;
  }
  const matched = line.match(SENTENCE);
  const sentences = matched && matched.join('') === line ? matched : [line];
  let chunk = '';
  for (const sentence of sentences) {
    if (sentence.length > MAX_CHUNK) {
      if (chunk) pushText(pieces, chunk);
      chunk = '';
      for (const part of hardSplit(sentence)) pushText(pieces, part);
      continue;
    }
    if (chunk.length + sentence.length > MAX_CHUNK) {
      pushText(pieces, chunk);
      chunk = '';
    }
    chunk += sentence;
  }
  if (chunk) pushText(pieces, chunk);
}

/**
 * Cut a message into what ML Kit should translate and what must come back
 * untouched (links, line breaks, spacing, emoji-only bits). Each translatable
 * piece is at most MAX_CHUNK characters. Joining every piece's text gives the
 * original message back exactly.
 */
export function splitForTranslation(text: string): Piece[] {
  const pieces: Piece[] = [];
  for (const part of splitUrls(text)) {
    if (part.url) {
      pieces.push({ text: part.text, translate: false });
      continue;
    }
    // Line breaks stay where they were; each line is translated on its own.
    for (const segment of part.text.split(/([ \t]*\r?\n\s*)/)) {
      if (!segment) continue;
      if (/\n/.test(segment)) pieces.push({ text: segment, translate: false });
      else pushLine(pieces, segment);
    }
  }
  return pieces;
}

/* ── Native calls ──────────────────────────────────────── */

function native(): MlkitTranslateModule {
  if (!MlkitTranslate) {
    throw new TranslationError('unsupported', 'Translation is not available in this build');
  }
  return MlkitTranslate;
}

function nativeError(e: unknown, fallback: TranslationErrorCode): TranslationError {
  const err = e as { code?: string; message?: string } | null;
  return new TranslationError(err?.code === 'ERR_UNSUPPORTED' ? 'unsupported' : fallback, err?.message);
}

// One ML Kit call at a time: the native side keeps a single translator open
// and swaps it when the language pair changes, and low-RAM phones shouldn't
// load two language packs at once.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Detected language → the language to translate from. ML Kit often can't
 * tell Malay from Indonesian; the app is for Malaysia, so "Indonesian" is
 * read as Malay (no extra pack, no Malay→Malay "translation").
 */
const DETECTED_AS: Record<LangCode, LangCode> = { id: 'ms' };

/** The message's language, or null when ML Kit isn't sure. */
export async function identifyLanguage(text: string): Promise<LangCode | null> {
  const mod = native();
  const sample = withoutUrls(text).trim().slice(0, 2 * MAX_CHUNK);
  if (!LETTER.test(sample)) return null;
  try {
    const lang = normalizeLanguageTag(await mod.identifyLanguage(sample));
    return lang ? DETECTED_AS[lang] ?? lang : null;
  } catch (e) {
    throw nativeError(e, 'failed');
  }
}

async function downloadedModels(): Promise<Set<LangCode>> {
  try {
    return new Set(await native().getDownloadedModels());
  } catch (e) {
    throw nativeError(e, 'failed');
  }
}

export async function isModelDownloaded(lang: LangCode): Promise<boolean> {
  if (lang === ENGLISH) return true;
  return (await downloadedModels()).has(lang);
}

/** Language packs still needed to translate from → to. English is built in. */
export async function missingModels(from: LangCode, to: LangCode): Promise<LangCode[]> {
  const needed = [...new Set([from, to])].filter((lang) => lang !== ENGLISH);
  if (needed.length === 0) return [];
  const have = await downloadedModels();
  return needed.filter((lang) => !have.has(lang));
}

export type Connection = 'wifi' | 'cellular' | 'offline';

/**
 * How the phone is online right now, to decide whether a language pack may
 * download without asking. Anything that isn't clearly Wi-Fi or Ethernet
 * (mobile data, VPN, unknown) counts as mobile data, so the user is asked.
 */
export async function getConnection(): Promise<Connection> {
  try {
    const state = await Network.getNetworkStateAsync();
    if (
      state.type === Network.NetworkStateType.NONE ||
      state.isConnected === false ||
      state.isInternetReachable === false
    ) {
      return 'offline';
    }
    if (
      state.type === Network.NetworkStateType.WIFI ||
      state.type === Network.NetworkStateType.ETHERNET
    ) {
      return 'wifi';
    }
    return 'cellular';
  } catch {
    return 'cellular';
  }
}

/** Language packs on this phone, English included. */
export async function listDownloadedModels(): Promise<LangCode[]> {
  const have = await downloadedModels();
  have.add(ENGLISH);
  return [...have];
}

/**
 * How long to wait for one ~30 MB pack before giving up. ML Kit reports no
 * progress, and Android (MIUI especially) can hold a big download on mobile
 * data "until Wi-Fi" forever, so without a limit the spinner never ends.
 */
export const DOWNLOAD_TIMEOUT_MS: Record<Exclude<Connection, 'offline'>, number> = {
  wifi: 3 * 60_000,
  cellular: 2 * 60_000,
};

// One native download per language at a time: a second tap, or another
// message in the same language, waits for the download already running.
const inFlight = new Map<LangCode, Promise<void>>();

function downloadOnce(lang: LangCode, wifiOnly: boolean): Promise<void> {
  let running = inFlight.get(lang);
  if (!running) {
    running = native()
      .downloadModel(lang, { wifiOnly })
      .then(
        () => undefined,
        (e: unknown) => {
          throw nativeError(e, 'download_failed');
        },
      )
      .finally(() => inFlight.delete(lang));
    inFlight.set(lang, running);
  }
  return running;
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TranslationError('download_timeout')), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Download language packs (~30 MB each), one after another. Downloads on any
 * network by default: with `wifiOnly`, Android waits for Wi-Fi before even
 * starting. Gives up on a pack after `timeoutMs` with 'download_timeout'; ML
 * Kit may still finish it in the background, and the next try finds it.
 */
export async function downloadModels(
  langs: LangCode[],
  opts: { wifiOnly?: boolean; timeoutMs?: number } = {},
): Promise<void> {
  native();
  for (const lang of new Set(langs)) {
    if (lang === ENGLISH) continue;
    if (!isSupportedLanguage(lang)) throw new TranslationError('unsupported', `Can't translate '${lang}'`);
    await withTimeout(
      downloadOnce(lang, opts.wifiOnly ?? false),
      opts.timeoutMs ?? DOWNLOAD_TIMEOUT_MS.cellular,
    );
  }
}

/** Free a language pack's storage. English is built in and stays. */
export async function deleteModel(lang: LangCode): Promise<void> {
  if (lang === ENGLISH) return;
  const mod = native();
  // Queued so a translation using this pack finishes first.
  await serial(async () => {
    try {
      await mod.deleteModel(lang);
    } catch (e) {
      throw nativeError(e, 'failed');
    }
  });
}

/**
 * Translate a message on-device. Links, line breaks and emoji come back
 * untouched; long text is translated in sentence-sized chunks. Both language
 * packs must be downloaded first (see missingModels / downloadModels).
 */
export async function translateText(text: string, from: LangCode, to: LangCode): Promise<string> {
  const mod = native();
  const pieces = splitForTranslation(text.trim());
  if (!pieces.some((p) => p.translate)) {
    throw new TranslationError('unsupported', 'Nothing to translate');
  }
  const source = normalizeLanguageTag(from);
  const target = normalizeLanguageTag(to);
  if (!source) throw new TranslationError('undetected');
  if (!target) throw new TranslationError('unsupported', `Can't translate into '${to}'`);
  if (source === target) throw new TranslationError('same_language');
  if (!isSupportedLanguage(source) || !isSupportedLanguage(target)) {
    throw new TranslationError('unsupported', `Can't translate '${source}' to '${target}'`);
  }
  if ((await missingModels(source, target)).length > 0) {
    throw new TranslationError('model_missing');
  }

  return serial(async () => {
    const out: string[] = [];
    for (const piece of pieces) {
      if (!piece.translate) {
        out.push(piece.text);
        continue;
      }
      try {
        out.push(await mod.translate(piece.text, source, target));
      } catch (e) {
        throw nativeError(e, 'failed');
      }
    }
    return out.join('');
  });
}
