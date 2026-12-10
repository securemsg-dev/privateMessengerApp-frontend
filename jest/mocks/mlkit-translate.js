// In-memory stand-in for the local ML Kit module (modules/mlkit-translate).
// Tests import the same path to reach this object and steer it.

// ML Kit's translation languages (TranslateLanguage enum, ML Kit 17 / 9).
const SUPPORTED = [
  'af', 'ar', 'be', 'bg', 'bn', 'ca', 'cs', 'cy', 'da', 'de', 'el', 'en', 'eo', 'es', 'et',
  'fa', 'fi', 'fr', 'ga', 'gl', 'gu', 'he', 'hi', 'hr', 'ht', 'hu', 'id', 'is', 'it', 'ja',
  'ka', 'kn', 'ko', 'lt', 'lv', 'mk', 'mr', 'ms', 'mt', 'nl', 'no', 'pl', 'pt', 'ro', 'ru',
  'sk', 'sl', 'sq', 'sv', 'sw', 'ta', 'te', 'th', 'tl', 'tr', 'uk', 'ur', 'vi', 'zh',
];

const downloaded = new Set(['en']);

const defaults = {
  identifyLanguage: async () => 'und',
  getDownloadedModels: async () => [...downloaded],
  downloadModel: async (lang) => {
    downloaded.add(lang);
  },
  deleteModel: async (lang) => {
    if (lang !== 'en') downloaded.delete(lang);
  },
  // Recognisable fake translation: "[ko>en] text".
  translate: async (text, from, to) => `[${from}>${to}] ${text}`,
};

const mock = {
  supportedLanguages: SUPPORTED,
  identifyLanguage: jest.fn(defaults.identifyLanguage),
  getDownloadedModels: jest.fn(defaults.getDownloadedModels),
  downloadModel: jest.fn(defaults.downloadModel),
  deleteModel: jest.fn(defaults.deleteModel),
  translate: jest.fn(defaults.translate),
  /** Back to "only English downloaded" with default behaviour and no recorded calls. */
  __reset() {
    downloaded.clear();
    downloaded.add('en');
    for (const name of Object.keys(defaults)) {
      mock[name].mockReset();
      mock[name].mockImplementation(defaults[name]);
    }
  },
};

module.exports = { __esModule: true, default: mock };
