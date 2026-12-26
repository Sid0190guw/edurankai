// src/lib/xscale/public-role.test.ts — ONE RULE FOR "THIS POSTING IS ON OFFER" (Recruitment C2b-1).
//
// The public site used to answer that question three ways, and a posting was open on one surface and
// closed on the next. These checks pin the single answer from both ends:
//   - the JS rule (effectiveJobStatus through roleIsLive/roleIsPublic) over a table of stored rows;
//   - the SQL rule, rendered exactly as a statement sends it, in both ways of reading the status;
//   - that every public surface calls the shared builder, and that no public page restates the rule.
// Whether the SQL and the JS agree on a real Postgres is checked outside this suite against an
// in-memory database (TEST_EVIDENCE.md, Recruitment C2b-1), because CI has no database.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import {
  NOT_PUBLIC_JOB_STATUSES, jobStatusSql, liveRoleClause, publicRoleClause, roleIsLive, roleIsPublic,
} from './public-role';
import { JOB_STATUSES, normaliseJobStatus } from './taxonomy';

const dialect = new PgDialect();
const render = (q: any) => dialect.sqlToQuery(q);
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

const NOW = Date.parse('2027-03-01T10:00:00Z');
const PAST = new Date(NOW - 60_000);
const FUTURE = new Date(NOW + 60_000);

describe('the rule, in JS', () => {
  it('puts a posting on offer only when it is open, published (or unmarked) and before its closing time', () => {
    const table: Array<[string | null, boolean, Date | null, boolean]> = [
      // status, is_open, deadline, on offer
      [null, true, null, true],
      [null, true, FUTURE, true],
      [null, true, PAST, false],
      [null, false, null, false],
      ['PUBLISHED', true, null, true],
      ['PUBLISHED', true, FUTURE, true],
      ['PUBLISHED', true, PAST, false],
      ['PUBLISHED', false, null, false],   // D2: the editor unticked "Open for applications"
      ['PUBLISHED', false, FUTURE, false],
      ['CLOSED', true, null, false],       // D1: closed with the status button, box ticked again
      ['PAUSED', true, null, false],
      ['FILLED', true, null, false],
      ['HELD', true, null, false],
      ['ON_HOLD', true, null, false],
      ['DRAFT', true, null, false],
      ['PENDING_APPROVAL', true, null, false],
      ['ARCHIVED', true, null, false],
      ['SOMETHING_ELSE', true, null, false],
      [' published ', true, null, true],
      ['published', true, FUTURE, true],
      ['', true, null, true],
    ];
    for (const [jobStatus, isOpen, applicationDeadline, live] of table) {
      const got = roleIsLive({ jobStatus, isOpen, applicationDeadline }, NOW);
      expect({ jobStatus, isOpen, applicationDeadline, live: got }).toEqual({ jobStatus, isOpen, applicationDeadline, live });
    }
  });

  it('closes at the closing instant itself', () => {
    expect(roleIsLive({ jobStatus: 'PUBLISHED', isOpen: true, applicationDeadline: new Date(NOW) }, NOW)).toBe(false);
    expect(roleIsLive({ jobStatus: 'PUBLISHED', isOpen: true, applicationDeadline: new Date(NOW + 1) }, NOW)).toBe(true);
  });

  it('gives a public page to every status except draft, pending approval, archived and held', () => {
    for (const s of JOB_STATUSES) {
      expect({ k: s.key, pub: roleIsPublic({ jobStatus: s.key, isOpen: true }) })
        .toEqual({ k: s.key, pub: !['DRAFT', 'PENDING_APPROVAL', 'ARCHIVED', 'HELD'].includes(s.key) });
    }
    expect(roleIsPublic({ jobStatus: 'on_hold', isOpen: true })).toBe(false);
    expect(roleIsPublic({ jobStatus: null, isOpen: false })).toBe(true);
    expect(roleIsPublic({ jobStatus: 'SOMETHING_ELSE', isOpen: true })).toBe(true);
    expect([...NOT_PUBLIC_JOB_STATUSES].sort()).toEqual(['ARCHIVED', 'DRAFT', 'HELD', 'PENDING_APPROVAL']);
  });
});

