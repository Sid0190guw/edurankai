// src/lib/mail-address-ask.test.ts — the check a sign-in makes before it lands: is this person first asked for a
// personal address? Run against stand-ins for the database, the switches and the mailbox's gate. The bound is
// the real one (src/lib/db-timeout.ts), so what a slow check does to the circuit breaker is the real behaviour.
//
// And the four sign-ins that make the check, pinned in their source: each asks only after its session is open,
// and lands where the check says.
//
// NO DATABASE. `@/lib/db` is replaced below. Every address and id is invented.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const h = vi.hoisted(() => ({
  switches: {} as Record<string, boolean | null>,
  switchKeys: [] as string[],
  user: null as any,
  userSelect: null as any,
  selects: [] as { columns: string[]; where: unknown }[],
  gate: (_u: any): any => ({ allowed: true, reason: 'ok', via: 'employee', denial: null }),
  gateCalls: [] as any[],
  row: null as any,
  rowError: null as any,
  sent: [] as { sql: string; params: unknown[] }[],
  hang: false,
}));

const dialect = new PgDialect();
vi.mock('@/lib/db', () => ({
  db: {
    select: (columns: Record<string, unknown>) => ({
      from: () => ({
        where: (where: unknown) => ({
          limit: () => {
            h.selects.push({ columns: Object.keys(columns || {}), where });
            if (h.hang) return new Promise(() => {});
            return Promise.resolve(h.user ? [h.user] : []);
          },
        }),
      }),
    }),
    execute: async (statement: any) => {
      const q = dialect.sqlToQuery(statement);
      h.sent.push({ sql: q.sql.replace(/\s+/g, ' ').trim(), params: q.params });
      if (h.rowError) throw h.rowError;
      return h.row ? [h.row] : [];
    },
  },
}));
vi.mock('@/lib/feature-flags', () => ({
  featureSwitchState: async (key: string) => { h.switchKeys.push(key); return key in h.switches ? h.switches[key] : false; },
}));
vi.mock('@/lib/auth/mail-access', () => ({ canUseMailbox: async (u: any) => { h.gateCalls.push(u); return h.gate(u); } }));

import { addressAskAnswer, askOnceToday, markAskedToday, signInDestination } from './mail-address-ask';
import { ASK_BUDGET_MS, ASK_DAY_COOKIE, askDayMark, askPageFor } from './mail-address-ask-rule';
import { dbCircuitOpen, dbCircuitState, withDbTimeout } from './db-timeout';

const ME = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2027-01-01T10:00:00Z');
const person = (over: Record<string, unknown> = {}) => ({
  id: ME, email: 'asha.example@edurankai.in', role: 'employee', assignedDepartmentId: null, isActive: true, ...over,
});
const pgError = (code: string, message: string) => Object.assign(new Error('select failed'), { cause: { code, message } });

