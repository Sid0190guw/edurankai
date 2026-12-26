// Public lookup codes come from the CSPRNG.
//
// Each of these is the only key a public page needs: the course-credential verify page looks up
// newCode(), the certificate verify page looks up generateSerial(), and /r/<slug> serves a shared
// resume by randomSlug(). Math.random is predictable from its own outputs, so a generator built on it
// lets someone who has seen a few codes work out the next ones. randomInt (node:crypto) does not.
// Formats are unchanged; these tests pin both the source of randomness and the shapes.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { newCode } from '@/lib/credential';

const ROOT = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');

/** The text of one top-level function, from its signature to the first closing brace at column 0. */
function body(src: string, signature: string): string {
  const start = src.indexOf(signature);
  if (start < 0) throw new Error('signature not found: ' + signature);
  const end = src.indexOf('\n}', start);
  return src.slice(start, end + 2);
}

const GENERATORS = [
  { file: 'src/lib/credential.ts', signature: 'export function newCode(): string {' },
  { file: 'src/lib/universal-certificates.ts', signature: 'function generateSerial(kind: string): string {' },
  { file: 'src/lib/resume.ts', signature: 'function randomSlug(): string {' },
];

describe('public lookup codes use the CSPRNG', () => {
  for (const g of GENERATORS) {
    it(g.file + ' draws with randomInt, not Math.random', () => {
      const src = read(g.file);
      const fn = body(src, g.signature);
      expect(fn).toContain('randomInt(0, ');
      expect(fn).not.toContain('Math.random');
      expect(src).toMatch(/import \{[^}]*\brandomInt\b[^}]*\} from 'node:crypto';/);
    });
  }
});

describe('formats are unchanged', () => {
  it('newCode is XXXX-XXXX-XXXX from the unambiguous alphabet', () => {
    for (let i = 0; i < 500; i++) {
      expect(newCode()).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    }
  });

  it('newCode reaches every character of its alphabet', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) for (const ch of newCode().replace(/-/g, '')) seen.add(ch);
    expect(seen.size).toBe(32);
  });

  it('the certificate serial keeps ERA-<KIND>-<YEAR>-<6> and its alphabet', () => {
    const fn = body(read('src/lib/universal-certificates.ts'), 'function generateSerial(kind: string): string {');
    expect(fn).toContain("const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';");
    expect(fn).toContain('for (let i = 0; i < 6; i++)');
    expect(fn).toContain('return `ERA-${k}-${y}-${s}`;');
  });

  it('the resume share slug keeps 10 characters from its alphabet', () => {
    const fn = body(read('src/lib/resume.ts'), 'function randomSlug(): string {');
    expect(fn).toContain("const abc = 'abcdefghjkmnpqrstuvwxyz23456789';");
    expect(fn).toContain('for (let i = 0; i < 10; i++)');
  });
});
