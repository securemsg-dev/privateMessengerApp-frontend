/**
 * The three interface languages must stay in step: same keys, same
 * {{placeholders}}, nothing left empty.
 */
import en from '../locales/en.json';
import ms from '../locales/ms.json';
import zh from '../locales/zh.json';

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === 'string') out[prefix + key] = value;
    else Object.assign(out, flatten(value, `${prefix}${key}.`));
  }
  return out;
}

const placeholders = (s: string) => (s.match(/\{\{\s*\w+\s*\}\}/g) ?? []).map((p) => p.replace(/\s/g, '')).sort();

const locales = { en: flatten(en), zh: flatten(zh), ms: flatten(ms) };

describe('locale files', () => {
  it.each(['zh', 'ms'] as const)('%s has exactly the English keys', (lang) => {
    expect(Object.keys(locales[lang]).sort()).toEqual(Object.keys(locales.en).sort());
  });

  it.each(['zh', 'ms'] as const)('%s keeps every {{placeholder}}', (lang) => {
    const wrong = Object.keys(locales.en).filter(
      (key) => JSON.stringify(placeholders(locales.en[key])) !== JSON.stringify(placeholders(locales[lang][key] ?? '')),
    );
    expect(wrong).toEqual([]);
  });

  it.each(['en', 'zh', 'ms'] as const)('%s has no empty strings', (lang) => {
    expect(Object.entries(locales[lang]).filter(([, v]) => !v.trim())).toEqual([]);
  });
});
