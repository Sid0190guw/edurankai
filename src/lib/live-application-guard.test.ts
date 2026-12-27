// Applying again after a closed application, a form left behind, and a second application for one role.
// The two places that turn a finished form into an application, materialiseFromIntent() in fee-waiver.ts
// (every application made through /apply today) and the paid path, applyPaidEffects() in
// payment-effects.ts, look for the application the form belongs to first and return it instead of making
// another. They took the person's oldest application for the role whatever its status, so a person
// applying again after a rejection or a withdrawal was sent back to the closed application and the new one
// was never stored. Now a live application counts, as the database's own index has it
// (applications_one_live_per_user_role, db/reapply-and-dedup.sql), and a closed one counts only when it
// was made after the form was written, as with a form left in the portal: making a new application from
// that would skip the cooling period, which only step 6 checks.
//
// The database is a fake that holds the rows and answers each statement by what the statement itself
// asks: the role, the person, the statuses, the form's time and the order are read from its text and its
// parameters, so a statement that names no status is answered with every status, and a clause it does not
// know fails the test. Its INSERT keeps the database's index, one live row per person and role, the
// application number's uniqueness and the role's foreign key, refusing in the order Postgres does. The
// push, the mail and the invitation book are recorders, so nothing here opens a connection or sends
// anything. Every id is made up, no person is named, and the address is at example.org.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';

type Fail = { code?: string; message: string };

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: unknown[] }[],
  unknown: [] as string[],
  apps: [] as any[],
  intents: [] as any[],
  roles: new Set<string>(),
  users: new Set<string>(),
  payments: [] as any[],
  waived: [] as string[],
  failLookup: null as null | { code?: string; message: string },
  failNumberLookup: null as null | { code?: string; message: string },
  /** An INSERT into applications naming any of these columns fails as bad data, as a bad date does. */
  failInsertNaming: [] as string[],
  /** The number check before the insert fails: every one (true), or the next n of them (a number). */
  failNumberCheck: false as boolean | number,
  /** The next n checks of the role, or of the account, before the insert fail, as a timeout does. */
  failRoleCheck: 0,
  failUserCheck: 0,
  /** Off: the database has no index of one live application per person and role (it is run by hand). */
  liveIndex: true,
  /** Called with each statement before it is answered, so a test can hold one request at a point. */
  hook: null as null | ((text: string) => Promise<void> | void),
  pushes: [] as any[],
  mails: [] as any[],
  spent: [] as string[],
  now: 0,
  seq: 0,
}));

vi.mock('@/lib/db', async () => {
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const boom = (text: string, f: Fail) => Object.assign(new Error('Failed query: ' + text), { cause: f });
  const CLOSED = ['withdrawn', 'rejected'];
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const live = (s: unknown) => !CLOSED.includes(String(s));
  const tick = () => new Date(world.now += 60_000);
  const ms = (v: unknown) => (v == null ? NaN : new Date(v as any).getTime());
  const changed = (a: any) => ms(a.updated_at ?? a.created_at);
  /** The commas of a list that are not inside brackets. */
  const splitTop = (s: string): string[] => {
    const out: string[] = [];
    let depth = 0, cur = '';
    for (const ch of s) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur);
    return out.map((x) => x.trim());
  };
  /** What one entry of a VALUES list stands for. */
  const valueOf = (tok: string, params: unknown[]): unknown => {
    const p = tok.match(/^\$(\d+)(?:::\w+)?$/);
    if (p) return params[Number(p[1]) - 1];
    const q = tok.match(/^'(.*)'$/);
    if (q) return q[1];
    if (/^NOW\(\)$/i.test(tok)) return tick();
    if (/^NULL$/i.test(tok)) return null;
    if (tok === 'true') return true;
    if (tok === 'false') return false;
    return tok;
  };
  const record = (cols: string, vals: string, params: unknown[]) => {
    const names = splitTop(cols);
    const values = splitTop(vals);
    const row: Record<string, unknown> = {};
    names.forEach((n, i) => { row[n] = valueOf(values[i] ?? 'NULL', params); });
    return row;
  };
  const param = (text: string, params: unknown[], re: RegExp) => {
    const m = text.match(re);
    return m ? params[Number(m[1]) - 1] : undefined;
  };
  /** A SELECT over applications that names a person, answered by its own clauses. */
  const selectApplications = (text: string, params: unknown[]): any[] | null => {
    const [where, order = ''] = text.split(' ORDER BY ');
    const role = param(where, params, /\brole_id = \$(\d+)/);
    const noRole = /\brole_id IS NULL\b/.test(where);
    const titleIn = where.match(/\brole_title_snapshot IN \(([^)]*)\)/);
    const titles = titleIn ? titleIn[1].split(',').map((t) => params[Number(t.trim().replace(/^\$/, '')) - 1]) : null;
    const numIn = where.match(/\bapplication_number IN \(([^)]*)\)/);
    const numbers = numIn ? numIn[1].split(',').map((t) => params[Number(t.trim().replace(/^\$/, '')) - 1]) : null;
    const uid = param(where, params, /applicant_user_id = \$(\d+)/);
    const email = param(where, params, /LOWER\(email\) = \$(\d+)/);
    if (uid === undefined && email === undefined) return null;
    const st = where.match(/\bstatus(?:::text)? (NOT )?IN \(([^)]*)\)/);
    const list = st ? st[2].split(',').map((s) => s.trim().replace(/^'|'$/g, '')) : null;
    const statusOk = (a: any) => list == null || (st![1] ? !list.includes(a.status) : list.includes(a.status));
    // The one other branch any statement here may add beside the status: made after the form was written.
    const after = where.match(/ OR \(\$(\d+)::timestamptz IS NOT NULL AND created_at > \$(\d+)::timestamptz\) \)/);
    if (after && !st) return null;
    const formKnown = after ? params[Number(after[1]) - 1] != null : false;
    const formAt = after ? params[Number(after[2]) - 1] : undefined;
    const madeAfterForm = (a: any) => formKnown && formAt != null && ms(a.created_at) > ms(formAt);
    let out = world.apps.filter((a) =>
      (role === undefined || a.role_id === role)
      && (!noRole || a.role_id == null)
      && (titles == null || titles.includes(a.role_title_snapshot))
      && (numbers == null || numbers.includes(a.application_number))
      && ((uid != null && a.applicant_user_id === uid)
        || (typeof email === 'string' && email !== '' && String(a.email || '').toLowerCase() === email))
      && (statusOk(a) || madeAfterForm(a)));
    if (order) {
      const keys = splitTop(order.replace(/ LIMIT 1$/, ''));
      const cmp: ((x: any, y: any) => number)[] = [];
      for (const k of keys) {
        if (k === "CASE WHEN status IN ('withdrawn', 'rejected') THEN 1 ELSE 0 END") cmp.push((x, y) => Number(!live(x.status)) - Number(!live(y.status)));
        else if (k === 'created_at ASC') cmp.push((x, y) => ms(x.created_at) - ms(y.created_at));
        else if (k === 'created_at DESC') cmp.push((x, y) => ms(y.created_at) - ms(x.created_at));
        else if (k === 'COALESCE(updated_at, created_at) DESC NULLS LAST') cmp.push((x, y) => changed(y) - changed(x));
        else return null;
      }
      out = [...out].sort((x, y) => { for (const c of cmp) { const d = c(x, y); if (d) return d; } return 0; });
    }
    if (/ LIMIT 1$/.test(text)) out = out.slice(0, 1);
    return out;
  };
  return {
    db: {
      execute: async (q: any) => {
        const r = dialect.sqlToQuery(q);
        const text = r.sql.replace(/\s+/g, ' ').trim();
        const params = r.params;
        world.sent.push({ text, params });
        if (world.hook) await world.hook(text);
        if (/^ALTER TABLE /.test(text)) return [];
        if (/^SELECT purpose, reference_type, reference_id, user_id FROM payments WHERE order_id = \$1 LIMIT 1$/.test(text)) {
          return world.payments.filter((p) => p.order_id === params[0]).slice(0, 1).map((p) => ({ ...p }));
        }
        if (/^SELECT reference_type, reference_id FROM payments WHERE order_id = \$1 LIMIT 1$/.test(text)) {
          return world.payments.filter((p) => p.order_id === params[0]).slice(0, 1).map((p) => ({ reference_type: p.reference_type, reference_id: p.reference_id }));
        }
        if (/^SELECT razorpay_payment_id FROM payments WHERE order_id = \$1 LIMIT 1$/.test(text)) {
          return world.payments.filter((p) => p.order_id === params[0]).slice(0, 1).map((p) => ({ razorpay_payment_id: p.razorpay_payment_id ?? null }));
        }
        if (/^SELECT fee_payment_id FROM applications WHERE id = \$1 LIMIT 1$/.test(text)) {
          return world.apps.filter((a) => a.id === params[0]).slice(0, 1).map((a) => ({ fee_payment_id: a.fee_payment_id ?? null }));
        }
        if (/^SELECT \* FROM application_intents WHERE id = \$1 LIMIT 1$/.test(text)) {
          return world.intents.filter((i) => i.id === params[0]).slice(0, 1).map((i) => ({ ...i }));
        }
        if (/^SELECT 1 FROM roles WHERE id = \$1 LIMIT 1$/.test(text)) {
          if (world.failRoleCheck > 0) { world.failRoleCheck--; throw boom(text, { code: '57014', message: 'canceling statement due to statement timeout' }); }
          if (!UUID.test(String(params[0]))) throw boom(text, { code: '22P02', message: 'invalid input syntax for type uuid' });
          return world.roles.has(String(params[0])) ? [{ one: 1 }] : [];
        }
        if (/^SELECT 1 FROM users WHERE id = \$1 LIMIT 1$/.test(text)) {
          if (world.failUserCheck > 0) { world.failUserCheck--; throw boom(text, { code: '57014', message: 'canceling statement due to statement timeout' }); }
          return world.users.has(String(params[0])) ? [{ one: 1 }] : [];
        }
        if (/^SELECT 1 FROM applications WHERE application_number = \$1 LIMIT 1$/.test(text)) {
          if (world.failNumberCheck === true || (typeof world.failNumberCheck === 'number' && world.failNumberCheck > 0)) {
            if (typeof world.failNumberCheck === 'number') world.failNumberCheck--;
            throw boom(text, { code: '57014', message: 'canceling statement due to statement timeout' });
          }
          return world.apps.some((a) => a.application_number === params[0]) ? [{ one: 1 }] : [];
        }
        if (/^SELECT application_number AS n FROM applications WHERE application_number LIKE \$1/.test(text)) {
          const prefix = String(params[0]).replace(/%$/, '');
          const n = world.apps.map((a) => String(a.application_number || '')).filter((x) => x.startsWith(prefix)).sort().reverse()[0];
          return n ? [{ n }] : [];
        }
        if (/^SELECT .* FROM applications WHERE /.test(text)) {
          if (/^SELECT id FROM applications WHERE role_id = /.test(text) && world.failLookup) throw boom(text, world.failLookup);
          if (/^SELECT id FROM applications WHERE application_number IN /.test(text) && world.failNumberLookup) throw boom(text, world.failNumberLookup);
          const out = selectApplications(text, params);
          if (out) return out;
        }
        const ins = text.match(/^INSERT INTO applications \((.*?)\) VALUES \((.*)\) RETURNING id$/);
        if (ins) {
          const row: any = record(ins[1], ins[2], params);
          if (splitTop(ins[1]).some((c) => world.failInsertNaming.includes(c))) {
            throw boom(text, { code: '22007', message: 'invalid input syntax for type date: "not a date"' });
          }
          if (row.role_id != null && !UUID.test(String(row.role_id))) throw boom(text, { code: '22P02', message: 'invalid input syntax for type uuid' });
          // In Postgres' order: a value of the wrong type is refused before the row is written; the unique
          // indexes refuse while it is written, in the order they were made, the number's (added in May 2026)
          // before the one-live index (made later by hand); the role's foreign key is checked only at the end
          // of the statement. So a row both unique-refused and naming a role that is gone is refused as a
          // duplicate. Which unique index refused is never read: the code reads only the code 23505.
          if (row.application_number != null && world.apps.some((a) => a.application_number === row.application_number)) {
            throw boom(text, { code: '23505', message: 'duplicate key value violates unique constraint "applications_application_number_unique"' });
          }
          if (world.liveIndex && row.applicant_user_id != null && row.role_id != null && live(row.status)
            && world.apps.some((a) => a.applicant_user_id === row.applicant_user_id && a.role_id === row.role_id && live(a.status))) {
            throw boom(text, { code: '23505', message: 'duplicate key value violates unique constraint "applications_one_live_per_user_role"' });
          }
          if (row.role_id != null && !world.roles.has(String(row.role_id))) {
            throw boom(text, { code: '23503', message: 'insert or update on table "applications" violates foreign key constraint "applications_role_id_roles_id_fk"' });
          }
          row.id = 'ffffffff-0000-4000-8000-' + String(++world.seq).padStart(12, '0');
          row.created_at = tick();
          row.updated_at = row.created_at;
          if (row.role_id === undefined) row.role_id = null;
          world.apps.push(row);
          return [{ id: row.id }];
        }
        const pay = text.match(/^INSERT INTO payments \((.*?)\) VALUES \((.*)\)$/);
        if (pay) { world.payments.push(record(pay[1], pay[2], params)); return []; }
        if (/^UPDATE applications SET fee_waiver_granted = true, /.test(text)) {
          world.waived.push(String(param(text, params, /WHERE id = \$(\d+)$/)));
          return [];
        }
        if (/^SELECT materialise_error FROM application_intents WHERE id = \$1 LIMIT 1$/.test(text)) {
          return world.intents.filter((i) => i.id === params[0]).slice(0, 1).map((i) => ({ materialise_error: i.materialise_error ?? null }));
        }
        if (/^UPDATE application_intents SET materialise_error = \$1, paid_order_id = \$2 WHERE id = \$3$/.test(text)) {
          for (const i of world.intents) if (i.id === params[2]) { i.materialise_error = params[0]; i.paid_order_id = params[1]; }
          return [];
        }
        if (/^DELETE FROM application_intents WHERE id = \$1$/.test(text)) {
          world.intents = world.intents.filter((i) => i.id !== params[0]);
          return [];
        }
        if (/^UPDATE payments SET reference_id = \$1, reference_type = 'application' WHERE order_id = \$2$/.test(text)) {
          for (const p of world.payments) if (p.order_id === params[1]) { p.reference_id = params[0]; p.reference_type = 'application'; }
          return [];
        }
        if (/^UPDATE payments SET duplicate_of_application = \$1 WHERE order_id = \$2$/.test(text)) {
          for (const p of world.payments) if (p.order_id === params[1]) p.duplicate_of_application = params[0];
          return [];
        }
        world.unknown.push(text);
        return [];
      },
    },
  };
});
vi.mock('@/lib/schema-bootstrap', () => ({ operatorRun: () => false }));
vi.mock('@/lib/razorpay', () => ({ fetchOrderPayments: async () => [] }));
vi.mock('@/lib/push', () => ({
  sendPushToAdmins: async (p: any) => { world.pushes.push(p); },
  pushNotify: { newApplication: async (_name: string, _role: string, id: string) => { world.pushes.push({ type: 'new_application', id }); } },
}));
vi.mock('@/lib/mail-transport', () => ({ sendExternal: async (m: any) => { world.mails.push(m); return { ok: true, provider: 'none' }; } }));
vi.mock('@/lib/hiring/invitations', () => ({ markAppliedForEmail: async (_email: string, id: string) => { world.spent.push(String(id)); } }));
vi.mock('@/lib/logger', () => ({ trackError: async () => {} }));

