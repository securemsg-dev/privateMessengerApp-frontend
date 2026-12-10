/**
 * The three interface languages must stay in step: same keys, same
 * {{placeholders}}, nothing left empty.
 */
import fs from 'fs';
import path from 'path';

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

/** Every locale key written literally in the app's source. */
function keysUsedInCode(): string[] {
  const root = path.join(__dirname, '..', '..');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__') walk(full);
      } else if (/\.tsx?$/.test(entry.name)) files.push(full);
    }
  };
  walk(root);
  // Any quoted 'section.key' whose section is a locale section: t('…') calls,
  // keys picked by a ternary, and key tables kept as data.
  const sections = Object.keys(en).join('|');
  const quoted = new RegExp(`'((?:${sections})\\.[a-zA-Z0-9_]+)'`, 'g');
  const keys = new Set<string>();
  for (const file of files) {
    for (const m of fs.readFileSync(file, 'utf8').matchAll(quoted)) keys.add(m[1]);
  }
  return [...keys].sort();
}

describe('keys used in the code', () => {
  it('all exist in the locale files', () => {
    const missing = keysUsedInCode().filter((key) => !(key in locales.en));
    expect(missing).toEqual([]);
  });
});
