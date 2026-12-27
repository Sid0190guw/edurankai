// A claim link sets the password of the account it names and signs the holder in. It is made on
// /admin/applications/new for an applicant account that page has just created. That page used to reuse
// any account with the typed address and make a link for it, so whoever could add an application could
// take over any account, an administrator's included. These tests hold the rule (src/lib/auth/claim-link.ts)
// and check that both pages use it. No database: the rule is a pure function and the pages are read as text.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CLAIM_ACCOUNT_WINDOW_MS, CLAIM_IN_USE_REASON, CLAIM_UNCHECKED_REASON, claimRefusal } from './claim-link';

const LINK = new Date('2026-12-27T08:00:00.000Z');
const before = (msAgo: number) => new Date(LINK.getTime() - msAgo);
const read = (f: string) => readFileSync(resolve(process.cwd(), f), 'utf8');

describe('claimRefusal(): a claim link is good only for the account made with it', () => {
  it('allows an account made with the link and never signed in to', () => {
    expect(claimRefusal({ role: 'applicant', createdAt: before(150), lastLoginAt: null }, LINK, false)).toBeNull();
    expect(claimRefusal({ role: 'applicant', createdAt: LINK, lastLoginAt: null }, LINK, false)).toBeNull();
    expect(claimRefusal({ role: 'applicant', createdAt: before(CLAIM_ACCOUNT_WINDOW_MS), lastLoginAt: null }, LINK, false)).toBeNull();
    // As the database returns the times: text, not Date.
    expect(claimRefusal({ role: 'applicant', createdAt: '2026-12-27 07:59:58.123456+00', lastLoginAt: null }, '2026-12-27 08:00:00.5+00', false)).toBeNull();
  });

  it('refuses an account that existed before the link: an administrator, a member of staff, an earlier applicant', () => {
    expect(claimRefusal({ role: 'applicant', createdAt: before(CLAIM_ACCOUNT_WINDOW_MS + 1), lastLoginAt: null }, LINK, false)).toBe(CLAIM_IN_USE_REASON);
    expect(claimRefusal({ role: 'applicant', createdAt: before(400 * 86_400_000), lastLoginAt: null }, LINK, false)).toBe(CLAIM_IN_USE_REASON);
  });

  it('refuses an account that has been signed in to, however new', () => {
    expect(claimRefusal({ role: 'applicant', createdAt: before(150), lastLoginAt: before(60) }, LINK, false)).toBe(CLAIM_IN_USE_REASON);
    expect(claimRefusal({ role: 'applicant', createdAt: before(150), lastLoginAt: '2026-12-27 07:59:30+00' }, LINK, false)).toBe(CLAIM_IN_USE_REASON);
  });

  it('refuses an account made after its link, and any time it cannot read', () => {
    expect(claimRefusal({ role: 'applicant', createdAt: new Date(LINK.getTime() + 1000), lastLoginAt: null }, LINK, false)).toBe(CLAIM_IN_USE_REASON);
    expect(claimRefusal({ role: 'applicant', createdAt: null, lastLoginAt: null }, LINK, false)).toBe(CLAIM_IN_USE_REASON);
    expect(claimRefusal({ role: 'applicant', createdAt: before(150), lastLoginAt: null }, null, false)).toBe(CLAIM_IN_USE_REASON);
    expect(claimRefusal({ role: 'applicant', createdAt: 'not a time', lastLoginAt: null }, LINK, false)).toBe(CLAIM_IN_USE_REASON);
    expect(claimRefusal({ role: 'applicant' }, undefined, false)).toBe(CLAIM_IN_USE_REASON);
  });

  it('refuses any account that is not an applicant account, however new', () => {
    for (const role of ['super_admin', 'admin', 'hr', 'hr_staff', 'recruiter', 'department_head', 'employee', '', null]) {
      expect([role, claimRefusal({ role, createdAt: before(150), lastLoginAt: null }, LINK, false)]).toEqual([role, CLAIM_IN_USE_REASON]);
    }
  });

  it('refuses an account a session was opened for, and refuses when the sessions cannot be read', () => {
    expect(claimRefusal({ role: 'applicant', createdAt: before(150), lastLoginAt: null }, LINK, true)).toBe(CLAIM_IN_USE_REASON);
    expect(claimRefusal({ role: 'applicant', createdAt: before(150), lastLoginAt: null }, LINK, null)).toBe(CLAIM_UNCHECKED_REASON);
    // An account already refused on its own facts is refused as such, whatever the sessions say.
    expect(claimRefusal({ role: 'applicant', createdAt: before(400 * 86_400_000), lastLoginAt: null }, LINK, null)).toBe(CLAIM_IN_USE_REASON);
  });

  it('tells the person how to get in without the link', () => {
    expect(CLAIM_IN_USE_REASON).toMatch(/Sign in/);
    expect(CLAIM_IN_USE_REASON).toMatch(/Forgot password/);
  });
});