import { checkReapply, existingApplicationFor, updatedAtForStatus } from './reapply-eligibility';
import { materialiseFromIntent } from './fee-waiver';
import { applyPaidEffects } from './payment-effects';
import { applicationMadeFromForm, formRoleId, isUniqueRefusal, keepFormNumber, numberForForm, titlesForForm } from './one-form';
import { applicationStatusEnum } from './db/schema';
import { decidePriorApplication } from './forms/application-policy';

const ROLE = '11111111-1111-4111-8111-111111111111';
const OTHER_ROLE = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const OTHER_USER = '55555555-5555-4555-8555-555555555555';
const INTENT = '44444444-4444-4444-8444-444444444444';
const EMAIL = 'candidate@example.org';
const OLD = 'aaaaaaaa-0000-4000-8000-000000000001';
const LIVE = 'aaaaaaaa-0000-4000-8000-000000000002';
const NEWER = 'aaaaaaaa-0000-4000-8000-000000000003';
const ORDER = 'order_test_0001';
const DAY = 86_400_000;
const ENDED = ['withdrawn', 'rejected'];
/** Every status an application can hold: the enum, and the value the old fee flow adds at run time. */
const STATUSES = [...applicationStatusEnum.enumValues, 'pending_payment'];
const LIVE_STATUSES = STATUSES.filter((s) => !ENDED.includes(s));
const LOOKUP_SQL = "SELECT id FROM applications WHERE role_id = $1 AND ( ($2::uuid IS NOT NULL AND applicant_user_id = $3) OR ($4 <> '' AND LOWER(email) = $5) ) AND ( status NOT IN ('withdrawn', 'rejected') OR ($6::timestamptz IS NOT NULL AND created_at > $7::timestamptz) ) ORDER BY CASE WHEN status IN ('withdrawn', 'rejected') THEN 1 ELSE 0 END, created_at ASC LIMIT 1";
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

let num = 0;
/** An application already stored, made 400 days ago and last changed 300 days ago unless the test says. */
function stored(id: string, over: Record<string, unknown> = {}) {
  world.apps.push({
    id, role_id: ROLE, applicant_user_id: USER, email: EMAIL, status: 'submitted', role_title_snapshot: 'Analyst',
    application_number: 'ERA2025' + String(++num).padStart(5, '0'), created_at: daysAgo(400), updated_at: daysAgo(300), ...over,
  });
}
/** The finished form waiting to become an application; written now unless the test says. */
function intentFor(over: Record<string, unknown> = {}, data: Record<string, unknown> = {}) {
  world.intents.push({
    id: INTENT, user_id: USER, email: EMAIL, created_at: new Date(),
    data: { roleId: ROLE, email: EMAIL, firstName: 'Test', lastName: 'Candidate', roleTitleSnapshot: 'Analyst', applicationNumber: 'ERA202600042', ...data },
    ...over,
  });
}
const made = () => world.apps.filter((a) => String(a.id).startsWith('ffffffff'));
const lookups = () => world.sent.filter((s) => /^SELECT id FROM applications WHERE role_id = /.test(s.text));

beforeEach(() => {
  world.sent = []; world.unknown = []; world.apps = []; world.intents = []; world.payments = [];
  world.waived = []; world.pushes = []; world.mails = []; world.spent = []; world.failLookup = null;
  world.failNumberLookup = null; world.liveIndex = true; world.hook = null;
  world.failInsertNaming = []; world.failNumberCheck = false; world.failRoleCheck = 0; world.failUserCheck = 0;
  world.roles = new Set([ROLE, OTHER_ROLE]); world.users = new Set([USER, OTHER_USER]);
  world.now = Date.now() + 2 * DAY; world.seq = 0;
  num = 0;
});
afterEach(() => {
  // Every statement the code sent was one the fake understood, so no answer above was a silent empty one.
  expect(world.unknown).toEqual([]);
});

