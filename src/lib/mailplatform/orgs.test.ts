// Who gets into the mail platform, as what, and what a screen says when the answer is no.
//
// The database is a fake that answers from three plain lists, matched on the SQL text. It also counts
// writes, because "nothing is created twice" is a claim about what was sent, not about what came back.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const state = vi.hoisted(() => ({
  orgs: [] as any[],
  members: [] as any[],
  /** Thrown by reads of the matching table. */
  fail: { orgs: null as any, members: null as any, keys: null as any },
  keyRow: null as any,
  inserts: 0,
  ddlAllowed: false,
}));

/** Flatten a drizzle sql`` object into text and parameters. */
function flatten(q: any): { text: string; params: any[] } {
  const params: any[] = [];
  const walk = (c: any): string => {
    if (c === null || c === undefined || typeof c !== 'object') { params.push(c); return '?'; }
    if (Array.isArray(c.queryChunks)) return c.queryChunks.map(walk).join('');
    if (Array.isArray(c.value)) return c.value.join('');
    params.push(c);
    return '?';
  };
  return { text: walk(q).replace(/\s+/g, ' ').trim(), params };
}

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const { text, params } = flatten(q);
      const live = state.orgs.filter((o) => !o.deleted_at);
      const byRank = (a: any, b: any) =>
        Number(b.status === 'active') - Number(a.status === 'active') || a.created_at.localeCompare(b.created_at);
      if (text.includes('FROM api_keys')) {
        if (state.fail.keys) throw state.fail.keys;
        return state.keyRow ? [state.keyRow] : [];
      }
      if (text.includes('JOIN mp_organization_members')) {
        if (state.fail.orgs || state.fail.members) throw state.fail.orgs || state.fail.members;
        const mine = state.members.filter((m) => m.user_id === params[0]).map((m) => m.org_id);
        return live.filter((o) => mine.includes(o.id)).sort(byRank).slice(0, 1);
      }
      if (text.includes('FROM mp_organization_members')) {
        if (state.fail.members) throw state.fail.members;
        return state.members.filter((m) => m.org_id === params[0] && m.user_id === params[1]);
      }
      if (state.fail.orgs) throw state.fail.orgs;
      if (text.startsWith('INSERT INTO mp_organizations')) {
        state.inserts += 1;
        if (live.some((o) => o.slug === params[0])) return [];
        const row = org('new-home', params[0], '2026-12-20');
        state.orgs.push(row);
        return [row];
      }
      if (text.includes('lower(slug) =')) return live.filter((o) => o.slug === params[0]);
      if (text.includes('WHERE id =')) return live.filter((o) => o.id === params[0]);
      if (text.includes('ORDER BY (status')) return live.sort(byRank).slice(0, 1);
      throw new Error('The fake does not know this query: ' + text);
    },
  },
}));
vi.mock('./schema', () => ({
  ensureMailPlatformSchema: async () => {
    if (!state.ddlAllowed) return { ok: false, error: 'request-time DDL is disabled' };
    state.fail.orgs = null;
    return { ok: true };
  },
}));
vi.mock('@/lib/api-keys', () => ({ validateApiKey: async () => ({ id: 'key-1', label: 'Integration' }) }));

const CAREERS = '11111111-1111-4111-8111-111111111111';
const HOME = '22222222-2222-4222-8222-222222222222';

function org(id: string, slug: string, created = '2026-01-01', status = 'active') {
  return { id, slug, name: slug.toUpperCase(), status, settings: {}, created_at: created, updated_at: created, deleted_at: null };
}
function member(orgId: string, userId: string, role: string) {
  return { id: userId + orgId, org_id: orgId, user_id: userId, role, created_at: '2026-01-01', updated_at: '2026-01-01' };
}
/** The shape drizzle throws: the failed SQL on the outside, the Postgres reason on `cause`. */
function pgError(code: string, message: string) {
  return Object.assign(new Error('Failed query: SELECT ...'), { cause: Object.assign(new Error(message), { code }) });
}

