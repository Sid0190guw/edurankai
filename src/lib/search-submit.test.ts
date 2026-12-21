import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { changedJobPaths, submitChangedJobs } from './search-submit';

const dbWith = (rows: any[]) => ({ execute: vi.fn(async () => rows) });

describe('telling search engines about changed jobs', () => {
  it('sends the changed job pages and the two lists they appear on, on the address the site is served on', async () => {
    const submit = vi.fn(async (_origin: string, _paths: string[]) => ({ ok: true, status: 200, message: '4 addresses submitted.' }));
    const r = await submitChangedJobs(dbWith([{ slug: 'a' }, { slug: 'b' }]), false, submit);
    expect(submit).toHaveBeenCalledWith('https://www.edurankai.in', ['/careers', '/careers/opportunities', '/careers/a', '/careers/b']);
    expect(r).toEqual({ ok: true, count: 2, message: '4 addresses submitted.' });
  });

  it('sends nothing on a day when nothing changed', async () => {
    const submit = vi.fn();
    expect(await submitChangedJobs(dbWith([]), false, submit as any)).toEqual({ ok: true, count: 0, message: 'No job page changed.' });
    expect(submit).not.toHaveBeenCalled();
  });

  it('reports a refusal as a refusal', async () => {
    const r = await submitChangedJobs(dbWith([{ slug: 'a' }]), false, (async () => ({ ok: false, status: 403, message: 'IndexNow answered 403.' })) as any);
    expect(r).toEqual({ ok: false, count: 1, message: 'IndexNow answered 403.' });
  });

  it('does not hide a failed read behind an empty list', async () => {
    await expect(changedJobPaths({ execute: async () => { throw new Error('connection terminated'); } })).rejects.toThrow('connection terminated');
  });

  it('is scheduled, and the health page knows it', () => {
    const crons = JSON.parse(readFileSync('vercel.json', 'utf8')).crons as { path: string; schedule: string }[];
    const mine = crons.find((c) => c.path === '/api/cron/search-submit');
    expect(mine).toBeTruthy();
    expect(readFileSync('src/lib/observability-health.ts', 'utf8')).toContain("{ path: '/api/cron/search-submit', schedule: '" + mine!.schedule + "' }");
  });
});