describe('the rule, in SQL', () => {
  it('names the column when asked to, and reads it through the row otherwise', () => {
    const col = flat(render(sql`${liveRoleClause('r')}`).sql);
    const row = flat(render(sql`${liveRoleClause('r', 'row')}`).sql);
    expect(col).toContain('r.is_open = TRUE');
    expect(col).toContain('BTRIM(r.job_status,');
    expect(col).not.toContain('to_jsonb');
    expect(row).toContain("BTRIM(to_jsonb(r)->>'job_status',");
    expect(row).not.toMatch(/r\.job_status/);
    for (const q of [col, row]) {
      expect(q).toContain("= 'PUBLISHED'");
      expect(q).toContain('r.application_deadline IS NULL OR r.application_deadline > NOW()');
    }
  });

  it('carries no parameter, so it can sit in any statement without a mis-bind', () => {
    // Under prepare:false a parameterised fragment shared between statements has mis-bound here
    // before; a fragment with no parameters cannot.
    expect(render(sql`${liveRoleClause('r')}`).params).toEqual([]);
    expect(render(sql`${liveRoleClause('roles', 'row')}`).params).toEqual([]);
    expect(render(sql`${jobStatusSql('r', 'row')}`).params).toEqual([]);
  });

  it('normalises the status exactly as normaliseJobStatus() does', () => {
    const q = flat(render(sql`${jobStatusSql('r')}`).sql);
    // The six whitespace characters, ASCII letters only, empty read as absent, ON_HOLD read as HELD.
    expect(q).toBe("NULLIF(REGEXP_REPLACE(TRANSLATE(BTRIM(r.job_status, ' ' || chr(9) || chr(10) || chr(11) || chr(12) || chr(13)), "
      + "'abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'), '^ON_HOLD$', 'HELD'), '')");
    // The stored value is read once: through the row that is a to_jsonb() of the whole row.
    const viaRow = flat(render(sql`${jobStatusSql('r', 'row')}`).sql);
    expect(viaRow.split('to_jsonb(r)').length - 1).toBe(1);
    expect(flat(render(sql`${liveRoleClause('r', 'row')}`).sql).split('to_jsonb(r)').length - 1).toBe(1);
    expect(flat(render(sql`${publicRoleClause('r', 'row')}`).sql).split('to_jsonb(r)').length - 1).toBe(1);
    // ...and the JS side trims those six and nothing else.
    expect(normaliseJobStatus(' \t\n\u000b\f\rpublished \t\n\u000b\f\r')).toBe('PUBLISHED');
    expect(normaliseJobStatus('\u00a0published')).toBe('\u00a0PUBLISHED');
    expect(normaliseJobStatus('on_hold')).toBe('HELD');
    expect(normaliseJobStatus(' ')).toBe(null);
  });

  it('lists the statuses with no public page as parameters', () => {
    const q = render(sql`${publicRoleClause('r', 'row')}`);
    expect(flat(q.sql)).toContain("COALESCE(NULLIF(REGEXP_REPLACE(TRANSLATE(BTRIM(to_jsonb(r)->>'job_status',");
    expect(flat(q.sql)).toContain(", '') NOT IN ($1, $2, $3, $4)");
    expect([...q.params].sort()).toEqual(['ARCHIVED', 'DRAFT', 'HELD', 'PENDING_APPROVAL']);
  });

  it('accepts a plain table name or alias and nothing else', () => {
    for (const bad of ['', 'R', 'r.x', 'r;', 'roles r', "r' OR '1", '1r', 'r--']) {
      expect(() => liveRoleClause(bad)).toThrow(/not a table alias/);
      expect(() => jobStatusSql(bad, 'row')).toThrow(/not a table alias/);
      expect(() => publicRoleClause(bad)).toThrow(/not a table alias/);
    }
    expect(() => liveRoleClause('roles')).not.toThrow();
    expect(() => liveRoleClause('_r2')).not.toThrow();
  });
});