describe('the two pages use the rule', () => {
  it('the manual application page makes a link only for an account it created in the same request', () => {
    const src = read('src/pages/admin/applications/new.astro');
    expect(src).toContain('if (sendInvite && userId && accountMadeNow) {');
    // accountMadeNow is set only where the account is inserted, never where an existing one is reused.
    const reuse = src.slice(src.indexOf('if (existingUser.length > 0) {'), src.indexOf('} else {', src.indexOf('if (existingUser.length > 0) {')));
    expect(reuse).toContain('userId = existingUser[0].id;');
    expect(reuse).not.toContain('accountMadeNow = true');
    const made = src.slice(src.indexOf('const newUser = await db.insert(users)'), src.indexOf('// Step 2: create application'));
    expect(made).toContain('accountMadeNow = true;');
    // The only place that makes a claim link is that one.
    expect(src.match(/db\.insert\(inviteTokens\)/g)).toHaveLength(1);
  });

  it('the manual application page makes no account for an address on a staff record, and saves nothing when it cannot tell', () => {
    const src = read('src/pages/admin/applications/new.astro');
    expect(src).toContain('if (createAccount && !staffAddress) {');
    const guard = src.slice(src.indexOf('let staffAddress = false;'), src.indexOf('if (createAccount && !staffAddress) {'));
    expect(guard).toContain('FROM hr_employees');
    expect(guard).toContain('lower(work_email) = ${email} OR lower(personal_email) = ${email} OR lower(email) = ${email}');
    expect(guard).toContain("if (code !== '42P01') {");
    expect(guard).toContain('throw new Error(');
    // The check comes before any account or application is written.
    expect(src.indexOf('let staffAddress = false;')).toBeLessThan(src.indexOf('const newUser = await db.insert(users)'));
    expect(src.indexOf('let staffAddress = false;')).toBeLessThan(src.indexOf('const inserted = await db.insert(applications)'));
  });

  it('the manual application page gives a new account a password nobody knows', () => {
    const src = read('src/pages/admin/applications/new.astro');
    expect(src).not.toMatch(/TempBharat/);
    expect(src).toContain("return randomBytes(32).toString('base64url');");
    expect(src).toContain('const placeholderPw = generateUnusablePassword();');
  });

  it('the claim page refuses before it shows the form or sets a password', () => {
    const src = read('src/pages/portal/claim/[token].astro');
    expect(src).toContain('createdAt: inviteTokens.createdAt,');
    // The sessions are read for the account, and a failed read leaves the answer unknown (null), never no.
    expect(src).toContain('let hasSession: boolean | null = null;');
    expect(src).toContain('const s = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, userRow.id)).limit(1);');
    expect(src).toContain('hasSession = s.length > 0;');
    const check = src.indexOf('const refusal = claimRefusal(userRow, invite.createdAt, hasSession);');
    expect(check).toBeGreaterThan(-1);
    expect(src.slice(check, check + 120)).toContain('if (refusal) invalidReason = refusal;');
    // The refusal is decided before the POST branch, which runs only while there is no invalid reason.
    expect(check).toBeLessThan(src.indexOf("if (!invalidReason && Astro.request.method === 'POST') {"));
    expect(check).toBeLessThan(src.indexOf('passwordHash: newHash'));
  });

  it('nothing else makes a claim link', () => {
    const writers: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.(ts|astro|js|mjs)$/.test(e.name) || /\.test\.ts$/.test(e.name)) continue;
        const src = readFileSync(p, 'utf8');
        if (/insert\(\s*(?:\w+\.)?inviteTokens\s*\)|INSERT\s+INTO\s+(?:"?public"?\.)?"?invite_tokens"?/i.test(src)) writers.push(p.slice(process.cwd().length + 1).replace(/\\/g, '/'));
      }
    };
    walk(resolve(process.cwd(), 'src'));
    expect(writers).toEqual(['src/pages/admin/applications/new.astro']);
  });
});