beforeEach(() => {
  h.switches = { mailPersonalAddressAsk: true, mailPersonalCopies: true };
  h.switchKeys.length = 0;
  h.user = person();
  h.selects.length = 0;
  h.gate = () => ({ allowed: true, reason: 'ok', via: 'employee', denial: null });
  h.gateCalls.length = 0;
  h.row = null;
  h.rowError = null;
  h.sent.length = 0;
  h.hang = false;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('who is asked', () => {
  it('nobody while the asking switch is off or unreadable, and nothing else is read', async () => {
    h.switches.mailPersonalAddressAsk = false;
    expect(await addressAskAnswer(ME, NOW)).toBe('switch-off');
    h.switches.mailPersonalAddressAsk = null;
    expect(await addressAskAnswer(ME, NOW)).toBe('switch-unreadable');
    expect(h.switchKeys).toEqual(['mailPersonalAddressAsk', 'mailPersonalAddressAsk']);
    expect(h.selects).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it('nobody while copies themselves are not on: there would be nowhere to give an address', async () => {
    h.switches.mailPersonalCopies = false;
    expect(await addressAskAnswer(ME, NOW)).toBe('copies-off');
    h.switches.mailPersonalCopies = null;
    expect(await addressAskAnswer(ME, NOW)).toBe('copies-off');
    // The two switches by their names in the catalogue, the asking one first.
    expect(h.switchKeys).toEqual(['mailPersonalAddressAsk', 'mailPersonalCopies', 'mailPersonalAddressAsk', 'mailPersonalCopies']);
    expect(h.selects).toEqual([]);
  });

  it('nobody without an active account, and the account is read without its password', async () => {
    h.user = null;
    expect(await addressAskAnswer(ME, NOW)).toBe('no-account');
    h.user = person({ isActive: false });
    expect(await addressAskAnswer(ME, NOW)).toBe('no-account');
    expect(h.selects[0].columns.sort()).toEqual(['assignedDepartmentId', 'email', 'id', 'isActive', 'role']);
    expect(h.gateCalls).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it('nobody whose mailbox is not open to them, asked of the mailbox\'s own gate with the account as read', async () => {
    h.gate = () => ({ allowed: false, reason: 'no-record', via: null, denial: { title: 'x', reason: 'y' } });
    expect(await addressAskAnswer(ME, NOW)).toBe('no-mailbox');
    expect(h.gateCalls).toEqual([{ id: ME, email: 'asha.example@edurankai.in', role: 'employee', assignedDepartmentId: null, isActive: true }]);
    expect(h.sent).toEqual([]);
  });

  it('nobody before the tables, or the column for "I have none", exist', async () => {
    h.rowError = pgError('42P01', 'relation "mail_personal_destinations" does not exist');
    expect(await addressAskAnswer(ME, NOW)).toBe('not-set-up');
    h.rowError = pgError('42703', 'column d.none_declared_at does not exist');
    expect(await addressAskAnswer(ME, NOW)).toBe('not-set-up');
  });

  it('any other failure is thrown, for the caller to log and go on', async () => {
    h.rowError = pgError('08006', 'connection terminated');
    await expect(addressAskAnswer(ME, NOW)).rejects.toThrow('select failed');
  });

  it('reads only this person\'s row, and asks by the rule', async () => {
    expect(await addressAskAnswer(ME, NOW)).toBe('ask');
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].sql).toBe('SELECT d.address, d.verified_at, d.closed_at, d.pending_address, d.code_expires_at, d.none_declared_at FROM mail_personal_destinations d WHERE d.user_id = $1::uuid');
    expect(h.sent[0].params).toEqual([ME]);

    const answered: any[] = [
      { address: 'me@example.net', verified_at: '2026-12-30T10:00:00Z', closed_at: null, pending_address: null, code_expires_at: null, none_declared_at: null },
      { address: null, verified_at: null, closed_at: null, pending_address: null, code_expires_at: null, none_declared_at: new Date('2026-12-31T10:00:00Z') },
      { address: null, verified_at: null, closed_at: null, pending_address: 'me@example.net', code_expires_at: new Date('2027-01-01T10:20:00Z'), none_declared_at: null },
    ];
    for (const row of answered) {
      h.row = row;
      expect(await addressAskAnswer(ME, NOW), JSON.stringify(row)).toBe('answered');
    }
    const asked: any[] = [
      { address: null, verified_at: null, closed_at: null, pending_address: 'me@example.net', code_expires_at: new Date('2027-01-01T09:20:00Z'), none_declared_at: null },
      { address: 'me@example.net', verified_at: '2026-12-30T10:00:00Z', closed_at: '2026-12-31T10:00:00Z', pending_address: null, code_expires_at: null, none_declared_at: null },
      { address: null, verified_at: null, closed_at: null, pending_address: null, code_expires_at: null, none_declared_at: null },
    ];
    for (const row of asked) {
      h.row = row;
      expect(await addressAskAnswer(ME, NOW), JSON.stringify(row)).toBe('ask');
    }
  });
});

describe('where a sign-in goes', () => {
  it('first to the asking page, carrying its destination, when the person is asked', async () => {
    expect(await signInDestination(ME, '/admin')).toBe(askPageFor('/admin'));
    expect(await signInDestination(ME, '/portal/employee?tab=leave')).toBe(askPageFor('/portal/employee?tab=leave'));
  });

  it('straight on for everyone not asked', async () => {
    h.row = { address: 'me@example.net', verified_at: '2026-12-30T10:00:00Z', closed_at: null, pending_address: null, code_expires_at: null, none_declared_at: null };
    expect(await signInDestination(ME, '/admin')).toBe('/admin');
    h.switches.mailPersonalAddressAsk = false;
    expect(await signInDestination(ME, '/portal')).toBe('/portal');
  });

  it('straight on, logged with the database\'s own reason, when the check fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.rowError = pgError('08006', 'connection terminated');
    expect(await signInDestination(ME, '/portal')).toBe('/portal');
    expect(logged).toHaveBeenCalledWith('[mail-address-ask] not asked at this sign-in:', '08006', 'connection terminated');
  });

  it('straight on, reading nothing, with no account id', async () => {
    expect(await signInDestination('', '/portal')).toBe('/portal');
    expect(h.switchKeys).toEqual([]);
  });

  it('straight on after the budget, and a slow check never opens the circuit', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    h.hang = true;
    const before = dbCircuitState().timeouts;
    for (let i = 0; i < 4; i++) {
      const landing = signInDestination(ME, '/admin');
      await vi.advanceTimersByTimeAsync(ASK_BUDGET_MS - 1);
      let settled = false;
      void landing.then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await landing).toBe('/admin');
    }
    // Four slow checks in a row, each counted as a timeout, and the circuit still closed: they are cosmetic.
    // Three that were not would open it (the next test).
    expect(dbCircuitState().timeouts).toBe(before + 4);
    expect(dbCircuitOpen()).toBe(false);
  });

  it('straight on, starting nothing, while the circuit is open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    // Open the circuit the way the database does: bounded waits that are not cosmetic, timing out.
    for (let i = 0; i < 5 && !dbCircuitOpen(); i++) {
      const w = withDbTimeout(new Promise(() => {}), 'test.openCircuit', 10).catch(() => {});
      await vi.advanceTimersByTimeAsync(10);
      await w;
    }
    expect(dbCircuitOpen()).toBe(true);
    expect(await signInDestination(ME, '/admin')).toBe('/admin');
    expect(h.switchKeys).toEqual([]);
    expect(h.selects).toEqual([]);
    expect(h.sent).toEqual([]);
    // Closed again once its cooldown has passed, so the tests after this one start with it closed.
    await vi.advanceTimersByTimeAsync(dbCircuitState().msRemaining + 1);
    expect(dbCircuitOpen()).toBe(false);
  });
});

