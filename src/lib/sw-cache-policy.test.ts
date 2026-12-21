// src/lib/sw-cache-policy.test.ts - what the service worker may answer from a saved copy, and when.
//
// THIS RUNS THE REAL FILE, it does not grep it. public/sw.js is copied verbatim to production and is
// compiled by nothing, so a text assertion would pass on a file that no longer parses. The worker is
// loaded in a VM with stand-ins for the browser's caches and network, and each request is put through
// its fetch listener.
//
// TWO FAULTS THESE HOLD DOWN. A candidate kept being shown the application gate from before a release,
// because the worker preferred a saved copy to a slow answer (August 2026). Then, with the database
// slow for days, the same rule showed people an earlier day's attendance page, or the homepage in
// place of mail and sign-in (December 2026).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Script, createContext } from 'node:vm';

const ORIGIN = 'https://www.edurankai.in';
const SOURCE = readFileSync(join(process.cwd(), 'public/sw.js'), 'utf8');

interface Reply { body?: string; status?: number; redirected?: boolean; after?: number; fails?: boolean }

/** Only what the worker reads. */
class FakeResponse {
  type = 'basic'; ok: boolean; status: number; redirected: boolean;
  constructor(public body = '', init: any = {}) {
    this.status = init.status ?? 200;
    this.ok = this.status >= 200 && this.status < 300;
    this.redirected = !!init.redirected;
  }
  clone() { return this; }
}

function worker(network: (path: string) => Reply) {
  const listeners: Record<string, (e: any) => void> = {};
  const stores = new Map<string, Map<string, FakeResponse>>();
  const asked: string[] = [];
  const pathOf = (r: any) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname + new URL(typeof r === 'string' ? r : r.url, ORIGIN).search;
  const cacheNamed = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    return { put: async (r: any, resp: FakeResponse) => { m.set(pathOf(r), resp); }, match: async (r: any) => m.get(pathOf(r)) };
  };
  const ctx: any = {
    self: {
      addEventListener: (name: string, fn: (e: any) => void) => { listeners[name] = fn; },
      skipWaiting: () => {}, clients: { claim: async () => {} }, location: { origin: ORIGIN },
    },
    caches: { open: async (n: string) => cacheNamed(n), keys: async () => [...stores.keys()], delete: async (n: string) => stores.delete(n) },
    fetch: (r: any) => new Promise((resolve, reject) => {
      const path = pathOf(r);
      asked.push(path);
      const a = network(path);
      setTimeout(() => (a.fails ? reject(new TypeError('Failed to fetch')) : resolve(new FakeResponse(a.body ?? 'live ' + path, a))), a.after ?? 0);
    }),
    Response: FakeResponse, URL, console, Promise,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  };
  new Script(SOURCE).runInContext(createContext(ctx));

  return {
    asked,
    saved: () => [...(stores.get(names().pages) ?? new Map()).keys()].sort(),
    stores,
    put: (path: string, body: string, kind: 'pages' | 'files' = 'pages') => cacheNamed(names()[kind]).put(path, new FakeResponse(body)),
    async run(event: string) {
      const waits: Promise<unknown>[] = [];
      listeners[event]({ waitUntil: (p: Promise<unknown>) => { waits.push(p); } });
      await vi.runAllTimersAsync();
      await Promise.all(waits);
    },
    /** null means the worker left the request to the browser. */
    async open(path: string, o: { method?: string; mode?: string; within?: number } = {}): Promise<FakeResponse | null | 'waiting'> {
      let answer: Promise<FakeResponse> | null = null;
      listeners.fetch({
        request: { url: ORIGIN + path, method: o.method ?? 'GET', mode: o.mode ?? 'navigate' },
        respondWith: (p: Promise<FakeResponse>) => { answer = p; }, waitUntil: (p: Promise<unknown>) => { p.catch(() => {}); },
      });
      if (!answer) return null;
      let out: FakeResponse | 'waiting' = 'waiting';
      (answer as Promise<FakeResponse>).then((r) => { out = r; }, (e) => { out = new FakeResponse('rejected ' + e.message, { status: 599 }); });
      if (o.within === undefined) await vi.runAllTimersAsync(); else await vi.advanceTimersByTimeAsync(o.within);
      return out;
    },
  };
}
function names() {
  return { pages: /PAGE_CACHE = '([^']+)'/.exec(SOURCE)![1], files: /STATIC_CACHE = '([^']+)'/.exec(SOURCE)![1] };
}
const body = (r: any) => (r === null || r === 'waiting' ? r : r.body);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('a slow page', () => {
  it('is waited for, even when an earlier copy was saved', async () => {
    const sw = worker(() => ({ after: 20_000, body: 'today' }));
    await sw.put('/portal/employee/attendance', 'yesterday');
    expect(await sw.open('/portal/employee/attendance', { within: 19_000 })).toBe('waiting');
    expect(body(await sw.open('/portal/employee/attendance'))).toBe('today');
  });

  it.each(['/portal/mail', '/portal/employee', '/verify', '/careers/some-role'])('is never answered with the homepage: %s', async (path) => {
    const sw = worker(() => ({ after: 8_000, body: 'the page asked for' }));
    await sw.put('/', 'homepage');
    expect(body(await sw.open(path))).toBe('the page asked for');
  });

  it('gives way to the saved copy only for a page built to work offline', async () => {
    const sw = worker(() => ({ after: 60_000, body: 'late' }));
    await sw.put('/portal/worklog', 'saved work log');
    expect(await sw.open('/portal/worklog', { within: 3_000 })).toBe('waiting');
    expect(body(await sw.open('/portal/worklog', { within: 4_000 }))).toBe('saved work log');
  });
});