describe('existingApplicationFor(): the application a finished form belongs to', () => {
  it('asks for a live application as the database index defines one, or a closed one made after the form', async () => {
    stored(LIVE);
    const formAt = new Date('2026-12-27T08:00:00.000Z');
    expect(await existingApplicationFor({ roleId: ROLE, userId: USER, email: ' Candidate@Example.org ', formWrittenAt: formAt })).toBe(LIVE);
    expect(lookups()).toHaveLength(1);
    expect(lookups()[0].text).toBe(LOOKUP_SQL);
    expect(lookups()[0].params).toEqual([ROLE, USER, USER, EMAIL, EMAIL, formAt.toISOString(), formAt.toISOString()]);
  });

  it('keeps the words of the index in db/reapply-and-dedup.sql and of the one the cleanup page creates', () => {
    const predicate = (src: string) => (src.match(/CREATE UNIQUE INDEX IF NOT EXISTS applications_one_live_per_user_role[\s\S]*?(status NOT IN \([^)]*\))/) || [])[1];
    expect(predicate(readFileSync(resolve(process.cwd(), 'db/reapply-and-dedup.sql'), 'utf8'))).toBe("status NOT IN ('withdrawn', 'rejected')");
    expect(predicate(readFileSync(resolve(process.cwd(), 'src/pages/admin/applications/dedup.astro'), 'utf8'))).toBe("status NOT IN ('withdrawn', 'rejected')");
    expect(LOOKUP_SQL).toContain("( status NOT IN ('withdrawn', 'rejected') OR ");
  });

  it('for a form written after the application was made, passes over a closed one and takes every other status', async () => {
    for (const status of STATUSES) {
      world.apps = [];
      stored(OLD, { status });
      expect([status, await existingApplicationFor({ roleId: ROLE, userId: USER, email: EMAIL, formWrittenAt: new Date() })])
        .toEqual([status, ENDED.includes(status) ? null : OLD]);
    }
  });

  it('for a form written before the application was made, takes it whatever its status', async () => {
    for (const status of STATUSES) {
      world.apps = [];
      stored(OLD, { status, created_at: daysAgo(7), updated_at: daysAgo(7) });
      expect([status, await existingApplicationFor({ roleId: ROLE, userId: USER, email: EMAIL, formWrittenAt: daysAgo(30) })])
        .toEqual([status, OLD]);
    }
  });

  it('decides by when the closed one was made, not when it last changed, and treats a form time it cannot read as now', async () => {
    stored(OLD, { status: 'rejected', created_at: daysAgo(60), updated_at: daysAgo(7) });
    const before = daysAgo(90), between = daysAgo(30), after = daysAgo(3);
    const ask = (formWrittenAt: Date | string | null) => existingApplicationFor({ roleId: ROLE, userId: USER, email: EMAIL, formWrittenAt });
    expect(await ask(before)).toBe(OLD);
    expect(await ask(before.toISOString())).toBe(OLD);
    // Written after the closed one was made and before it was last touched (a note, a message, Trash):
    // a person applying again, whatever happened to the closed one since.
    expect(await ask(between)).toBeNull();
    expect(await ask(after)).toBeNull();
    expect(await ask(null)).toBeNull();
    expect(await ask('not a time')).toBeNull();
    expect(lookups().map((s) => s.params[5])).toEqual([before.toISOString(), before.toISOString(), between.toISOString(), after.toISOString(), null, null]);
    // A row with no time of change is judged the same way.
    world.apps = [];
    stored(OLD, { status: 'withdrawn', created_at: daysAgo(5), updated_at: null });
    expect(await ask(between)).toBe(OLD);
    expect(await ask(after)).toBeNull();
  });

  it('takes a live one before a closed one, whichever is older, and the oldest of two live ones', async () => {
    // The closed one was made after the form, so it would take the form were there no live one.
    stored(OLD, { status: 'rejected', created_at: daysAgo(15), updated_at: daysAgo(2) });
    stored(LIVE, { status: 'interview', created_at: daysAgo(10), updated_at: daysAgo(10) });
    stored(NEWER, { status: 'submitted', created_at: daysAgo(5), updated_at: daysAgo(5) });
    expect(await existingApplicationFor({ roleId: ROLE, userId: USER, email: EMAIL, formWrittenAt: daysAgo(20) })).toBe(LIVE);
  });

  it('matches a person with no account by email, and never another role or another person', async () => {
    stored(OLD, { applicant_user_id: null, email: 'Candidate@Example.org' });
    expect(await existingApplicationFor({ roleId: ROLE, userId: null, email: EMAIL, formWrittenAt: new Date() })).toBe(OLD);
    expect(await existingApplicationFor({ roleId: ROLE, userId: null, email: '  CANDIDATE@example.ORG ', formWrittenAt: new Date() })).toBe(OLD);
    world.apps = [];
    stored(OLD, { role_id: OTHER_ROLE, updated_at: daysAgo(1) });
    stored(LIVE, { applicant_user_id: OTHER_USER, email: 'someone.else@example.org', updated_at: daysAgo(1) });
    expect(await existingApplicationFor({ roleId: ROLE, userId: USER, email: EMAIL, formWrittenAt: daysAgo(30) })).toBeNull();
  });

  it('asks nothing without a role or without a person', async () => {
    stored(LIVE);
    expect(await existingApplicationFor({ roleId: null, userId: USER, email: EMAIL })).toBeNull();
    expect(await existingApplicationFor({ roleId: ROLE, userId: null, email: '  ' })).toBeNull();
    expect(world.sent).toEqual([]);
  });

  it('answers none when the lookup fails, and logs the database reason', async () => {
    stored(LIVE);
    world.failLookup = { code: '57014', message: 'canceling statement due to statement timeout' };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await existingApplicationFor({ roleId: ROLE, userId: USER, email: EMAIL, formWrittenAt: new Date() })).toBeNull();
      expect(spy).toHaveBeenCalledWith('[reapply] existing application lookup failed:', 'canceling statement due to statement timeout');
    } finally { spy.mockRestore(); }
  });

  it('agrees, status by status, with the rule step 6 and the linked forms apply to a form written now', async () => {
    const far = Date.UTC(2030, 0, 1);
    for (const status of STATUSES) {
      world.apps = [];
      stored(OLD, { status });
      const guard = (await existingApplicationFor({ roleId: ROLE, userId: USER, email: EMAIL, formWrittenAt: new Date() })) === OLD;
      const forms = decidePriorApplication({ id: OLD, status, created_at: new Date(0) }, far).kind === 'duplicate';
      const step6 = (await checkReapply({ userId: USER, email: EMAIL, roleId: ROLE, roleTitle: '' })).kind === 'active_duplicate';
      expect([status, guard, forms, step6]).toEqual([status, !ENDED.includes(status), !ENDED.includes(status), !ENDED.includes(status)]);
    }
  });
});

describe('checkReapply(): step 6 reads every application for the role, not only the newest', () => {
  const asLinkedForms = () => decidePriorApplication(world.apps.map((a) => ({ id: a.id, status: a.status, created_at: a.created_at, updated_at: a.updated_at })));

  it('counts the cooling period from the closed one that changed last, as the linked forms do', async () => {
    stored(OLD, { status: 'rejected', created_at: daysAgo(400), updated_at: daysAgo(7) });
    stored(NEWER, { status: 'rejected', created_at: daysAgo(300), updated_at: daysAgo(250) });
    const r = await checkReapply({ userId: USER, email: EMAIL, roleId: ROLE, roleTitle: '' });
    expect([r.allowed, r.kind, r.existingId]).toEqual([false, 'cooling', OLD]);
    expect(asLinkedForms().kind).toBe('cooling');
  });

  it('sees an older application still live beside a newer closed one', async () => {
    stored(OLD, { status: 'hired', created_at: daysAgo(400), updated_at: daysAgo(390) });
    stored(NEWER, { status: 'withdrawn', created_at: daysAgo(300), updated_at: daysAgo(250) });
    const r = await checkReapply({ userId: USER, email: EMAIL, roleId: ROLE, roleTitle: '' });
    expect([r.allowed, r.kind, r.existingId]).toEqual([false, 'active_duplicate', OLD]);
    expect(asLinkedForms()).toEqual({ kind: 'duplicate', applicationId: OLD });
  });

  it('allows a person whose every application for the role closed more than the cooling period ago', async () => {
    stored(OLD, { status: 'rejected', created_at: daysAgo(400), updated_at: daysAgo(200) });
    stored(NEWER, { status: 'withdrawn', created_at: daysAgo(300), updated_at: daysAgo(190) });
    expect(await checkReapply({ userId: USER, email: EMAIL, roleId: ROLE, roleTitle: '' })).toEqual({ allowed: true });
    expect(asLinkedForms()).toEqual({ kind: 'allow' });
  });
});

describe('materialiseFromIntent(): an application made from the form (every /apply application today)', () => {
  const waiver = { paid: false, waiverGranted: true, waiverReason: 'Internship / apprenticeship - no application fee (fee-exempt).' };

  for (const closed of ENDED) {
    it('makes a new application for a person applying again after a ' + closed + ' one', async () => {
      stored(OLD, { status: closed });
      intentFor();
      const id = await materialiseFromIntent(INTENT, waiver);
      expect(made()).toHaveLength(1);
      expect(id).toBe(made()[0].id);
      expect(made()[0]).toMatchObject({ role_id: ROLE, applicant_user_id: USER, status: 'submitted', fee_waiver_granted: true });
      // The closed one is left as it was: not marked waived, still closed, still there.
      expect(world.waived).toEqual([]);
      expect(world.apps.find((a) => a.id === OLD)).toMatchObject({ status: closed });
      // The form is spent, the invitation book and the zero-value receipt name the new application.
      expect(world.intents).toEqual([]);
      expect(world.spent).toEqual([id]);
      expect(world.payments).toEqual([expect.objectContaining({ purpose: 'application_fee_waived', reference_type: 'application', reference_id: id })]);
    });

    it('makes a new application when the ' + closed + ' one was touched after the form was written', async () => {
      // Made 200 days ago and closed long before the form; a note or a move to Trash yesterday moved its
      // time of change past the form's. The form is still a person applying again.
      stored(OLD, { status: closed, created_at: daysAgo(200), updated_at: daysAgo(1) });
      intentFor({ created_at: daysAgo(3) });
      const id = await materialiseFromIntent(INTENT, waiver);
      expect(made()).toHaveLength(1);
      expect(id).toBe(made()[0].id);
      expect(world.waived).toEqual([]);
      expect(world.apps.find((a) => a.id === OLD)).toMatchObject({ status: closed });
    });

    it('takes a form left from before a ' + closed + ' application into that application, and makes none', async () => {
      stored(OLD, { status: closed, created_at: daysAgo(60), updated_at: daysAgo(7) });
      intentFor({ created_at: daysAgo(90) });
      expect(await materialiseFromIntent(INTENT, waiver)).toBe(OLD);
      expect(made()).toEqual([]);
      expect(world.waived).toEqual([OLD]);
      expect(world.intents).toEqual([]);
      expect(world.apps.find((a) => a.id === OLD)).toMatchObject({ status: closed });
    });
  }

  it('does the same when the account is gone and the person is matched by email', async () => {
    stored(OLD, { status: 'rejected', applicant_user_id: null });
    intentFor({ user_id: OTHER_USER });
    world.users = new Set([USER]);
    const id = await materialiseFromIntent(INTENT, waiver);
    expect(made()).toHaveLength(1);
    expect(id).toBe(made()[0].id);
    expect(made()[0].applicant_user_id).toBeNull();
  });

  for (const status of LIVE_STATUSES) {
    it('returns the person\'s ' + status + ' application for the role and makes none', async () => {
      stored(LIVE, { status });
      intentFor();
      expect(await materialiseFromIntent(INTENT, waiver)).toBe(LIVE);
      expect(made()).toEqual([]);
      expect(world.waived).toEqual([LIVE]);
      expect(world.intents).toEqual([]);
    });
  }

  it('returns the live one, not the older closed one, when the person has both', async () => {
    stored(OLD, { status: 'rejected' });
    stored(LIVE, { status: 'reviewing', created_at: daysAgo(10), updated_at: daysAgo(10) });
    intentFor();
    expect(await materialiseFromIntent(INTENT, waiver)).toBe(LIVE);
    expect(made()).toEqual([]);
    expect(world.waived).toEqual([LIVE]);
  });

  it('finds the live one by email when the account is gone, and by account when the address differs', async () => {
    stored(LIVE, { status: 'hired', applicant_user_id: null });
    intentFor({ user_id: OTHER_USER });
    world.users = new Set([USER]);
    expect(await materialiseFromIntent(INTENT, waiver)).toBe(LIVE);
    world.apps = []; world.intents = []; world.waived = []; world.users = new Set([USER]);
    stored(LIVE, { status: 'hired', email: 'earlier.address@example.org' });
    intentFor();
    expect(await materialiseFromIntent(INTENT, waiver)).toBe(LIVE);
    expect(made()).toEqual([]);
  });

  it('still keeps the form and makes nothing while an application for another role is being decided', async () => {
    stored(OLD, { status: 'reviewing', role_id: OTHER_ROLE });
    intentFor();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await materialiseFromIntent(INTENT, waiver)).toBeNull();
    } finally { spy.mockRestore(); }
    expect(made()).toEqual([]);
    expect(world.intents).toHaveLength(1);
    expect(lookups()).toEqual([]);
  });

  for (const [failing, insert] of [[['dob'], 'reduced'], [['department_snapshot'], 'bare']] as const) {
    it('a paid form stored by the ' + insert + ' insert is stored as paid', async () => {
      // An approved payment outside the gateway, or a fee waived by an admin, makes the application with paid true.
      world.failInsertNaming = [...failing];
      intentFor();
      const id = await materialiseFromIntent(INTENT, { paid: true, waiverGranted: false });
      expect(made()).toEqual([expect.objectContaining({ id, fee_paid: true })]);
      world.apps = []; world.intents = [];
      intentFor();
      const unpaid = await materialiseFromIntent(INTENT, waiver);
      expect(made()).toEqual([expect.objectContaining({ id: unpaid, fee_paid: false, fee_waiver_granted: true })]);
    });
  }

  it('refuses, and keeps the form, when the person\'s application for another role holds the form\'s number', async () => {
    // Two forms written before either became an application carry the same number from step 6; the one for
    // the other role became an application first.
    stored(OLD, { role_id: OTHER_ROLE, application_number: 'ERA202600042', created_at: new Date(), updated_at: new Date() });
    intentFor();
    const spy = quiet();
    try {
      expect(await materialiseFromIntent(INTENT, waiver)).toBeNull();
    } finally { spy.mockRestore(); }
    expect(made()).toEqual([]);
    expect(world.intents).toHaveLength(1);
    expect(world.waived).toEqual([]);
  });
});