// Every public surface that lists, counts, links or takes an application for a posting. Each entry
// names the exact call the file must contain.
const SURFACES: Array<[string, string[]]> = [
  ['src/lib/product-domains.ts', ["return liveRoleClause(table, extended ? 'column' : 'row');"]],
  ['src/lib/xscale/roles-ext.ts', [
    'WHERE (${publicOnly} = FALSE OR ${liveRoleClause(\'r\')})',
    "WHERE ${liveRoleClause('r', 'row')}",
    "to_jsonb(r)->>'job_status' AS job_status, r.application_deadline",
  ]],
  ['src/lib/career-intel/retrieve.ts', [
    "SELECT COUNT(*)::int AS n FROM roles r WHERE ${liveRoleClause('r')}",
    "SELECT COUNT(*)::int AS n FROM roles r WHERE ${liveRoleClause('r', 'row')}",
    "WHERE ${liveRoleClause('r', published ? 'column' : 'row')}",
    // taggingCoverage(): the admin page prints "N of M" beside openPostingCount(), so M is that count.
    "COUNT(*) FILTER (WHERE career_level IS NOT NULL)::int AS runged FROM roles r WHERE ${liveRoleClause('r')}",
  ]],
  ['src/pages/careers/departments.astro', [
    "${liveRoleClause('r')}", "${liveRoleClause('r', 'row')}",
    // An unread directory or count is never kept at the edge (the middleware honours this header).
    "if (!countsReadable || !deptsReadable) Astro.response.headers.set('x-era-degraded', '1');",
  ]],
  ['src/lib/xscale/divisions.ts', ["${liveRoleClause('r')}"]],
  ['src/lib/sitemap.ts', ["WHERE ${liveRoleClause('r', 'row')}", "WHERE d.is_visible = TRUE AND ${liveRoleClause('r', 'row')}"]],
  ['src/pages/api/jobs-feed.ts', [".where(liveRoleClause('roles', 'row'))", 'roleIsLive({ jobStatus: r.jobStatus']],
  ['src/pages/search.astro', ["liveRoleClause('roles', 'row')"]],
  ['src/pages/apply/step-2.astro', ["and(eq(roles.departmentId, selectedDeptId), liveRoleClause('roles', 'row'))"]],
  ['src/pages/careers/[slug].astro', ["ne(roles.id, r.id), liveRoleClause('roles', 'row'))"]],
  ['src/pages/api/forms/submit.ts', [
    "to_jsonb(r)->>'job_status' AS job_status",
    'if (!role || !roleIsLive({ jobStatus: role.job_status, isOpen: role.is_open, applicationDeadline: role.application_deadline, }))',
  ]],
  ['src/pages/f/[slug].astro', [
    "to_jsonb(r)->>'job_status' AS job_status",
    'const recruitmentClosed = !!recruitmentLink && !roleIsLive({ jobStatus: recruitmentLink.job_status, isOpen: recruitmentLink.is_open, applicationDeadline: recruitmentLink.application_deadline, });',
    '{recruitmentClosed && <p class="recruitment-notice" role="status">',
  ]],
  ['src/lib/search-submit.ts', ["? liveRoleClause('r', 'row')", "WHERE ${publicRoleClause('r', 'row')} AND ${changed}"]],
  ['src/lib/referrals.ts', ["WHERE ${liveRoleClause('r', 'row')}"]],
  ['src/pages/api/careers/posting.ts', ['if (!status.publiclyVisible) {', 'stripTraineePayProse(r.about)']],
];

describe('every public surface asks the shared rule', () => {
  for (const [file, calls] of SURFACES) {
    it(file, () => {
      const src = flat(readFileSync(file, 'utf8'));
      for (const call of calls) expect({ file, call, present: src.includes(flat(call)) }).toEqual({ file, call, present: true });
    });
  }

  it('promises no apprentice pay on the level picker of the application', () => {
    // Every apprenticeship is unpaid (src/lib/compensation-text.ts); "earning while learning" said
    // otherwise to every applicant who reached step 2 of /apply.
    const src = readFileSync('src/pages/apply/level.astro', 'utf8');
    const apprentice = src.split('\n').find((l) => l.includes("level: 'Apprentice'")) || '';
    expect(apprentice).toContain('blurb:');
    expect(apprentice).not.toMatch(/\bearn(s|ing)?\b|\bpaid\b|stipend|salary|\bwages?\b/i);
  });

  it('leaves no hand-written copy of the rule on a public page', () => {
    // Admin screens are left alone on purpose (they show every posting, open or not, and say which);
    // everything else under src/pages must go through the builder rather than restate it.
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
          if (p.replace(/\\/g, '/').match(/^src\/pages\/(admin|api\/admin)$/)) continue;
          walk(p);
        } else if (/\.(ts|astro)$/.test(name) && !/\.test\.ts$/.test(name)) files.push(p);
      }
    };
    walk('src/pages');
    const offenders: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      if (/COALESCE\(\s*[\w.()>'-]*job_status[\w'()]*\s*,\s*'PUBLISHED'\s*\)\s*=\s*'PUBLISHED'/.test(src)) offenders.push(f + ': inline status rule');
      if (/eq\(\s*\w+\.isOpen\s*,\s*true\s*\)/.test(src)) offenders.push(f + ': is_open alone');
      if (/\bis_open\s*=\s*(true|TRUE)\b/.test(src)) offenders.push(f + ': is_open alone (SQL)');
    }
    expect(files.length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