describe('no connection', () => {
  it('shows the saved copy of a page that is saved', async () => {
    const sw = worker(() => ({ fails: true }));
    await sw.put('/careers', 'saved careers');
    await sw.put('/portal/worklog', 'saved work log');
    expect(body(await sw.open('/careers?q=engineer'))).toBe('saved careers');
    expect(body(await sw.open('/portal/worklog'))).toBe('saved work log');
  });

  it('says so for any other page, and does not pass the homepage off as it', async () => {
    const sw = worker(() => ({ fails: true }));
    await sw.put('/', 'homepage');
    const r: any = await sw.open('/portal/employee/attendance');
    expect(r.status).toBe(503);
    expect(r.body).toContain('This page could not be reached');
    expect(r.body).toContain('href="/portal/worklog"');
  });
});

describe('what is kept on the device', () => {
  it('is only the named pages, so nothing about a person stays behind after signing out', async () => {
    const sw = worker(() => ({}));
    for (const p of ['/careers', '/portal/worklog', '/portal/employee/payslips', '/portal/mail', '/portal/wellness', '/portal/employee', '/careers/some-role']) await sw.open(p);
    expect(sw.saved()).toEqual(['/careers', '/portal/worklog']);
  });

  it('is never the sign-in form in place of the page that sent somebody there', async () => {
    const sw = worker((p) => ({ redirected: p === '/portal/worklog' }));
    await sw.run('install');
    expect(sw.saved()).toContain('/careers');
    expect(sw.saved()).not.toContain('/portal/worklog');
  });

  it('is never a filtered list in place of the whole one', async () => {
    const sw = worker(() => ({}));
    await sw.open('/careers?q=engineer');
    expect(sw.saved()).toEqual([]);
  });

  it('is not lost because one page fails while the worker installs', async () => {
    const sw = worker((p) => ({ fails: p === '/ecosystem' }));
    await sw.run('install');
    expect(sw.saved()).toContain('/');
    expect(sw.saved()).not.toContain('/ecosystem');
  });

  it('is cleared of everything an earlier version saved', async () => {
    const sw = worker(() => ({}));
    await sw.open('/careers');
    sw.stores.set('edurankai-pages-v20', new Map([['/portal/employee/payslips', new FakeResponse('payslip')]]));
    await sw.run('activate');
    expect([...sw.stores.keys()]).toEqual([names().pages]);
  });
});

describe('requests the worker leaves alone', () => {
  it.each([
    ['/invite', 'the code entry page'],
    ['/invite/aBcD-token_123', 'signs the gate pass in a Set-Cookie header'],
    ['/apply', 'redirects by draft state'],
    ['/apply/step-1', 'a part-filled form'],
    ['/onboarding/form', 'spends a single-use code'],
    ['/portal/login', 'sign-in'],
    ['/portal/sign-out', 'sign-out'],
    ['/portal/forgot', 'account recovery'],
    ['/aquintutor/login', 'sign-in'],
    ['/hei/login', 'sign-in'],
    ['/admin', 'administration'],
    ['/admin/applications/invitations', 'administration'],
    ['/api/talent/gateway', 'the API'],
  ])('%s (%s)', async (path) => {
    const sw = worker(() => ({}));
    expect(await sw.open(path)).toBe(null);
    expect(sw.asked).toEqual([]);
  });

  it('a form being sent, and a request made by a script', async () => {
    const sw = worker(() => ({}));
    expect(await sw.open('/careers', { method: 'POST' })).toBe(null);
    expect(await sw.open('/portal/employee/attendance', { mode: 'cors' })).toBe(null);
  });

  // A near-miss must not be caught by the prefix: these are different pages.
  it('but not a page that merely starts with the same letters', async () => {
    const sw = worker(() => ({}));
    for (const p of ['/applying-tips', '/invitations-policy', '/portal/logins-explained']) expect(body(await sw.open(p))).toBe('live ' + p);
  });
});

describe('scripts and stylesheets', () => {
  it('are answered at once and corrected for the next page', async () => {
    const sw = worker(() => ({ body: 'new script' }));
    await sw.put('/era-ux.js', 'old script', 'files');
    expect(body(await sw.open('/era-ux.js', { mode: 'no-cors' }))).toBe('old script');
    expect(body(await sw.open('/era-ux.js', { mode: 'no-cors' }))).toBe('new script');
  });

  it('are not fetched again when their name carries a content hash', async () => {
    const sw = worker(() => ({}));
    await sw.open('/_astro/app.B1x9.js', { mode: 'no-cors' });
    await sw.open('/_astro/app.B1x9.js', { mode: 'no-cors' });
    expect(sw.asked).toEqual(['/_astro/app.B1x9.js']);
  });

  it('that failed are not saved', async () => {
    const sw = worker(() => ({ status: 500 }));
    await sw.open('/_astro/app.B1x9.js', { mode: 'no-cors' });
    expect(sw.stores.get(names().files)?.size).toBe(0);
  });
});

describe('the cache version', () => {
  // activate() deletes every cache it does not name, which is the only thing that clears old copies.
  it('is the same on all three cache names, or a bump leaves one behind', () => {
    const versions = Array.from(SOURCE.matchAll(/'edurankai-(?:static-|pages-)?(v\d+)'/g)).map((m) => m[1]);
    expect(versions.length).toBe(3);
    expect(new Set(versions).size).toBe(1);
  });
});