describe('applyPaidEffects(): an application made from the form once its fee is paid', () => {
  const paid = () => world.payments.push({ order_id: ORDER, purpose: 'application_fee_intent', reference_type: 'application_intent', reference_id: INTENT, user_id: USER });

  for (const closed of ENDED) {
    it('makes a new paid application for a person applying again after a ' + closed + ' one', async () => {
      stored(OLD, { status: closed });
      intentFor();
      paid();
      const r: any = await applyPaidEffects(ORDER, 'pay_test_0001');
      expect(made()).toHaveLength(1);
      expect(r).toEqual({ applicationId: made()[0].id });
      expect(made()[0]).toMatchObject({ role_id: ROLE, applicant_user_id: USER, status: 'submitted', fee_paid: true, fee_payment_id: 'pay_test_0001' });
      // The payment belongs to the new application. It is not flagged as a second fee to refund.
      expect(world.payments[0]).toMatchObject({ reference_type: 'application', reference_id: r.applicationId });
      expect(world.payments[0].duplicate_of_application).toBeUndefined();
      expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
      expect(world.apps.find((a) => a.id === OLD)).toMatchObject({ status: closed });
      expect(world.intents).toEqual([]);
      expect(world.mails.map((m) => m.to)).toEqual([EMAIL]);
    });
  }

  for (const closed of ENDED) {
    it('makes a new paid application when the ' + closed + ' one was touched after the form was written', async () => {
      stored(OLD, { status: closed, created_at: daysAgo(200), updated_at: daysAgo(1) });
      intentFor({ created_at: daysAgo(3) });
      paid();
      const r: any = await applyPaidEffects(ORDER, 'pay_test_0006');
      expect(made()).toHaveLength(1);
      expect(r).toEqual({ applicationId: made()[0].id });
      expect(world.payments[0]).toMatchObject({ reference_type: 'application', reference_id: r.applicationId });
      expect(world.payments[0].duplicate_of_application).toBeUndefined();
      expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
    });
  }

  it('attaches a payment for a form left from before a closed application to it, flagged for a person', async () => {
    stored(OLD, { status: 'rejected', created_at: daysAgo(60), updated_at: daysAgo(7) });
    intentFor({ created_at: daysAgo(90) });
    paid();
    expect(await applyPaidEffects(ORDER, 'pay_test_0005')).toEqual({ applicationId: OLD, duplicate: true });
    expect(made()).toEqual([]);
    expect(world.payments[0]).toMatchObject({ reference_type: 'application', reference_id: OLD, duplicate_of_application: OLD });
    expect(world.pushes.map((p) => [p.type, p.title])).toEqual([['duplicate_application_fee', 'Duplicate application fee']]);
    expect(world.intents).toEqual([]);
  });

  it('attaches a second payment to the live application and flags it for a person to refund or credit', async () => {
    stored(OLD, { status: 'rejected' });
    stored(LIVE, { status: 'offer', created_at: daysAgo(10), updated_at: daysAgo(10) });
    intentFor();
    paid();
    expect(await applyPaidEffects(ORDER, 'pay_test_0002')).toEqual({ applicationId: LIVE, duplicate: true });
    expect(made()).toEqual([]);
    expect(world.payments[0]).toMatchObject({ reference_type: 'application', reference_id: LIVE, duplicate_of_application: LIVE });
    expect(world.pushes.map((p) => [p.type, p.url])).toEqual([['duplicate_application_fee', '/admin/applications/' + LIVE]]);
    expect(world.intents).toEqual([]);
    expect(world.mails).toEqual([]);
  });

  it('finds the live one by email when the account is gone, and by account when the address differs', async () => {
    stored(LIVE, { status: 'hired', applicant_user_id: null });
    intentFor({ user_id: OTHER_USER });
    world.users = new Set([USER]);
    paid();
    expect(await applyPaidEffects(ORDER, 'pay_test_0003')).toEqual({ applicationId: LIVE, duplicate: true });
    world.apps = []; world.intents = []; world.payments = []; world.pushes = [];
    stored(LIVE, { status: 'hired', email: 'earlier.address@example.org' });
    intentFor();
    paid();
    expect(await applyPaidEffects(ORDER, 'pay_test_0004')).toEqual({ applicationId: LIVE, duplicate: true });
    expect(made()).toEqual([]);
  });
});

// ONE FORM, ONE APPLICATION (src/lib/one-form.ts). Two requests turn one form into an application at the
// same moment: a second press of step 6, or the payer's browser and the provider's notice confirming one
// payment. The fake holds each request at a chosen statement, so the race is the same on every run.
/** Holds the first statement of each of two requests that matches `at` until both are there: both have passed every check before either writes. */
function bothReach(at: RegExp) {
  const waiting: (() => void)[] = [];
  world.hook = (text) => {
    if (!at.test(text) || waiting.length >= 2) return;
    return new Promise<void>((go) => {
      waiting.push(go);
      if (waiting.length === 2) waiting.forEach((g) => g());
    });
  };
}
/** Holds the first statement matching `at` until released; `held` settles once it is held. */
function holdAt(at: RegExp) {
  let reached!: () => void, open!: () => void;
  const held = new Promise<void>((r) => { reached = r; });
  const gate = new Promise<void>((r) => { open = r; });
  let done = false;
  world.hook = (text) => { if (done || !at.test(text)) return; done = true; reached(); return gate; };
  return { held, release: () => { world.hook = null; open(); } };
}
/**
 * Holds the statement sent right after the first one matching `after`, until released; `held` settles once
 * it is held. Started alone, the request held is the first one, and every statement of a request started
 * while it waits goes through.
 */
function holdNextAfter(after: RegExp) {
  let reached!: () => void, open!: () => void;
  const held = new Promise<void>((r) => { reached = r; });
  const gate = new Promise<void>((r) => { open = r; });
  let seen = false, done = false;
  world.hook = (text) => {
    if (done) return;
    if (!seen) { seen = after.test(text); return; }
    done = true; reached(); return gate;
  };
  return { held, release: () => { world.hook = null; open(); } };
}
/** The last look for an existing application before the insert: by the role, or, with no role, the person's active one. */
const ROLE_LOOKUP = /^SELECT id FROM applications WHERE role_id = /;
const ACTIVE_LOOKUP = /^SELECT id, application_number, role_id, role_title_snapshot, status, created_at FROM applications /;
const FORM_NUMBER = 'ERA202600042';
const STRANGER = 'bbbbbbbb-0000-4000-8000-000000000009';
/** Somebody else's application, holding the number this form carries. */
const strangerHolds = (n: string) => world.apps.push({
  id: STRANGER, role_id: OTHER_ROLE, applicant_user_id: OTHER_USER, email: 'someone.else@example.org', status: 'submitted', role_title_snapshot: 'Designer',
  application_number: n, created_at: daysAgo(1), updated_at: daysAgo(1),
});
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});

describe('one-form helpers', () => {
  it('reads a refusal by a unique constraint from the cause, where every database error carries its code', () => {
    expect(isUniqueRefusal({ cause: { code: '23505' } })).toBe(true);
    expect(isUniqueRefusal({ code: '23505' })).toBe(true);
    expect(isUniqueRefusal({ cause: { code: '23503' } })).toBe(false);
    expect(isUniqueRefusal({ cause: { code: '22007' }, code: '23505' })).toBe(false);
    expect(isUniqueRefusal(new Error('duplicate key'))).toBe(false);
    expect(isUniqueRefusal(null)).toBe(false);
  });

  it('gives a form the same number every time, inside the column, and another form another one', () => {
    const n = numberForForm(INTENT);
    expect(n).toMatch(/^ERA-[0-9A-F]{15}$/);
    expect(n.length).toBeLessThanOrEqual(20);
    expect(numberForForm(INTENT)).toBe(n);
    expect(numberForForm(OLD)).not.toBe(n);
  });

  it('rewrites a reused form with what was sent, keeping the number the form carries, or none', () => {
    const sent = { applicationNumber: 'EDU-2026-00043', firstName: 'Test' };
    const q = new PgDialect().sqlToQuery(keepFormNumber(sent));
    expect(q.sql).toBe("($1::jsonb - 'applicationNumber') || CASE WHEN application_intents.data->'applicationNumber' IS NOT NULL THEN jsonb_build_object('applicationNumber', application_intents.data->'applicationNumber') ELSE '{}'::jsonb END");
    expect(q.params).toEqual([JSON.stringify(sent)]);
  });

  it('finds the person\'s application holding one of the form\'s numbers, live or made after the form, and nobody else\'s', async () => {
    const formAt = daysAgo(3);
    stored(LIVE, { application_number: FORM_NUMBER, role_id: null });
    strangerHolds(numberForForm(INTENT));
    const ask = () => applicationMadeFromForm({ applicationNumbers: [FORM_NUMBER, null, FORM_NUMBER, numberForForm(INTENT)], roleTitle: 'Analyst', userId: USER, email: EMAIL, formWrittenAt: formAt });
    expect(await ask()).toEqual({ id: LIVE, checked: true });
    const byNumber = world.sent.filter((q) => /^SELECT id FROM applications WHERE application_number IN /.test(q.text));
    expect(byNumber.at(-1)!.params.slice(0, 3)).toEqual([FORM_NUMBER, numberForForm(INTENT), 'Analyst']);
    // Closed: the form's only when made after it.
    world.apps.find((a) => a.id === LIVE).status = 'rejected';
    world.apps.find((a) => a.id === LIVE).created_at = daysAgo(10);
    expect(await ask()).toEqual({ id: null, checked: true });
    world.apps.find((a) => a.id === LIVE).created_at = daysAgo(1);
    expect(await ask()).toEqual({ id: LIVE, checked: true });
    // By email, for a person with no account.
    world.apps = [];
    stored(LIVE, { application_number: FORM_NUMBER, applicant_user_id: null, role_id: null });
    expect(await applicationMadeFromForm({ applicationNumbers: [FORM_NUMBER], roleTitle: 'Analyst', userId: null, email: ' Candidate@Example.org ', formWrittenAt: formAt })).toEqual({ id: LIVE, checked: true });
  });

  it('names by its number only an application with no role that carries the form\'s role title', async () => {
    // The person's form for another role, written in the same gap, carries the same number; its role was
    // deleted later, so its application has no role either.
    stored(OLD, { role_id: null, application_number: FORM_NUMBER, role_title_snapshot: 'Designer', created_at: new Date(), updated_at: new Date() });
    const ask = (roleTitle: string | null) => applicationMadeFromForm({ applicationNumbers: [FORM_NUMBER], roleId: null, roleTitle, userId: USER, email: EMAIL, formWrittenAt: daysAgo(1) });
    expect(await ask('Analyst')).toEqual({ id: null, checked: true });
    expect(await ask('Designer')).toEqual({ id: OLD, checked: true });
    // A form with no title: what the full and reduced inserts store (nothing), or the bare one ('Application').
    expect(titlesForForm(null)).toEqual(['', 'Application']);
    expect(titlesForForm('x'.repeat(250))).toEqual(['x'.repeat(200)]);
    world.apps[0].role_title_snapshot = 'Application';
    expect(await ask('')).toEqual({ id: OLD, checked: true });
    expect(await ask('Analyst')).toEqual({ id: null, checked: true });
  });

  it('takes a role id only in the shape the column takes', () => {
    expect(formRoleId(ROLE)).toBe(ROLE);
    for (const v of [null, undefined, '', 'analyst', ROLE + 'x', 42]) expect(formRoleId(v)).toBeNull();
  });

  it('never names by its number an application that has a role: the person\'s form for another role can carry this form\'s number', async () => {
    // Step 6 gives the same number to every form first written before the next EDU-<year>- application
    // is stored, and a form keeps it when step 6 rewrites it.
    stored(OLD, { role_id: OTHER_ROLE, application_number: FORM_NUMBER, created_at: new Date(), updated_at: new Date() });
    for (const roleId of [ROLE, null]) {
      expect(await applicationMadeFromForm({ applicationNumbers: [FORM_NUMBER, numberForForm(INTENT)], roleId, userId: USER, email: EMAIL, formWrittenAt: daysAgo(1) })).toEqual({ id: null, checked: true });
    }
    const byNumber = world.sent.filter((q) => /^SELECT id FROM applications WHERE application_number IN /.test(q.text));
    expect(byNumber).toHaveLength(2);
    expect(byNumber.every((q) => / AND role_id IS NULL AND /.test(q.text))).toBe(true);
  });

  it('looks by the role first, asks nothing without a person, and says when it could not look', async () => {
    stored(LIVE, { application_number: 'ERA202500001' });
    const byNumber = () => world.sent.filter((q) => /^SELECT id FROM applications WHERE application_number IN /.test(q.text));
    expect(await applicationMadeFromForm({ applicationNumbers: [FORM_NUMBER], roleId: ROLE, userId: USER, email: EMAIL, formWrittenAt: new Date() })).toEqual({ id: LIVE, checked: true });
    // Found by the role: the number is not asked.
    expect(byNumber()).toEqual([]);
    expect(await applicationMadeFromForm({ applicationNumbers: [FORM_NUMBER], roleId: null, userId: USER, email: EMAIL, formWrittenAt: new Date() })).toEqual({ id: null, checked: true });
    expect(byNumber()).toHaveLength(1);
    const before = world.sent.length;
    expect(await applicationMadeFromForm({ applicationNumbers: [FORM_NUMBER], roleId: ROLE, userId: null, email: ' ', formWrittenAt: new Date() })).toEqual({ id: null, checked: true });
    expect(world.sent.length).toBe(before);
    const spy = quiet();
    try {
      world.failNumberLookup = { code: '57014', message: 'canceling statement due to statement timeout' };
      // Found by the role, the failed number lookup is never made.
      expect(await applicationMadeFromForm({ applicationNumbers: [FORM_NUMBER], roleId: ROLE, userId: USER, email: EMAIL })).toEqual({ id: LIVE, checked: true });
      // None by the role, or no role: the number lookup failed, so "none" is not known.
      expect(await applicationMadeFromForm({ applicationNumbers: [FORM_NUMBER], roleId: OTHER_ROLE, userId: USER, email: EMAIL })).toEqual({ id: null, checked: false });
      expect(await applicationMadeFromForm({ applicationNumbers: [FORM_NUMBER], roleId: null, userId: USER, email: EMAIL })).toEqual({ id: null, checked: false });
      world.failNumberLookup = null;
      world.failLookup = { code: '57014', message: 'canceling statement due to statement timeout' };
      expect(await applicationMadeFromForm({ applicationNumbers: [FORM_NUMBER], roleId: ROLE, userId: USER, email: EMAIL })).toEqual({ id: null, checked: false });
      expect(spy.mock.calls.map((c) => String(c[0]) + ' ' + String(c[1]))).toEqual([
        '[one-form] lookup by application number failed: canceling statement due to statement timeout',
        '[one-form] lookup by application number failed: canceling statement due to statement timeout',
        '[one-form] lookup by role failed: canceling statement due to statement timeout',
      ]);
    } finally { spy.mockRestore(); }
  });
});

