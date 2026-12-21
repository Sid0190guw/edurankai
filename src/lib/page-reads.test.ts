// A read that failed must never reach a page looking like "there are none", and no read may hold the
// page. The two pages at the end are the ones this was written for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { readTogether } from './page-reads';
import { dbCircuitState, withDbTimeout } from './db-timeout';

const never = () => new Promise<never>(() => {});
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The breaker is module-global, so a test that leaves it open fails the next one. */
async function resetCircuit() {
  process.env.DB_CIRCUIT_COOLDOWN_MS = '1';
  await settle(5);
  dbCircuitState();
  delete process.env.DB_CIRCUIT_COOLDOWN_MS;
  await withDbTimeout(Promise.resolve(1), 'test.reset', 500);
}

describe('readTogether', () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => {
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await resetCircuit();
  });
  afterEach(async () => { await resetCircuit(); vi.restoreAllMocks(); });

  it('gives every answer back under its own name', async () => {
    const r = await readTogether('test', { courses: async () => ['a', 'b'], schools: async () => [] });
    expect(r).toEqual({ courses: { ok: true, value: ['a', 'b'] }, schools: { ok: true, value: [] } });
  });

  it('sends the reads together, not one after the other', async () => {
    const sent: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const read = (name: string) => async () => { sent.push(name); await gate; return name; };
    const waiting = readTogether('test', { a: read('a'), b: read('b') });
    await settle(5);
    expect(sent).toEqual(['a', 'b']);
    release();
    expect((await waiting).b).toEqual({ ok: true, value: 'b' });
  });

  it('a failed read is not an empty one, and costs the other read nothing', async () => {
    const r = await readTogether('test', {
      courses: async () => { throw Object.assign(new Error('Failed query: select'), { cause: new Error('relation "courses" does not exist') }); },
      schools: async () => ['s'],
    });
    expect(r.courses).toEqual({ ok: false, value: null });
    expect(r.schools).toEqual({ ok: true, value: ['s'] });
    // The log has the database's own reason, not the text of the query that failed.
    expect(errors.mock.calls.map((c: unknown[]) => c.join(' ')).join('\n')).toContain('courses could not be read: relation "courses" does not exist');
  });

  it('a read that is never answered stops being waited for, and the rest of the page goes on', async () => {
    const started = Date.now();
    const r = await readTogether('test', { courses: never, schools: async () => ['s'] }, 40);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(r).toEqual({ courses: { ok: false, value: null }, schools: { ok: true, value: ['s'] } });
  });

  it('an answer that arrives after the limit does not change what the page was given', async () => {
    const r = await readTogether('test', { courses: async () => { await settle(60); return ['late']; } }, 20);
    await settle(80);
    expect(r.courses).toEqual({ ok: false, value: null });
  });

  it('sends nothing while the circuit breaker is open', async () => {
    process.env.DB_CIRCUIT_OPEN_AFTER = '1';
    await withDbTimeout(never(), 'test.opener', 5).catch(() => {});
    delete process.env.DB_CIRCUIT_OPEN_AFTER;
    const read = vi.fn(async () => ['x']);
    const r = await readTogether('test', { courses: read });
    expect(read).not.toHaveBeenCalled();
    expect(r.courses.ok).toBe(false);
  });
});

describe('the public pages that read this way', () => {
  for (const file of ['src/pages/ecosystem.astro', 'src/pages/aquintutor/courses/index.astro']) {
    const s = readFileSync(file, 'utf8');
    it(file + ' waits for the database only inside the limit', () => {
      expect(s).toMatch(/await readTogether\(/);
      expect(s).not.toMatch(/await db\./);
      expect(s).not.toMatch(/await ensure/);
    });
    it(file + ' says what could not be loaded, and keeps that copy out of the CDN', () => {
      expect(s).toMatch(/could not be loaded just now/);
      expect(s).toMatch(/Astro\.response\.headers\.set\('x-era-degraded', '1'\)/);
    });
  }
});
