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
// know fails the test. Its INSERT keeps the database's index, one live row per person and role, and the
// application number's uniqueness. The push, the mail and the invitation book are recorders, so nothing
// here opens a connection or sends anything. Every id is made up, no person is named, and the address is at
// example.org.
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
        if (/^ALTER TABLE /.test(text)) return [];
        if (/^SELECT purpose, reference_type, reference_id, user_id FROM payments WHERE order_id = \$1 LIMIT 1$/.test(text)) {
          return world.payments.filter((p) => p.order_id === params[0]).slice(0, 1);
        }
        if (/^SELECT \* FROM application_intents WHERE id = \$1 LIMIT 1$/.test(text)) {
          return world.intents.filter((i) => i.id === params[0]).slice(0, 1);
        }
        if (/^SELECT 1 FROM roles WHERE id = \$1 LIMIT 1$/.test(text)) return world.roles.has(String(params[0])) ? [{ one: 1 }] : [];
        if (/^SELECT 1 FROM users WHERE id = \$1 LIMIT 1$/.test(text)) return world.users.has(String(params[0])) ? [{ one: 1 }] : [];
        if (/^SELECT 1 FROM applications WHERE application_number = \$1 LIMIT 1$/.test(text)) {
          return world.apps.some((a) => a.application_number === params[0]) ? [{ one: 1 }] : [];
        }
        if (/^SELECT application_number AS n FROM applications WHERE application_number LIKE \$1/.test(text)) {
          const prefix = String(params[0]).replace(/%$/, '');
          const n = world.apps.map((a) => String(a.application_number || '')).filter((x) => x.startsWith(prefix)).sort().reverse()[0];
          return n ? [{ n }] : [];
        }
        if (/^SELECT .* FROM applications WHERE /.test(text)) {
          if (/^SELECT id FROM applications WHERE role_id = /.test(text) && world.failLookup) throw boom(text, world.failLookup);
          const out = selectApplications(text, params);
          if (out) return out;
        }
        const ins = text.match(/^INSERT INTO applications \((.*?)\) VALUES \((.*)\) RETURNING id$/);
        if (ins) {
          const row: any = record(ins[1], ins[2], params);
          if (row.applicant_user_id != null && row.role_id != null && live(row.status)
            && world.apps.some((a) => a.applicant_user_id === row.applicant_user_id && a.role_id === row.role_id && live(a.status))) {
            throw boom(text, { code: '23505', message: 'duplicate key value violates unique constraint "applications_one_live_per_user_role"' });
          }
          if (row.application_number != null && world.apps.some((a) => a.application_number === row.application_number)) {
            throw boom(text, { code: '23505', message: 'duplicate key value violates unique constraint "applications_application_number_unique"' });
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
    id, role_id: ROLE, applicant_user_id: USER, email: EMAIL, status: 'submitted',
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