describe('materialiseFromIntent(): two requests for one form at the same moment (a second press of step 6)', () => {
  const waiver = { paid: false, waiverGranted: true, waiverReason: 'Internship / apprenticeship - no application fee (fee-exempt).' };

  for (const liveIndex of [true, false]) {
    it('make one application, and the second returns it' + (liveIndex ? '' : ', where the database has no one-live index'), async () => {
      world.liveIndex = liveIndex;
      intentFor();
      bothReach(/^INSERT INTO applications /);
      const [a, b] = await Promise.all([materialiseFromIntent(INTENT, waiver), materialiseFromIntent(INTENT, waiver)]);
      expect(made()).toHaveLength(1);
      expect(made()[0]).toMatchObject({ role_id: ROLE, applicant_user_id: USER, application_number: FORM_NUMBER, fee_waiver_granted: true });
      expect([a, b]).toEqual([made()[0].id, made()[0].id]);
      // One zero-value receipt and one spent invitation, for the one application.
      expect(world.payments).toEqual([expect.objectContaining({ purpose: 'application_fee_waived', reference_id: a })]);
      expect(world.spent).toEqual([a]);
      expect(world.intents).toEqual([]);
    });
  }

  it('make one application when the form\'s role is gone and none is stored', async () => {
    world.roles = new Set([OTHER_ROLE]);
    intentFor();
    bothReach(/^INSERT INTO applications /);
    const [a, b] = await Promise.all([materialiseFromIntent(INTENT, waiver), materialiseFromIntent(INTENT, waiver)]);
    expect(made()).toHaveLength(1);
    expect(made()[0]).toMatchObject({ role_id: null, application_number: FORM_NUMBER });
    expect([a, b]).toEqual([made()[0].id, made()[0].id]);
  });

  it('a second request that reads the form after the first made its application takes it, also with no role', async () => {
    world.roles = new Set([OTHER_ROLE]);
    intentFor();
    const first = holdAt(/^DELETE FROM application_intents /);
    const a = materialiseFromIntent(INTENT, waiver);
    await first.held;
    // The first request has made the application and not yet spent the form.
    const b = await materialiseFromIntent(INTENT, waiver);
    first.release();
    expect(b).toBe(await a);
    expect(made()).toHaveLength(1);
  });

  for (const roleGone of [false, true]) {
    it('a request whose checks found nothing writes the number it worked out before them, so the other request\'s application refuses it' + (roleGone ? ', with the role gone' : ''), async () => {
      world.liveIndex = false;
      if (roleGone) world.roles = new Set([OTHER_ROLE]);
      intentFor();
      const second = holdNextAfter(roleGone ? ACTIVE_LOOKUP : ROLE_LOOKUP);
      const b = materialiseFromIntent(INTENT, waiver);
      await second.held;
      // Its checks found nothing. The other request makes the application and spends the form.
      const a = await materialiseFromIntent(INTENT, waiver);
      second.release();
      expect(await b).toBe(a);
      expect(made()).toHaveLength(1);
      expect(made()[0]).toMatchObject({ id: a, application_number: FORM_NUMBER, role_id: roleGone ? null : ROLE });
    });
  }

  it('a number taken by somebody else between the check and the insert still gives the application in full, with its role', async () => {
    intentFor({}, { education: 'Graduate', dob: '2000-01-31', institution: 'Test Institute' });
    world.hook = (text) => { if (/^INSERT INTO applications /.test(text) && !world.apps.some((x) => x.id === STRANGER)) strangerHolds(FORM_NUMBER); };
    const id = await materialiseFromIntent(INTENT, waiver);
    expect(made()).toHaveLength(1);
    // Every field: the full insert again, not the reduced one, which stores no education and no dates.
    expect(made()[0]).toMatchObject({ id, role_id: ROLE, application_number: numberForForm(INTENT), education: 'Graduate', dob: '2000-01-31', institution: 'Test Institute' });
    expect(world.payments).toEqual([expect.objectContaining({ purpose: 'application_fee_waived', reference_id: id })]);
    expect(world.spent).toEqual([id]);
    expect(world.intents).toEqual([]);
  });

  it('the person\'s application for another role taking the form\'s number in that moment is not this form\'s', async () => {
    intentFor({}, { education: 'Graduate' });
    world.hook = (text) => {
      if (/^INSERT INTO applications /.test(text) && !world.apps.some((x) => x.id === OLD)) {
        stored(OLD, { role_id: OTHER_ROLE, application_number: FORM_NUMBER, created_at: new Date(), updated_at: new Date() });
      }
    };
    const id = await materialiseFromIntent(INTENT, waiver);
    expect(made()).toHaveLength(1);
    expect(made()[0]).toMatchObject({ id, role_id: ROLE, application_number: numberForForm(INTENT), education: 'Graduate', fee_waiver_granted: true });
    expect(world.waived).toEqual([]);
    expect(world.intents).toEqual([]);
  });

  it('a refusal it cannot look behind makes nothing and keeps the form', async () => {
    intentFor();
    world.hook = (text) => { if (/^INSERT INTO applications /.test(text) && !world.apps.some((x) => x.id === STRANGER)) strangerHolds(FORM_NUMBER); };
    world.failNumberLookup = { code: '57014', message: 'canceling statement due to statement timeout' };
    const spy = quiet();
    try {
      expect(await materialiseFromIntent(INTENT, waiver)).toBeNull();
    } finally { spy.mockRestore(); }
    expect(made()).toEqual([]);
    expect(world.intents).toHaveLength(1);
  });

  it('when only the reduced insert with no role can store the form, two requests still store one', async () => {
    world.failInsertNaming = ['department_snapshot'];
    intentFor();
    bothReach(/^INSERT INTO applications /);
    const [a, b] = await Promise.all([materialiseFromIntent(INTENT, waiver), materialiseFromIntent(INTENT, waiver)]);
    expect(made()).toHaveLength(1);
    expect(made()[0]).toMatchObject({ role_id: null, application_number: FORM_NUMBER });
    expect([a, b]).toEqual([made()[0].id, made()[0].id]);
  });

  it('a refusal by the one-live index is never answered with the copy that has no role', async () => {
    // The full insert fails on bad data; before the reduced one, the person's live application for the
    // role from another form, under another number, appears. The index refuses the reduced insert.
    world.failInsertNaming = ['dob'];
    intentFor();
    world.hook = (text) => {
      if (/^INSERT INTO applications \(\s*application_number, role_id, applicant_user_id, first_name, last_name, email, phone, city, portfolio_url,/.test(text) && !world.apps.some((x) => x.id === LIVE)) {
        stored(LIVE, { application_number: 'ERA202600077', created_at: new Date(), updated_at: new Date() });
      }
    };
    expect(await materialiseFromIntent(INTENT, waiver)).toBe(LIVE);
    expect(made()).toEqual([]);
  });

  for (const failing of [true, 1] as const) {
    it('when ' + (failing === true ? 'the number cannot be checked' : 'one request cannot check the number') + ', both write the form\'s number, so two requests still store one', async () => {
      world.liveIndex = false;
      world.failNumberCheck = failing;
      intentFor();
      bothReach(/^INSERT INTO applications /);
      const [a, b] = await Promise.all([materialiseFromIntent(INTENT, waiver), materialiseFromIntent(INTENT, waiver)]);
      expect(made()).toHaveLength(1);
      expect(made()[0]).toMatchObject({ application_number: FORM_NUMBER, role_id: ROLE });
      expect([a, b]).toEqual([made()[0].id, made()[0].id]);
    });
  }

  it('a form with no number of its own takes the form\'s, so two requests still store one', async () => {
    world.liveIndex = false;
    intentFor({}, { applicationNumber: null });
    bothReach(/^INSERT INTO applications /);
    const [a, b] = await Promise.all([materialiseFromIntent(INTENT, waiver), materialiseFromIntent(INTENT, waiver)]);
    expect(made()).toHaveLength(1);
    expect(made()[0].application_number).toBe(numberForForm(INTENT));
    expect([a, b]).toEqual([made()[0].id, made()[0].id]);
  });

  for (const roleGone of [false, true]) {
    it('somebody else taking the form\'s number between the two requests\' checks still gives one application' + (roleGone ? ', with the role gone' : ', with no one-live index'), async () => {
      // One request finds the number free, the other finds it taken. Both write the form's own number in
      // the end, and the second of them takes the first's application. Where the role is gone, the index
      // never applies, so this holds with it as well.
      world.liveIndex = roleGone;
      if (roleGone) world.roles = new Set([OTHER_ROLE]);
      intentFor();
      bothReach(/^INSERT INTO applications /);
      const race = world.hook!;
      let checks = 0;
      world.hook = (text) => {
        if (/^SELECT 1 FROM applications WHERE application_number = /.test(text) && ++checks === 2) strangerHolds(FORM_NUMBER);
        return race(text);
      };
      const [a, b] = await Promise.all([materialiseFromIntent(INTENT, waiver), materialiseFromIntent(INTENT, waiver)]);
      expect(checks).toBe(2);
      expect(made()).toHaveLength(1);
      expect(made()[0]).toMatchObject({ application_number: numberForForm(INTENT), role_id: roleGone ? null : ROLE });
      expect([a, b]).toEqual([made()[0].id, made()[0].id]);
    });
  }

  for (const liveIndex of [true, false]) {
    it('a request whose check of the role fails keeps the role, so two requests still store one' + (liveIndex ? '' : ', with no one-live index'), async () => {
      world.liveIndex = liveIndex;
      world.failRoleCheck = 1;
      intentFor();
      bothReach(/^INSERT INTO applications /);
      const [a, b] = await Promise.all([materialiseFromIntent(INTENT, waiver), materialiseFromIntent(INTENT, waiver)]);
      expect(made()).toHaveLength(1);
      expect(made()[0]).toMatchObject({ role_id: ROLE, application_number: FORM_NUMBER });
      expect([a, b]).toEqual([made()[0].id, made()[0].id]);
      expect(world.payments).toHaveLength(1);
    });
  }

  it('a failed check of the account keeps the account on the application', async () => {
    world.failUserCheck = 1;
    intentFor();
    const id = await materialiseFromIntent(INTENT, waiver);
    expect(made()).toEqual([expect.objectContaining({ id, applicant_user_id: USER, role_id: ROLE })]);
  });

  it('a form whose role id is not one is stored in full with no role', async () => {
    intentFor({}, { roleId: 'analyst', education: 'Graduate' });
    const id = await materialiseFromIntent(INTENT, waiver);
    expect(made()).toEqual([expect.objectContaining({ id, role_id: null, education: 'Graduate' })]);
    expect(world.sent.some((q) => /^SELECT 1 FROM roles /.test(q.text))).toBe(false);
  });

  for (const held of [false, true]) {
    it('a check of the role that fails, for a role that is in fact gone, still gives one application with no role' + (held ? ', the number held by somebody else' : ''), async () => {
      // Both requests keep the role, and the database refuses it with the foreign key, at the end of each
      // statement, so the full and the reduced insert fail and the bare one, which names no role, stores the
      // form. The second bare insert is refused as a duplicate and takes the first's application.
      world.roles = new Set([OTHER_ROLE]);
      world.failRoleCheck = 2;
      if (held) strangerHolds(FORM_NUMBER);
      intentFor();
      bothReach(/^INSERT INTO applications /);
      const [a, b] = await Promise.all([materialiseFromIntent(INTENT, waiver), materialiseFromIntent(INTENT, waiver)]);
      expect(world.failRoleCheck).toBe(0);
      expect(made()).toHaveLength(1);
      expect(made()[0]).toMatchObject({ role_id: null, role_title_snapshot: 'Analyst', application_number: held ? numberForForm(INTENT) : FORM_NUMBER });
      // Stored by the bare insert, which names no department: the role was kept, and refused at the end.
      expect(made()[0]).not.toHaveProperty('department_snapshot');
      expect([a, b]).toEqual([made()[0].id, made()[0].id]);
      expect(world.payments.filter((x) => x.purpose === 'application_fee_waived')).toHaveLength(1);
      expect(world.intents).toEqual([]);
    });
  }

  it('a number taken by somebody else while a request whose role check failed, for a role that is gone, is inserting: stored under the form\'s own number', async () => {
    // Refused as a duplicate first, as Postgres does, then by the foreign key: the full insert again under
    // the form's own number, then the reduced inserts, the last of which stores it with no role.
    world.roles = new Set([OTHER_ROLE]);
    world.failRoleCheck = 1;
    intentFor();
    world.hook = (text) => { if (/^INSERT INTO applications /.test(text) && !world.apps.some((x) => x.id === STRANGER)) strangerHolds(FORM_NUMBER); };
    const id = await materialiseFromIntent(INTENT, waiver);
    expect(made()).toEqual([expect.objectContaining({ id, role_id: null, application_number: numberForForm(INTENT) })]);
    expect(made()[0]).not.toHaveProperty('department_snapshot');
    expect(world.intents).toEqual([]);
  });

  it('with no role title and only the bare insert able to store the form, two requests still store one', async () => {
    world.failInsertNaming = ['department_snapshot'];
    intentFor({}, { roleTitleSnapshot: '' });
    bothReach(/^INSERT INTO applications /);
    const [a, b] = await Promise.all([materialiseFromIntent(INTENT, waiver), materialiseFromIntent(INTENT, waiver)]);
    expect(made()).toHaveLength(1);
    expect(made()[0]).toMatchObject({ role_id: null, role_title_snapshot: 'Application', application_number: FORM_NUMBER });
    expect([a, b]).toEqual([made()[0].id, made()[0].id]);
  });

  it('the person\'s application with no role from another form under the same number is not this form\'s', async () => {
    // Two forms written in the same gap carry one number; the other became an application and its role was
    // deleted later. This form is refused, as one for another role, and kept.
    stored(OLD, { role_id: null, application_number: FORM_NUMBER, role_title_snapshot: 'Designer', created_at: new Date(), updated_at: new Date() });
    intentFor();
    const spy = quiet();
    try {
      expect(await materialiseFromIntent(INTENT, waiver)).toBeNull();
    } finally { spy.mockRestore(); }
    expect(made()).toEqual([]);
    expect(world.intents).toHaveLength(1);
    expect(world.waived).toEqual([]);
  });

  it('step 6 shows a second press the application the first press made', async () => {
    const src = readFileSync(resolve(process.cwd(), 'src/pages/apply/step-6.astro'), 'utf8');
    const at = src.indexOf("errorMsg = 'We could not complete your submission.");
    const ask = src.lastIndexOf('applicationMadeFromForm({', at);
    expect(ask).toBeGreaterThan(src.lastIndexOf('const newAppId = await materialiseFromIntent(', at));
    expect(src.slice(ask, at)).toContain("if (firstOne.id) return Astro.redirect('/apply/confirmation?id=' + firstOne.id);");
    expect(src.slice(ask, at)).toContain('applicationNumbers: [formNumber, numberForForm(intentId)],');
    expect(src.slice(ask, at)).toContain('roleId: role?.id || null, roleTitle, userId: user.id, email: null, formWrittenAt: rawSubmission.submittedAt');
    // What that asks: the first press's application, never an older closed one or somebody else's.
    intentFor();
    const submittedAt = new Date().toISOString();
    const id = await materialiseFromIntent(INTENT, waiver);
    stored(OLD, { status: 'rejected', application_number: numberForForm(INTENT) + 'X' });
    const second = { applicationNumbers: [FORM_NUMBER, numberForForm(OTHER_ROLE)], roleId: ROLE, userId: USER, email: null, formWrittenAt: submittedAt };
    expect(await applicationMadeFromForm(second)).toEqual({ id, checked: true });
    expect(await applicationMadeFromForm({ ...second, userId: OTHER_USER })).toEqual({ id: null, checked: true });
  });

  it('step 6 keeps the number of a form it reuses, and asks for the application made from it by that number', () => {
    // A request that read the form before step 6 rewrote it, and step 6's own, then work out the same
    // number. What the rewrite writes is run on a real Postgres outside the suite (TEST_EVIDENCE.md).
    const src = readFileSync(resolve(process.cwd(), 'src/pages/apply/step-6.astro'), 'utf8');
    const look = src.indexOf("SELECT i.id, i.data->>'applicationNumber' AS application_number FROM application_intents i");
    const rewrite = src.indexOf('UPDATE application_intents SET', look);
    const insert = src.indexOf('INSERT INTO application_intents', rewrite);
    expect(look).toBeGreaterThan(0);
    expect(rewrite).toBeGreaterThan(look);
    expect(insert).toBeGreaterThan(rewrite);
    expect(src.slice(src.lastIndexOf('let formNumber', look), look)).toContain('let formNumber: string | null = applicationNumber;');
    expect(src.slice(look, rewrite)).toContain('if (reused) formNumber = reused.application_number || null;');
    expect(src.slice(rewrite, insert)).toContain('data = ${keepFormNumber(intentData)}, created_at = NOW()');
    expect(src.slice(rewrite, insert)).not.toContain('JSON.stringify(intentData)');
  });
});

describe('applyPaidEffects(): two runs for one form at the same moment', () => {
  const paid = (order = ORDER, over: Record<string, unknown> = {}) => world.payments.push({ order_id: order, purpose: 'application_fee_intent', reference_type: 'application_intent', reference_id: INTENT, user_id: USER, ...over });

  for (const liveIndex of [true, false]) {
    it('the browser and the provider confirming one payment make one application, one receipt, no flag' + (liveIndex ? '' : ', with no one-live index'), async () => {
      world.liveIndex = liveIndex;
      intentFor();
      paid();
      bothReach(/^INSERT INTO applications /);
      const [a, b]: any[] = await Promise.all([applyPaidEffects(ORDER, 'pay_test_0101'), applyPaidEffects(ORDER, 'pay_test_0101')]);
      expect(made()).toHaveLength(1);
      expect(made()[0]).toMatchObject({ role_id: ROLE, application_number: FORM_NUMBER, fee_payment_id: 'pay_test_0101' });
      expect([a, b]).toEqual([{ applicationId: made()[0].id }, { applicationId: made()[0].id }]);
      expect(world.payments).toEqual([expect.objectContaining({ reference_type: 'application', reference_id: made()[0].id })]);
      expect(world.payments[0].duplicate_of_application).toBeUndefined();
      expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
      expect(world.mails).toHaveLength(1);
      expect(world.intents).toEqual([]);
    });
  }

  it('the stuck-payment sweep, which passes no payment id, beside the browser is the same payment', async () => {
    intentFor();
    paid(ORDER, { status: 'paid', razorpay_payment_id: 'pay_test_0102' });
    bothReach(/^INSERT INTO applications /);
    const [a, b]: any[] = await Promise.all([applyPaidEffects(ORDER, null), applyPaidEffects(ORDER, 'pay_test_0102')]);
    expect(made()).toHaveLength(1);
    expect(made()[0].fee_payment_id).toBe('pay_test_0102');
    expect([a, b]).toEqual([{ applicationId: made()[0].id }, { applicationId: made()[0].id }]);
    expect(world.payments[0].duplicate_of_application).toBeUndefined();
    expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
  });

  for (const [failing, insert] of [[[], 'full'], [['dob'], 'reduced'], [['department_snapshot'], 'bare']] as const) {
    it('the sweep writes the order\'s own payment id on the application it makes, by the ' + insert + ' insert', async () => {
      world.failInsertNaming = [...failing];
      intentFor();
      paid(ORDER, { status: 'paid', razorpay_payment_id: 'pay_test_0112' });
      expect(await applyPaidEffects(ORDER, null)).toEqual({ applicationId: made()[0].id });
      expect(made()).toHaveLength(1);
      expect(made()[0]).toMatchObject({ fee_payment_id: 'pay_test_0112', fee_paid: true });
    });
  }

  it('a run with no payment id to compare is still the same order once the order names the application', async () => {
    // Paid from credit, so neither run has a provider id. The sweep reads the form and waits; the credit
    // run makes the application and attaches its payment, and waits before spending the form; then the
    // sweep goes on and finds the application.
    intentFor();
    paid();
    let sweepAt!: () => void, creditAt!: () => void, goSweep!: () => void, goCredit!: () => void;
    const sweepHeld = new Promise<void>((r) => { sweepAt = r; });
    const creditHeld = new Promise<void>((r) => { creditAt = r; });
    const sweepGate = new Promise<void>((r) => { goSweep = r; });
    const creditGate = new Promise<void>((r) => { goCredit = r; });
    let sweepStopped = false, creditStopped = false;
    world.hook = (text) => {
      if (!sweepStopped && /^SELECT razorpay_payment_id FROM payments /.test(text)) { sweepStopped = true; sweepAt(); return sweepGate; }
      if (!creditStopped && /^DELETE FROM application_intents /.test(text)) { creditStopped = true; creditAt(); return creditGate; }
    };
    const sweep = applyPaidEffects(ORDER, null);
    await sweepHeld;
    const credit = applyPaidEffects(ORDER, 'credit');
    await creditHeld;
    expect(world.payments[0]).toMatchObject({ reference_type: 'application', reference_id: made()[0].id });
    goSweep();
    const b: any = await sweep;
    goCredit();
    expect(b).toEqual({ applicationId: made()[0].id });
    expect(await credit).toEqual(b);
    expect(made()).toHaveLength(1);
    expect(world.payments[0].duplicate_of_application).toBeUndefined();
    expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
  });

  it('with the form\'s role gone, a run that reads the form after the other made its application takes it, not refuses it', async () => {
    world.roles = new Set([OTHER_ROLE]);
    intentFor();
    paid();
    const first = holdAt(/^UPDATE payments SET reference_id = /);
    const a = applyPaidEffects(ORDER, 'pay_test_0113');
    await first.held;
    const b: any = await applyPaidEffects(ORDER, 'pay_test_0113');
    first.release();
    expect(b).toEqual({ applicationId: made()[0].id });
    expect(await a).toEqual(b);
    expect(made()).toHaveLength(1);
    expect(made()[0].role_id).toBeNull();
    expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
  });

  it('a run that reads the form after the other made its application, before it spent the form, is not a second fee', async () => {
    intentFor();
    paid();
    const first = holdAt(/^UPDATE payments SET reference_id = /);
    const a = applyPaidEffects(ORDER, 'pay_test_0103');
    await first.held;
    const b: any = await applyPaidEffects(ORDER, 'pay_test_0103');
    first.release();
    expect(await a).toEqual(b);
    expect(b).toEqual({ applicationId: made()[0].id });
    expect(made()).toHaveLength(1);
    expect(world.payments[0].duplicate_of_application).toBeUndefined();
    expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
  });

  it('a run after the other spent the form answers with the application it made', async () => {
    intentFor();
    paid();
    const a: any = await applyPaidEffects(ORDER, 'pay_test_0104');
    expect(await applyPaidEffects(ORDER, 'pay_test_0104')).toEqual(a);
    expect(made()).toHaveLength(1);
  });

  for (const [p1, p2] of [['pay_test_0105', 'pay_test_0106'], ['credit', 'credit']]) {
  it('two payments for one form at the same moment: one application, the second payment flagged for a person' + (p1 === 'credit' ? ' (both from credit)' : ''), async () => {
    intentFor();
    paid(ORDER);
    paid('order_test_0002');
    bothReach(/^INSERT INTO applications /);
    // The run flagged waits at its flag until the other has finished. Both runs import the push module;
    // under vitest 4.1 the second of two imports of a mocked module at the same moment is given the
    // real one, so they are kept apart. The order does not change what either run writes.
    const race = world.hook!;
    let firstDone!: () => void;
    const first = new Promise<void>((r) => { firstDone = r; });
    world.hook = (text) => (/^UPDATE payments SET duplicate_of_application = /.test(text) ? first : race(text));
    const runs = [applyPaidEffects(ORDER, p1), applyPaidEffects('order_test_0002', p2)];
    void Promise.race(runs).then(() => firstDone());
    const r: any[] = await Promise.all(runs);
    expect(made()).toHaveLength(1);
    const id = made()[0].id;
    expect(r.map((x) => x.applicationId)).toEqual([id, id]);
    expect(r.filter((x) => x.duplicate)).toHaveLength(1);
    expect(world.payments.every((p) => p.reference_type === 'application' && p.reference_id === id)).toBe(true);
    expect(world.payments.filter((p) => p.duplicate_of_application === id)).toHaveLength(1);
    expect(world.pushes.map((p) => p.type).sort()).toEqual(['duplicate_application_fee', 'new_application']);
  });
  }

  for (const roleGone of [false, true]) {
    it('a run whose checks found nothing writes the number it worked out before them, so the other run\'s application refuses it' + (roleGone ? ', with the role gone' : ''), async () => {
      world.liveIndex = false;
      if (roleGone) world.roles = new Set([OTHER_ROLE]);
      intentFor();
      paid();
      const second = holdNextAfter(roleGone ? ACTIVE_LOOKUP : ROLE_LOOKUP);
      const b = applyPaidEffects(ORDER, 'pay_test_0114');
      await second.held;
      // Its checks found nothing. The other run makes the application, attaches the payment, spends the form.
      const a: any = await applyPaidEffects(ORDER, 'pay_test_0114');
      second.release();
      expect(await b).toEqual(a);
      expect(a).toEqual({ applicationId: made()[0].id });
      expect(made()).toHaveLength(1);
      expect(made()[0]).toMatchObject({ application_number: FORM_NUMBER, role_id: roleGone ? null : ROLE, fee_payment_id: 'pay_test_0114' });
      expect(world.payments[0].duplicate_of_application).toBeUndefined();
      expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
    });
  }

  it('a number taken by somebody else between the check and the insert still gives the paid application in full, with its role', async () => {
    intentFor({}, { education: 'Graduate', dob: '2000-01-31', institution: 'Test Institute' });
    paid();
    world.hook = (text) => { if (/^INSERT INTO applications /.test(text) && !world.apps.some((x) => x.id === STRANGER)) strangerHolds(FORM_NUMBER); };
    const r: any = await applyPaidEffects(ORDER, 'pay_test_0109');
    expect(made()).toHaveLength(1);
    expect(made()[0]).toMatchObject({ id: r.applicationId, role_id: ROLE, application_number: numberForForm(INTENT), education: 'Graduate', dob: '2000-01-31', institution: 'Test Institute', fee_payment_id: 'pay_test_0109' });
    expect(r).toEqual({ applicationId: made()[0].id });
    // The full insert's own closing work: the new-application notice and the receipt, not the recovery notice.
    expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
    expect(world.mails).toHaveLength(1);
    expect(world.payments[0]).toMatchObject({ reference_type: 'application', reference_id: r.applicationId });
    expect(world.intents).toEqual([]);
  });

  it('the person\'s application for another role taking the form\'s number in that moment is not this paid form\'s', async () => {
    intentFor({}, { education: 'Graduate' });
    paid();
    world.hook = (text) => {
      if (/^INSERT INTO applications /.test(text) && !world.apps.some((x) => x.id === OLD)) {
        stored(OLD, { role_id: OTHER_ROLE, application_number: FORM_NUMBER, created_at: new Date(), updated_at: new Date() });
      }
    };
    const r: any = await applyPaidEffects(ORDER, 'pay_test_0115');
    expect(made()).toHaveLength(1);
    expect(r).toEqual({ applicationId: made()[0].id });
    expect(made()[0]).toMatchObject({ role_id: ROLE, application_number: numberForForm(INTENT), education: 'Graduate', fee_payment_id: 'pay_test_0115' });
    expect(world.payments[0]).toMatchObject({ reference_type: 'application', reference_id: made()[0].id });
    expect(world.payments[0].duplicate_of_application).toBeUndefined();
    expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
  });

  it('a paid form is refused, and kept, when the person\'s application for another role holds the form\'s number', async () => {
    stored(OLD, { role_id: OTHER_ROLE, application_number: FORM_NUMBER, created_at: new Date(), updated_at: new Date(), role_title_snapshot: 'Designer' });
    intentFor();
    paid();
    expect(await applyPaidEffects(ORDER, 'pay_test_0116')).toEqual({ applicationId: OLD, duplicate: true });
    expect(made()).toEqual([]);
    expect(world.intents).toHaveLength(1);
    expect(world.pushes.map((p) => p.title)).toEqual(['Second application refused']);
  });

  it('a refusal by the one-live index is never answered with the paid copy that has no role', async () => {
    world.failInsertNaming = ['dob'];
    intentFor();
    paid();
    world.hook = (text) => {
      if (/^INSERT INTO applications \(\s*application_number, role_id, applicant_user_id, first_name, last_name, email, phone, city, portfolio_url,/.test(text) && !world.apps.some((x) => x.id === LIVE)) {
        stored(LIVE, { application_number: 'ERA202600077', created_at: new Date(), updated_at: new Date() });
      }
    };
    expect(await applyPaidEffects(ORDER, 'pay_test_0110')).toEqual({ applicationId: LIVE, duplicate: true });
    expect(made()).toEqual([]);
  });

  it('when only the reduced insert with no role can store the paid form, two runs still store one', async () => {
    world.failInsertNaming = ['department_snapshot'];
    intentFor();
    paid();
    bothReach(/^INSERT INTO applications /);
    const [a, b]: any[] = await Promise.all([applyPaidEffects(ORDER, 'pay_test_0111'), applyPaidEffects(ORDER, 'pay_test_0111')]);
    expect(made()).toHaveLength(1);
    expect(made()[0]).toMatchObject({ role_id: null, application_number: FORM_NUMBER });
    expect([a, b]).toEqual([{ applicationId: made()[0].id }, { applicationId: made()[0].id }]);
  });

  it('a form whose number somebody else holds: two runs with no one-live index still make one, under the form\'s own number', async () => {
    world.liveIndex = false;
    strangerHolds(FORM_NUMBER);
    intentFor();
    paid();
    bothReach(/^INSERT INTO applications /);
    const [a, b]: any[] = await Promise.all([applyPaidEffects(ORDER, 'pay_test_0107'), applyPaidEffects(ORDER, 'pay_test_0107')]);
    expect(made()).toHaveLength(1);
    expect(made()[0]).toMatchObject({ role_id: ROLE, application_number: numberForForm(INTENT) });
    expect([a, b]).toEqual([{ applicationId: made()[0].id }, { applicationId: made()[0].id }]);
  });

  for (const liveIndex of [true, false]) {
    it('a run whose check of the role fails keeps the role, so the two runs store one' + (liveIndex ? '' : ', with no one-live index'), async () => {
      world.liveIndex = liveIndex;
      world.failRoleCheck = 1;
      intentFor();
      paid();
      bothReach(/^INSERT INTO applications /);
      const [a, b]: any[] = await Promise.all([applyPaidEffects(ORDER, 'pay_test_0117'), applyPaidEffects(ORDER, 'pay_test_0117')]);
      expect(made()).toHaveLength(1);
      expect(made()[0]).toMatchObject({ role_id: ROLE, application_number: FORM_NUMBER });
      expect([a, b]).toEqual([{ applicationId: made()[0].id }, { applicationId: made()[0].id }]);
      expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
      expect(world.mails).toHaveLength(1);
    });
  }

  it('somebody else taking the form\'s number between the two runs\' checks still gives one paid application', async () => {
    world.liveIndex = false;
    intentFor();
    paid();
    bothReach(/^INSERT INTO applications /);
    const race = world.hook!;
    let checks = 0;
    world.hook = (text) => {
      if (/^SELECT 1 FROM applications WHERE application_number = /.test(text) && ++checks === 2) strangerHolds(FORM_NUMBER);
      return race(text);
    };
    const [a, b]: any[] = await Promise.all([applyPaidEffects(ORDER, 'pay_test_0118'), applyPaidEffects(ORDER, 'pay_test_0118')]);
    expect(checks).toBe(2);
    expect(made()).toHaveLength(1);
    expect(made()[0]).toMatchObject({ application_number: numberForForm(INTENT), role_id: ROLE });
    expect([a, b]).toEqual([{ applicationId: made()[0].id }, { applicationId: made()[0].id }]);
    expect(world.payments[0].duplicate_of_application).toBeUndefined();
  });

  it('a paid form is refused, and kept, beside the person\'s application with no role from another form under the same number', async () => {
    stored(OLD, { role_id: null, application_number: FORM_NUMBER, role_title_snapshot: 'Designer', created_at: new Date(), updated_at: new Date() });
    intentFor();
    paid();
    expect(await applyPaidEffects(ORDER, 'pay_test_0119')).toEqual({ applicationId: OLD, duplicate: true });
    expect(made()).toEqual([]);
    expect(world.intents).toHaveLength(1);
    expect(world.pushes.map((p) => p.title)).toEqual(['Second application refused']);
  });

  it('a paid form whose role id is not one is stored in full with no role', async () => {
    intentFor({}, { roleId: 'analyst', education: 'Graduate' });
    paid();
    const r: any = await applyPaidEffects(ORDER, 'pay_test_0120');
    expect(made()).toEqual([expect.objectContaining({ id: r.applicationId, role_id: null, education: 'Graduate', fee_payment_id: 'pay_test_0120' })]);
    expect(world.pushes.map((p) => p.type)).toEqual(['new_application']);
  });

  for (const held of [false, true]) {
    it('a check of the role that fails, for a role that is in fact gone, still gives one paid application with no role' + (held ? ', the number held by somebody else' : ''), async () => {
      world.roles = new Set([OTHER_ROLE]);
      world.failRoleCheck = 2;
      if (held) strangerHolds(FORM_NUMBER);
      intentFor();
      paid();
      bothReach(/^INSERT INTO applications /);
      const [a, b]: any[] = await Promise.all([applyPaidEffects(ORDER, 'pay_test_0123'), applyPaidEffects(ORDER, 'pay_test_0123')]);
      expect(world.failRoleCheck).toBe(0);
      expect(made()).toHaveLength(1);
      expect(made()[0]).toMatchObject({ role_id: null, role_title_snapshot: 'Analyst', fee_payment_id: 'pay_test_0123', application_number: held ? numberForForm(INTENT) : FORM_NUMBER });
      expect(made()[0]).not.toHaveProperty('department_snapshot');
      expect([a, b]).toEqual([{ applicationId: made()[0].id }, { applicationId: made()[0].id }]);
      const order = world.payments.filter((x) => x.order_id === ORDER);
      expect(order).toEqual([expect.objectContaining({ reference_type: 'application', reference_id: made()[0].id })]);
      expect(order[0].duplicate_of_application).toBeUndefined();
      expect(world.pushes.map((x) => x.type)).not.toContain('duplicate_application_fee');
      expect(world.intents).toEqual([]);
    });
  }

  it('a number taken by somebody else while a paid run whose role check failed, for a role that is gone, is inserting: stored under the form\'s own number', async () => {
    // Refused as a duplicate first, then, again under the form's own number, by the foreign key: the
    // reduced inserts follow, and the last, which names no role, stores the paid form.
    world.roles = new Set([OTHER_ROLE]);
    world.failRoleCheck = 1;
    intentFor();
    paid();
    world.hook = (text) => { if (/^INSERT INTO applications /.test(text) && !world.apps.some((x) => x.id === STRANGER)) strangerHolds(FORM_NUMBER); };
    const r: any = await applyPaidEffects(ORDER, 'pay_test_0124');
    expect(world.failRoleCheck).toBe(0);
    expect(made()).toEqual([expect.objectContaining({ id: r.applicationId, role_id: null, application_number: numberForForm(INTENT), fee_payment_id: 'pay_test_0124' })]);
    expect(made()[0]).not.toHaveProperty('department_snapshot');
    expect(r).toEqual({ applicationId: made()[0].id });
    const order = world.payments.filter((x) => x.order_id === ORDER);
    expect(order).toEqual([expect.objectContaining({ reference_type: 'application', reference_id: r.applicationId })]);
    expect(order[0].duplicate_of_application).toBeUndefined();
    expect(world.pushes.map((x) => x.type)).not.toContain('duplicate_application_fee');
    expect(world.intents).toEqual([]);
  });

  it('a payment that still names a form that is gone is left as it was, and answers nothing', async () => {
    paid();
    expect(await applyPaidEffects(ORDER, 'pay_test_0121')).toBeUndefined();
    expect(world.payments).toEqual([expect.objectContaining({ reference_type: 'application_intent', reference_id: INTENT })]);
    expect(world.payments[0].duplicate_of_application).toBeUndefined();
    expect(made()).toEqual([]);
    expect(world.pushes).toEqual([]);
  });

  it('when the order\'s own record cannot be read, the same payment is flagged for a person, never taken for settled', async () => {
    intentFor();
    paid();
    // The first run made the application and waits before it attaches the payment.
    let held!: () => void, go!: () => void, stopped = false;
    const reached = new Promise<void>((r) => { held = r; });
    const gate = new Promise<void>((r) => { go = r; });
    world.hook = (text) => {
      if (!stopped && /^UPDATE payments SET reference_id = /.test(text)) { stopped = true; held(); return gate; }
      if (/^SELECT reference_type, reference_id FROM payments /.test(text)) throw Object.assign(new Error('Failed query: ' + text), { cause: { code: '57014', message: 'canceling statement due to statement timeout' } });
    };
    // One payment, confirmed by both runs with its id: read, the order's record would make them the same.
    const a = applyPaidEffects(ORDER, 'pay_test_0122');
    await reached;
    const spy = quiet();
    let b: any, logged: string[] = [];
    try { b = await applyPaidEffects(ORDER, 'pay_test_0122'); logged = spy.mock.calls.map((c) => String(c[0])); } finally { spy.mockRestore(); }
    go();
    await a;
    expect(made()).toHaveLength(1);
    expect(b).toEqual({ applicationId: made()[0].id, duplicate: true });
    expect(world.payments[0].duplicate_of_application).toBe(made()[0].id);
    expect(logged).toContain('[payments] could not tell which order made application');
  });

  it('a refusal it cannot look behind inserts nothing more and keeps the form for recovery', async () => {
    intentFor();
    paid();
    world.hook = (text) => { if (/^INSERT INTO applications /.test(text) && !world.apps.some((x) => x.id === STRANGER)) strangerHolds(FORM_NUMBER); };
    world.failNumberLookup = { code: '57014', message: 'canceling statement due to statement timeout' };
    const spy = quiet();
    let r: any;
    try { r = await applyPaidEffects(ORDER, 'pay_test_0108'); } finally { spy.mockRestore(); }
    expect(r).toEqual({ applicationId: undefined, failed: true });
    expect(made()).toEqual([]);
    expect(world.intents).toEqual([expect.objectContaining({ id: INTENT, paid_order_id: ORDER })]);
    expect(world.pushes.map((p) => p.type)).toEqual(['paid_application_stuck']);
  });
});

describe('the two places ask the one rule, with the form\'s own time', () => {
  it('neither keeps a lookup of its own for an application to the role', () => {
    for (const f of ['src/lib/fee-waiver.ts', 'src/lib/payment-effects.ts']) {
      const src = readFileSync(resolve(process.cwd(), f), 'utf8');
      expect([f, /existingApplicationFor\(\{ roleId: String\(roleIdSafe\), userId: userIdSafe, email: dupeEmail, formWrittenAt: intent\.created_at \}\)/.test(src)]).toEqual([f, true]);
      expect([f, /FROM\s+applications(?:\s+(?:AS\s+)?(?!WHERE\b)\w+)?\s+WHERE\s+(?:\w+\.)?role_id\s*=/i.test(src)]).toEqual([f, false]);
    }
  });
});

describe('the cooling period counts from a time every status change moves', () => {
  it('every place in the code that sets an application\'s status also sets its time of change', () => {
    const missing: string[] = [];
    let seen = 0;
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.(ts|astro)$/.test(e.name) || /\.test\.ts$/.test(e.name)) continue;
        const src = readFileSync(p, 'utf8');
        const where = (i: number) => p.slice(process.cwd().length + 1).replace(/\\/g, '/') + ':' + (src.slice(0, i).split('\n').length);
        for (const m of src.matchAll(/update\(applications\)\s*\.set\(\{([\s\S]*?)\}\)/g)) {
          if (!/\bstatus\s*:/.test(m[1])) continue;
          seen++;
          if (!/\bupdatedAt\s*:/.test(m[1])) missing.push(where(m.index ?? 0));
        }
        // Written with or without an alias (UPDATE applications a SET ...) and with the name quoted. A
        // status set through .set(someObject) or a spread is not seen here; none exists today.
        for (const m of src.matchAll(/UPDATE\s+"?applications"?(?:\s+(?!SET\b)(?:AS\s+)?\w+)?\s+SET([\s\S]*?)WHERE/gi)) {
          if (!/(^|[\s,(.])status\s*=/.test(m[1])) continue;
          seen++;
          if (!/\bupdated_at\s*=/.test(m[1])) missing.push(where(m.index ?? 0));
        }
      }
    };
    walk(resolve(process.cwd(), 'src'));
    expect(seen).toBeGreaterThanOrEqual(11);
    expect(missing).toEqual([]);
  });

  it('the status set from the list moves it only on the rows whose status changes', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/pages/admin/applications/index.astro'), 'utf8');
    expect(src).toContain('.set({ status: newStatus as any, updatedAt: updatedAtForStatus(newStatus) })');
    expect(new PgDialect().sqlToQuery(updatedAtForStatus('rejected'))).toMatchObject({
      sql: 'CASE WHEN status::text = $1 THEN updated_at ELSE NOW() END', params: ['rejected'],
    });
  });
});