// ---- Once a day, on the landing pages ------------------------------------------------------------

function jar(initial: Record<string, string> = {}, opts: { setThrows?: boolean; getThrows?: boolean } = {}) {
  const values: Record<string, string> = { ...initial };
  const sets: { name: string; value: string; options: any }[] = [];
  return {
    values, sets,
    get: (name: string) => { if (opts.getThrows) throw new Error('unreadable'); return name in values ? { value: values[name] } : undefined; },
    set: (name: string, value: string, options: any) => { if (opts.setThrows) throw new Error('headers sent'); sets.push({ name, value, options }); values[name] = value; },
  };
}
const visit = (path: string, cookies: ReturnType<typeof jar>, method = 'GET', user: any = { id: ME }) => ({
  request: new Request('https://www.edurankai.in' + path, { method }), url: new URL('https://www.edurankai.in' + path), locals: { user }, cookies,
});
const DAY = new Date('2027-01-01T10:00:00Z');

describe('once a day, for whoever stayed signed in', () => {
  it('asks a person who has not answered, once: the mark is set, and the same day asks nothing more', async () => {
    const c = jar();
    expect(await askOnceToday(visit('/portal/employee?tab=leave', c), DAY)).toBe(askPageFor('/portal/employee?tab=leave'));
    expect(c.sets).toEqual([{ name: ASK_DAY_COOKIE, value: askDayMark(ME, DAY), options: { path: '/', httpOnly: true, sameSite: 'lax', secure: import.meta.env.PROD, maxAge: 86400 } }]);
    const reads = h.switchKeys.length;
    expect(await askOnceToday(visit('/portal/employee', c), DAY)).toBeNull();
    expect(h.switchKeys.length).toBe(reads);
    // The next India day, asked again.
    expect(await askOnceToday(visit('/admin', c), new Date('2027-01-01T19:00:00Z'))).toBe(askPageFor('/admin'));
  });

  it('a mark for another person, or an older day, is not today\'s', async () => {
    expect(await askOnceToday(visit('/admin', jar({ [ASK_DAY_COOKIE]: askDayMark('someone-else', DAY) })), DAY)).toBe(askPageFor('/admin'));
    expect(await askOnceToday(visit('/admin', jar({ [ASK_DAY_COOKIE]: askDayMark(ME, new Date('2026-12-31T10:00:00Z')) })), DAY)).toBe(askPageFor('/admin'));
  });

  it('someone who has answered carries on, marked, so the check runs once that day', async () => {
    h.row = { address: null, verified_at: null, closed_at: null, pending_address: null, code_expires_at: null, none_declared_at: new Date('2026-12-31T10:00:00Z') };
    const c = jar();
    expect(await askOnceToday(visit('/portal/hr', c), DAY)).toBeNull();
    expect(c.values[ASK_DAY_COOKIE]).toBe(askDayMark(ME, DAY));
  });

  it('a check that fails carries on, and is marked too, so it is not paid for on every page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.rowError = pgError('08006', 'connection terminated');
    const c = jar();
    expect(await askOnceToday(visit('/portal/employee', c), DAY)).toBeNull();
    expect(c.values[ASK_DAY_COOKIE]).toBe(askDayMark(ME, DAY));
  });

  it('never turns away a form, never asks a visitor who is not signed in, and reads nothing for either', async () => {
    const c = jar();
    expect(await askOnceToday(visit('/portal/employee', c, 'POST'), DAY)).toBeNull();
    expect(await askOnceToday(visit('/portal/employee', c, 'GET', null), DAY)).toBeNull();
    expect(await askOnceToday(visit('/portal/employee', c, 'HEAD'), DAY)).toBeNull();
    expect(h.switchKeys).toEqual([]);
    expect(c.sets).toEqual([]);
  });

  it('cookies that cannot be read or written cost nothing but the mark', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await askOnceToday(visit('/admin', jar({}, { getThrows: true, setThrows: true })), DAY)).toBe(askPageFor('/admin'));
    expect(warned).toHaveBeenCalledWith('[mail-address-ask] the day mark could not be set:', 'headers sent');
    const c = jar();
    markAskedToday(c, '', DAY);
    expect(c.sets).toEqual([]);
  });
});

