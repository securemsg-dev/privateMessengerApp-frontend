/**
 * i18n/index.ts
 * ──────────────
 * App-wide i18next instance: English, Simplified Chinese, Bahasa Melayu, Thai,
 * Filipino, Vietnamese, Korean, Japanese. All are bundled (a few dozen KB
 * each); every key exists in every locale file (see __tests__/locales.test.ts).
 * The real language is applied asynchronously by loadSettingsThunk (saved
 * choice, else the phone's language); 'en' here is the pre-hydration default.
 * Import for side effects once in App.tsx before any screen renders.
 */
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from './locales/en.json';
import zh from './locales/zh.json';
import ms from './locales/ms.json';
import th from './locales/th.json';
import fil from './locales/fil.json';
import vi from './locales/vi.json';
import ko from './locales/ko.json';
import ja from './locales/ja.json';

/** App interface languages, all built in. */
export type Language = 'en' | 'zh' | 'ms' | 'th' | 'fil' | 'vi' | 'ko' | 'ja';

export const LANGUAGES: readonly Language[] = ['en', 'zh', 'ms', 'th', 'fil', 'vi', 'ko', 'ja'];

i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    zh: { translation: zh },
    ms: { translation: ms },
    th: { translation: th },
    fil: { translation: fil },
    vi: { translation: vi },
    ko: { translation: ko },
    ja: { translation: ja },
  },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

export default i18n;
