/**
 * i18n/languages.ts
 * ──────────────────
 * Translation-language names in the interface language ("Korean", "韩语",
 * "Korea"), from the `languages` section of the locale files; falls back to
 * the English name.
 */
import { languageNames, LangCode } from '../services/translate';

type T = (key: string, options: { defaultValue: string }) => string;

export function languageLabel(t: T, code: LangCode): string {
  return t(`languages.${code}`, { defaultValue: languageNames(code).englishName });
}