// ---- The four sign-ins --------------------------------------------------------------------------

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p: string): string => readFileSync(resolve(repoRoot, p), 'utf8').replace(/\r\n/g, '\n');
const IMPORT = "import { signInDestination } from '@/lib/mail-address-ask';";

describe('the sign-ins that ask', () => {
  it('/portal/login: every arm lands through destinationFor(), which asks with the destination it was given', () => {
    const page = read('src/pages/portal/login.astro');
    expect(page).toContain(IMPORT);
    expect(page).toContain("async function destinationFor(userId: string): Promise<string> {\n"
      + '  // A page this person was sent here from comes first; it is on this site by construction.\n'
      + "  return signInDestination(userId, nextDest || '/portal');\n}");
    // nextDest is declared before the function that reads it: `const` is not hoisted.
    expect(page.indexOf('const nextDest = safeNextPath(')).toBeLessThan(page.indexOf('async function destinationFor('));
    const arms = [...page.matchAll(/await destinationFor\(([\w.]+)\)/g)].map((m) => m[1]);
    expect(arms).toEqual(['result.userId', 'u.id', 'u.id']);
    // Each arm asks only once its session is open and its sign-in cookies are cleared, with nothing returned
    // in between: the check can never stand between a person and the session they signed in for.
    for (const m of page.matchAll(/await destinationFor\(/g)) {
      const opened = page.lastIndexOf('await startSession(', m.index);
      expect(opened).toBeGreaterThan(page.indexOf('async function destinationFor('));
      const between = page.slice(opened, m.index).split('\n');
      expect(between.join('\n')).toContain('clearPendingCookies(Astro.cookies);');
      expect(between.slice(0, -1).filter((l) => /^\s*(return|throw)\b/.test(l))).toEqual([]);
    }
  });

  it('/admin/login: both arms ask after the session is open, and land where the check says', () => {
    const page = read('src/pages/admin/login.astro');
    expect(page).toContain(IMPORT);
    for (const id of ['u.id', 'result.userId']) {
      const call = "const landAt = await signInDestination(" + id + ", '/admin');";
      const at = page.indexOf(call);
      expect(at, id).toBeGreaterThan(0);
      expect(page.indexOf(call, at + 1), id).toBe(-1);
      expect(page.lastIndexOf('await startSession(' + id + ',', at), id).toBeGreaterThan(0);
      expect(page.lastIndexOf('clearPendingCookies(Astro.cookies);', at), id).toBeGreaterThan(page.lastIndexOf('await startSession(' + id + ',', at));
      const after = page.slice(at, page.indexOf('\n', page.indexOf('return Astro.redirect(', at)));
      expect(after, id).toContain("if (landAt !== '/admin') console.info(");
      expect(after.trim().endsWith('return Astro.redirect(landAt);'), id).toBe(true);
    }
    // No sign-in goes straight to the console any more; only a visitor who is already signed in does.
    expect(page.match(/return Astro\.redirect\('\/admin'\);/g)).toHaveLength(1);
    expect(page).toContain("if (Astro.locals.user) {\n  return Astro.redirect('/admin');\n}");
  });

  it('the passkey and authenticator-code routes answer with the check\'s destination, after the session cookie', () => {
    for (const file of ['src/pages/api/2fa/passkey/login-verify.ts', 'src/pages/api/auth/totp-login.ts']) {
      const src = read(file);
      expect(src, file).toContain(IMPORT);
      const answer = "return json({ ok: true, redirect: await signInDestination(u.id, u.role === 'applicant' ? '/portal' : '/admin') });";
      expect(src, file).toContain(answer);
      expect(src.indexOf(answer), file).toBeGreaterThan(src.indexOf('setSessionCookie(cookies, token, session.expiresAt);'));
      expect(src, file).not.toContain("redirect: u.role === 'applicant' ? '/portal' : '/admin'");
    }
  });

  it('the check can never cost a sign-in: bounded, cosmetic, and it does not throw', () => {
    const src = read('src/lib/mail-address-ask.ts');
    expect(src).toContain("withDbTimeout(addressAskAnswer(String(userId)), 'signIn.addressAsk', ASK_BUDGET_MS, { cosmetic: true })");
    const fn = src.slice(src.indexOf('export async function signInDestination('));
    expect(fn.indexOf('if (dbCircuitOpen()) {')).toBeLessThan(fn.indexOf('withDbTimeout('));
    expect(fn).toMatch(/\} catch \(e\) \{[\s\S]*?return dest;\s*\}\s*\}\s*$/);
  });
});

