// Names the owner has retired from publication. Owner, 2026-12-24: publishing the name of the AI
// model programme was a business leak, so it appears nowhere a visitor, a crawler or a reader of this
// repository can find it: no page, record, search entry, sitemap, llms.txt, comment, test or document.
// The programme is "the AI model programme", at /research/models.
//
// The name is not written in this file either: it is decoded from base64 at run time, so a search of
// the repository for it finds nothing. Every tracked text file is checked for it as a whole word
// (place names that merely begin with the same letters are not matches).
//
// If this test fails, rewrite the line without the name. Do not add an exception.
import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const RETIRED = ['YW5hbnRh'].map((b) => Buffer.from(b, 'base64').toString('utf8'));
const TEXT = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx|astro|md|mdx|json|txt|xml|html|css|scss|sql|ya?ml|toml|webmanifest|svg|csv|ps1|sh|env\.example)$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.vercel', '.astro', 'coverage', '.output', '.netlify']);

function trackedFiles(): string[] {
  try {
    const out = execSync('git ls-files -z', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    const files = out.split('\0').filter(Boolean);
    if (files.length > 0) return files;
  } catch { /* no git in this environment: walk the tree instead */ }
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else found.push(p);
    }
  };
  walk('.');
  return found;
}

describe('retired names', () => {
  it('appear in no tracked text file, as a whole word, in any case', () => {
    const patterns = RETIRED.map((w) => new RegExp('(^|[^A-Za-z0-9])' + w + '(?![A-Za-z0-9])', 'i'));
    const hits: string[] = [];
    const files = trackedFiles().filter((f) => TEXT.test(f) && !/package-lock\.json$/.test(f));
    expect(files.length).toBeGreaterThan(100);
    for (const f of files) {
      let src = '';
      try { src = readFileSync(f, 'utf8'); } catch { continue; }
      const lines = src.split('\n');
      lines.forEach((line, i) => {
        if (patterns.some((re) => re.test(line))) hits.push(f + ':' + (i + 1));
      });
    }
    expect(hits, 'rewrite these lines without the retired name').toEqual([]);
  }, 60_000);

  it('the check matches the whole word in any case, and not a longer word that starts the same way', () => {
    const re = new RegExp('(^|[^A-Za-z0-9])' + RETIRED[0] + '(?![A-Za-z0-9])', 'i');
    const w = RETIRED[0];
    expect(re.test('The ' + w.toUpperCase() + ' programme')).toBe(true);
    expect(re.test('/research/' + w)).toBe(true);
    expect(re.test(w + '-first-model')).toBe(true);
    expect(re.test(w + 'pur district')).toBe(false);
    expect(re.test('x' + w)).toBe(false);
  });
});