const owner = { id: 'u-owner', role: 'super_admin', isActive: true };
const recruiter = { id: 'u-recruiter', role: 'recruiter', isActive: true };
const applicant = { id: 'u-applicant', role: 'applicant', isActive: true };
const missing = () => pgError('42P01', 'relation "mp_organizations" does not exist');

import { decideOrgRole, defaultOrgId, resolveOrgRole, resolveSeat } from './orgs';
import { platformAuth, resolveMailAccess } from './adapters/auth-platform';
import { accessNotice, classifyMailReadError, loadNotice, DOMAINS_SQL_FILE, PLATFORM_SQL_FILE } from './access-notice';
import { can } from './permissions';
import { guard } from './domains/api';
import { domainSchemaSql } from './domains/store';

const visit = (user: any, url = 'https://example.test/admin/mail/mailboxes', headers: Record<string, string> = {}) =>
  ({ request: new Request(url, { headers }), locals: { user } });

beforeEach(() => {
  state.orgs = [];
  state.members = [];
  state.fail = { orgs: null, members: null, keys: null };
  state.keyRow = null;
  state.inserts = 0;
  state.ddlAllowed = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('choosing the organization', () => {
  it('gives a super administrator the only organization there is, whatever its slug, and creates nothing', async () => {
    state.orgs = [org(CAREERS, 'careers')];
    const seat = await resolveSeat(owner);
    expect(seat).toMatchObject({ state: 'ok', role: 'admin', org: { id: CAREERS, slug: 'careers' } });
    expect(state.inserts).toBe(0);
  });

  it('prefers the home organization when there is one', async () => {
    state.orgs = [org(CAREERS, 'careers', '2025-01-01'), org(HOME, 'edurankai', '2026-01-01')];
    expect(await resolveSeat(owner)).toMatchObject({ state: 'ok', org: { id: HOME } });
  });

  it('uses an active organization before an older suspended one', async () => {
    state.orgs = [org('old', 'old', '2020-01-01', 'suspended'), org(CAREERS, 'careers', '2026-01-01')];
    expect(await resolveSeat(owner)).toMatchObject({ state: 'ok', org: { id: CAREERS } });
  });

  it('creates the home organization only when the table is empty, and only once', async () => {
    expect(await resolveSeat(owner)).toMatchObject({ state: 'ok', org: { slug: 'edurankai' } });
    expect(await resolveSeat(owner)).toMatchObject({ state: 'ok', org: { slug: 'edurankai' } });
    expect(state.inserts).toBe(1);
    expect(state.orgs).toHaveLength(1);
  });

  it('does not let a public applicant account create it', async () => {
    expect(await resolveSeat(applicant)).toEqual({ state: 'no_role' });
    expect(state.inserts).toBe(0);
  });

  it('creates missing tables where that is allowed, then carries on', async () => {
    state.fail.orgs = missing();
    state.ddlAllowed = true;
    expect(await resolveSeat(owner)).toMatchObject({ state: 'ok', org: { slug: 'edurankai' } });
  });
});

describe('the role', () => {
  it('does not give staff a stand-in organization just because it is the only one', async () => {
    state.orgs = [org(CAREERS, 'careers')];
    for (const role of ['recruiter', 'admin', 'hr', 'analyst']) {
      expect(await resolveSeat({ id: 'u-' + role, role, isActive: true })).toEqual({ state: 'no_role' });
    }
    expect(state.inserts).toBe(0);
  });

  it('keeps staff as ordinary members of the home organization', async () => {
    state.orgs = [org(HOME, 'edurankai')];
    const p = await platformAuth().authenticate(visit(recruiter));
    expect(p?.role).toBe('member');
    for (const permission of ['mailbox.manage', 'domains.manage', 'org.manage', 'mail.manage'] as const) {
      expect(can(p, permission)).toBe(false);
    }
  });

  it('keeps partners, teachers and candidates out of the home organization until somebody adds them', async () => {
    state.orgs = [org(HOME, 'edurankai')];
    for (const role of ['applicant', 'editor', 'partner', 'teacher', 'technical_moderator', 'institution_admin']) {
      const person = { id: 'u-' + role, role, isActive: true };
      expect(await resolveSeat(person), role).toEqual({ state: 'no_role' });
      state.members = [member(HOME, person.id, 'analyst')];
      expect(await resolveSeat(person), role).toMatchObject({ state: 'ok', role: 'analyst' });
      state.members = [];
    }
  });

  it('lets a super administrator manage mailboxes and domains', async () => {
    state.orgs = [org(CAREERS, 'careers')];
    const p = await platformAuth().authenticate(visit(owner));
    expect(p).toMatchObject({ kind: 'user', id: owner.id, orgId: CAREERS, role: 'admin' });
    expect(can(p, 'mailbox.manage')).toBe(true);
    expect(can(p, 'domains.manage')).toBe(true);
  });

  it('uses the organization somebody was added to, with the role they were given', async () => {
    state.orgs = [org(CAREERS, 'careers')];
    state.members = [member(CAREERS, recruiter.id, 'analyst'), member(CAREERS, applicant.id, 'member')];
    expect(await resolveSeat(recruiter)).toMatchObject({ state: 'ok', role: 'analyst', org: { id: CAREERS } });
    expect(await resolveSeat(applicant)).toMatchObject({ state: 'ok', role: 'member' });
  });

  it('refuses an organization that was asked for by somebody who is not in it, super administrator included', async () => {
    state.orgs = [org(HOME, 'edurankai'), org(CAREERS, 'careers')];
    expect(await resolveSeat(recruiter, 'careers')).toEqual({ state: 'no_role' });
    expect(await resolveSeat(owner, CAREERS)).toEqual({ state: 'no_role' });
    expect(await resolveSeat(owner, 'no-such-organization')).toEqual({ state: 'no_role' });
    expect(await resolveOrgRole(CAREERS, owner)).toBeNull();
    expect(await resolveOrgRole(HOME, owner)).toBe('admin');
  });

  it('accepts the stand-in organization by name too', async () => {
    state.orgs = [org(CAREERS, 'careers')];
    expect(await resolveSeat(owner, 'careers')).toMatchObject({ state: 'ok', role: 'admin' });
    expect(await resolveSeat(recruiter, 'careers')).toEqual({ state: 'no_role' });
  });

  it('puts a membership row above the job title, and refuses a disabled account', () => {
    const base = { isHome: true, isStandIn: false };
    expect(decideOrgRole({ ...base, user: owner, membershipRole: 'analyst' })).toBe('analyst');
    expect(decideOrgRole({ ...base, user: { ...owner, isActive: false }, membershipRole: 'owner' })).toBeNull();
    expect(decideOrgRole({ ...base, user: applicant, membershipRole: null })).toBeNull();
    expect(decideOrgRole({ ...base, user: null, membershipRole: 'owner' })).toBeNull();
    expect(decideOrgRole({ isHome: false, isStandIn: false, user: owner, membershipRole: null })).toBeNull();
  });
});

describe('three reasons, never confused', () => {
  it('says the tables are missing, not that the person is not a member', async () => {
    state.fail.orgs = missing();
    const access = await resolveMailAccess(visit(owner));
    expect(access.state).toBe('not_set_up');
    if (access.state === 'ok') throw new Error('unreachable');
    const notice = accessNotice(access);
    expect(notice.title).toContain('not been set up');
    expect(notice.files).toEqual([PLATFORM_SQL_FILE, DOMAINS_SQL_FILE]);
    expect(await platformAuth().authenticate(visit(owner))).toBeNull();
  });

  it('says a failed read failed, and works again as soon as the database does', async () => {
    state.orgs = [org(CAREERS, 'careers')];
    state.fail.orgs = pgError('57014', 'canceling statement due to statement timeout');
    const access = await resolveMailAccess(visit(owner));
    expect(access.state).toBe('unreadable');
    if (access.state === 'ok') throw new Error('unreachable');
    expect(accessNotice(access).text).toContain('Try again');
    expect(accessNotice(access).files).toEqual([]);
    state.fail.orgs = null;
    expect((await resolveMailAccess(visit(owner))).state).toBe('ok');
  });

  it('refuses when the membership row cannot be read, instead of using the job title', async () => {
    state.orgs = [org(HOME, 'edurankai')];
    state.fail.members = pgError('08006', 'connection failure');
    expect((await resolveSeat(owner)).state).toBe('unreadable');
  });

  it('tells somebody with no role who can give them one', async () => {
    state.orgs = [org(CAREERS, 'careers')];
    const access = await resolveMailAccess(visit(recruiter));
    expect(access).toEqual({ state: 'no_role' });
    expect(accessNotice({ state: 'no_role' }).text).toContain('super administrator');
    expect((await resolveMailAccess(visit(null))).state).toBe('anonymous');
  });

  it('recognises a missing table or column, including after the code has been dropped', () => {
    expect(classifyMailReadError(missing())).toBe('not_set_up');
    expect(classifyMailReadError(pgError('42703', 'column m.status does not exist'))).toBe('not_set_up');
    expect(classifyMailReadError(new Error('relation "mp_domain_health" does not exist'))).toBe('not_set_up');
    expect(classifyMailReadError(new Error('Connection terminated'))).toBe('unreadable');
    expect(classifyMailReadError(undefined)).toBe('unreadable');
    expect(loadNotice('Your domains', new Error('relation "mp_domain_health" does not exist')).files).toContain(DOMAINS_SQL_FILE);
    expect(loadNotice('Your domains', new Error('timeout')).title).toBe('Your domains could not be loaded.');
  });
});

describe('the guard on /api/mail', () => {
  const answer = async (user: any) => {
    const g = await guard(visit(user, 'https://example.test/api/mail/mailboxes').request, { user }, 'mail.read');
    return g.ok ? { status: 200, body: null as any } : { status: g.response.status, body: await g.response.json() };
  };

  it('tells the four refusals apart, and never repeats what the database said', async () => {
    state.orgs = [org(HOME, 'edurankai')];
    expect((await answer(owner)).status).toBe(200);
    expect(await answer(null)).toMatchObject({ status: 401, body: { code: 'unauthenticated' } });
    expect(await answer(applicant)).toMatchObject({ status: 403, body: { code: 'no_role' } });
    state.fail.orgs = pgError('57014', 'canceling statement due to statement timeout');
    const unread = await answer(owner);
    expect(unread).toMatchObject({ status: 503, body: { code: 'unreadable' } });
    expect(JSON.stringify(unread.body)).not.toContain('statement timeout');
    state.fail.orgs = missing();
    expect(await answer(owner)).toMatchObject({ status: 503, body: { code: 'not_set_up' } });
  });
});

describe('API keys', () => {
  const withKey = () => visit(null, 'https://example.test/api', { 'x-api-key': 'erk_test' });

  it('keeps a key inside the organization and scopes it was issued with', async () => {
    state.keyRow = { org_id: CAREERS, scopes: ['mail.send'] };
    const p = await platformAuth().authenticate(withKey());
    expect(p).toMatchObject({ kind: 'api_key', orgId: CAREERS, role: 'service', permissions: ['mail.send'] });
  });

  it('refuses a key whose limits could not be read', async () => {
    state.orgs = [org(HOME, 'edurankai')];
    await defaultOrgId();
    state.fail.keys = pgError('57014', 'canceling statement due to statement timeout');
    expect((await resolveMailAccess(withKey())).state).toBe('unreadable');
  });

  it('still accepts an older key on a database without those columns', async () => {
    state.orgs = [org(HOME, 'edurankai')];
    state.fail.keys = pgError('42703', 'column "org_id" does not exist');
    expect((await resolveMailAccess(withKey())).state).toBe('ok');
  });
});

describe('the SQL files a screen names', () => {
  const read = (p: string) => readFileSync(fileURLToPath(new URL('../../../' + p, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

  it('exist, and the domains one is exactly what the code expects', () => {
    expect(read(PLATFORM_SQL_FILE)).toContain('CREATE TABLE IF NOT EXISTS mp_organizations');
    expect(read(DOMAINS_SQL_FILE)).toBe(domainSchemaSql());
  });
});