describe('the pages a signed-in person lands on ask once a day', () => {
  const HOOK = "const askFirst = await askOnceToday(Astro);\nif (askFirst) return Astro.redirect(askFirst, 302);\n";
  const IMPORT_DAILY = "import { askOnceToday } from '@/lib/mail-address-ask';";

  it('the workspace, straight after its sign-in check and before it reads or handles anything', () => {
    const page = read('src/pages/portal/employee.astro');
    expect(page).toContain(IMPORT_DAILY);
    expect(page).toContain("if (!user) return Astro.redirect('/portal/login');\n// Asked for a personal address first, once a day");
    const at = page.indexOf(HOOK);
    expect(at).toBeGreaterThan(page.indexOf("if (!user) return Astro.redirect('/portal/login');"));
    expect(page.indexOf(HOOK, at + 1)).toBe(-1);
    expect(at).toBeLessThan(page.indexOf("Astro.request.method === 'POST'"));
    expect(at).toBeLessThan(page.indexOf('await composeWorkspace('));
  });

  it('the console\'s home, after it has sent applicants to the portal', () => {
    const page = read('src/pages/admin/index.astro');
    expect(page).toContain(IMPORT_DAILY);
    expect(page).toContain("if (user.role === 'applicant') return Astro.redirect('/portal');\n// Asked for a personal address first, once a day");
    expect(page.indexOf(HOOK)).toBeGreaterThan(page.indexOf("if (user.role === 'applicant') return Astro.redirect('/portal');"));
  });

  it('the HR desk, only past its own gate', () => {
    const page = read('src/pages/portal/hr/index.astro');
    expect(page).toContain(IMPORT_DAILY);
    expect(page).toContain("if (!gate.ok && gate.redirect) return Astro.redirect(gate.redirect);\n// Asked for a personal address first, once a day");
    expect(page).toContain("const askFirst = gate.ok ? await askOnceToday(Astro) : null;\nif (askFirst) return Astro.redirect(askFirst, 302);\n");
  });

  it('the asking page marks the day, so going on from it is not asked again', () => {
    const page = read('src/pages/portal/employee/mail/copies.astro');
    expect(page).toContain("import { markAskedToday } from '@/lib/mail-address-ask';");
    const mark = 'if (asking) markAskedToday(Astro.cookies, user.id);';
    expect(page).toContain(mark);
    expect(page.indexOf(mark)).toBeGreaterThan(page.indexOf('if (asking && !access.allowed) return Astro.redirect(askNext, 303);'));
  });
});
