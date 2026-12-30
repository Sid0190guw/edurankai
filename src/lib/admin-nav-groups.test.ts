// src/lib/admin-nav-groups.test.ts — the regrouped admin menu, and the page search built on it.
//
// WHAT THE REGROUP WAS ALLOWED TO CHANGE, AND WHAT IT WAS NOT.
//
// The sidebar was ninety-seven rows at the top level for a super admin: eighty-four loose links and
// thirteen groups, one of them fifty-eight entries long. The owner's words: "a lot of menu are so
// scattered in list is very difficult to access and find for super admin also". The fix is a
// regroup by task, and a regroup is only safe if it moves entries without changing what any of them
// IS. So this file freezes every entry's id, href and section exactly as they stood on main before
// the regroup, and allows exactly two kinds of difference:
//
//   - eight ADDED entries: seven for live pages that no menu reached (the seventh, the HR internship
//     specialisations page, arrived on main with #67), and the hiring deadlines page, new with the
//     hiring clock, behind the same door as the other recruitment pages;
//   - the duplicate 'visvambhara-access' entry collapsed to one (both copies were identical).
//
// Labels may change (they are what a person reads, and several were ambiguous out of context), and
// position may change (that is the point). An id, an href or a section may not: the id is what
// pages pass as activeNav, the href is the link, and the section is the permission. Changing a
// section in a "menu tidy-up" is how a page quietly reaches a role nobody decided should see it.
//
// THE PER-ROLE COUNTS are computed by the sidebar's own rule (navForSectionKeys, a copy of
// AdminLayout.astro's filter) from each built-in role's default sections. They must be what they
// were on main plus the added entries that role can see, and nothing else: a regroup that showed
// any role one link more or one link fewer than before would be a permissions change in disguise.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// No database, by construction: the nav module's imports reach the db module, and nothing here may
// open a connection. The sidebar rule and the search are pure; a test that needs a row is wrong.
vi.mock('@/lib/db', () => ({
  db: {
    execute: () => { throw new Error('admin-nav-groups.test.ts must not query a database'); },
  },
}));

import {
  ADMIN_NAV,
  UNIVERSAL_NAV_IDS,
  FAILSAFE_NAV_IDS,
  failsafeNav,
  flattenNav,
  isNavGroup,
  navForRole,
  navForSectionKeys,
  searchNav,
  type AdminNavEntry,
  type AdminNavGroup,
  type AdminNavItem,
} from '@/lib/admin-nav';
import { defaultSectionKeysForRole } from '@/lib/auth/permissions';

const ROOT = process.cwd();

/** Every entry on main before the regroup: [id, href, section], duplicates removed (there was one). */
const FROZEN: [string, string, string][] = [
  ['dashboard', '/admin', 'dashboard'],
  ['applications', '/admin/applications', 'applications'],
  ['starters', '/admin/applications/intents', 'applications'],
  ['recruitment', '/admin/recruitment', 'applications'],
  ['recruitment-dashboard', '/admin/recruitment/dashboard', 'applications'],
  ['recruitment-referrals', '/admin/recruitment/referrals', 'applications'],
  ['recruitment-talent-pool', '/admin/recruitment/talent-pool', 'applications'],
  ['recruitment-feedback', '/admin/recruitment/feedback', 'applications'],
  ['recruitment-seats', '/admin/recruitment/seats', 'applications'],
  ['recruitment-coverage', '/admin/recruitment/coverage', 'applications'],
  ['recruitment-tools', '/admin/recruitment/tools', 'applications'],
  ['recruitment-bgv', '/admin/hr/bgv', 'hr'],
  ['application-sources', '/admin/application-sources', 'hr'],
  ['talent', '/admin/talent', 'talent'],
  ['talent-opportunities', '/admin/talent/opportunities', 'talent'],
  ['talent-candidates', '/admin/talent/candidates', 'talent'],
  ['talent-sources', '/admin/talent/sources', 'talent'],
  ['talent-selected', '/admin/talent/selected', 'talent_onboarding'],
  ['talent-codes', '/admin/talent/codes', 'talent_onboarding'],
  ['talent-onboarding', '/admin/talent/onboarding', 'talent_onboarding'],
  ['talent-identity', '/admin/talent/identity', 'talent_identity'],
  ['talent-access', '/admin/talent/access', 'talent_access'],
  ['help', '/admin/help', 'messages'],
  ['contact', '/admin/contact', 'messages'],
  ['messages', '/admin/messages', 'dms'],
  ['chat', '/admin/chat', 'discussion'],
  ['offers', '/admin/offers', 'offers'],
  ['offer-verifications', '/admin/offer-verifications', 'offers'],
  ['offer-templates', '/admin/offer/templates', 'offers'],
  ['mail', '/admin/mail', 'settings'],
  ['mail-shared', '/admin/mail/shared', 'settings'],
  ['mail-rules', '/admin/mail/rules', 'settings'],
  ['mail-templates', '/admin/mail/templates', 'settings'],
  ['mail-analytics', '/admin/mail/analytics', 'settings'],
  ['mail-contacts', '/admin/mail/contacts', 'settings'],
  ['mail-lists', '/admin/mail/lists', 'settings'],
  ['mail-campaigns', '/admin/mail/campaigns', 'settings'],
  ['mail-groups', '/admin/mail/groups', 'settings'],
  ['mail-automation', '/admin/mail/automation', 'settings'],
  ['mail-setup', '/admin/mail/setup', 'settings'],
  ['mail-health', '/admin/mail/health', 'settings'],
  ['mail-settings', '/admin/mail/settings', 'settings'],
  ['mail-domains', '/admin/mail/domains', 'settings'],
  ['mail-mailboxes', '/admin/mail/mailboxes', 'settings'],
  ['mail-access', '/admin/mail/access', 'settings'],
  ['mail-tenants', '/admin/mail/tenants', 'settings'],
  ['mail-billing', '/admin/mail/billing', 'settings'],
  ['mail-api', '/admin/mail/api', 'settings'],
  ['mail-webhooks', '/admin/mail/webhooks', 'settings'],
  ['mail-integrations', '/admin/mail/integrations', 'settings'],
  ['mail-event-bus', '/admin/mail/event-bus', 'settings'],
  ['mail-continuity', '/admin/mail/continuity', 'settings'],
  ['mail-performance', '/admin/mail/performance', 'settings'],
  ['mail-gov', '/admin/mail/enterprise', 'settings'],
  ['mail-gov-audit', '/admin/mail/enterprise/audit', 'audit'],
  ['mail-gov-sec', '/admin/mail/enterprise/security', 'settings'],
  ['mail-gov-ret', '/admin/mail/enterprise/retention', 'settings'],
  ['mail-gov-data', '/admin/mail/enterprise/data', 'settings'],
  ['mail-gov-holds', '/admin/mail/enterprise/holds', 'settings'],
  ['org-graph', '/admin/org/graph', 'employees'],
  ['hr-reports', '/admin/hr/reports', 'attendance'],
  ['threads', '/admin/threads', 'dms'],
  ['infra', '/admin/infra', 'settings'],
  ['study-abroad', '/admin/study-abroad', 'settings'],
  ['study-abroad-consultants', '/admin/study-abroad/consultants', 'settings'],
  ['notifications-setup', '/admin/notifications-setup', 'settings'],
  ['visvambhara-access', '/admin/visvambhara-access', 'settings'],
  ['fee-waivers', '/admin/fee-waivers', 'finance'],
  ['fee-waiver-coupons', '/admin/fee-waiver-coupons', 'finance'],
  ['intl-payments', '/admin/intl-payments', 'finance'],
  ['hr', '/admin/hr', 'hr'],
  ['hr-employees', '/admin/hr/employees', 'employees'],
  ['horizon-records', '/admin/horizon', 'employees'],
  ['horizon-interpretation', '/admin/horizon/interpretation', 'employees'],
  ['horizon-integration', '/admin/horizon/integration', 'settings'],
  ['hr-signals', '/admin/hr/signals', 'hr'],
  ['hr-sign-in-help', '/admin/hr/sign-in-help', 'hr'],
  ['hr-onboarding', '/admin/hr/onboarding', 'employees'],
  ['hr-onboarding-journey', '/admin/hr/onboarding/journey', 'employees'],
  ['hr-requisitions', '/admin/hr/requisitions', 'hr'],
  ['hr-role-compare', '/admin/hr/role-compare', 'hr'],
  ['hr-operating-model', '/admin/hr/operating-model', 'hr'],
  ['hr-operating-tools', '/admin/hr/operating-tools', 'hr'],
  ['hr-bgv', '/admin/hr/bgv', 'hr'],
  ['hr-classification', '/admin/hr/classification', 'hr'],
  ['hr-warnings', '/admin/hr/warnings', 'hr'],
  ['hr-flags', '/admin/hr/flags', 'hr'],
  ['hr-portals', '/admin/hr/portals', 'hr'],
  ['hr-contracts', '/admin/hr/contracts', 'hr'],
  ['hr-probation', '/admin/hr/contracts/probation', 'hr'],
  ['hr-transfers', '/admin/hr/transfers', 'hr'],
  ['hr-promotions', '/admin/hr/promotions', 'hr'],
  ['hr-id-cards', '/admin/hr/id-cards', 'hr'],
  ['hr-completions', '/admin/hr/completions', 'hr'],
  ['hr-separations', '/admin/hr/separation', 'hr'],
  ['hr-settlement', '/admin/hr/separation/settlement', 'hr'],
  ['hr-documents', '/admin/hr/documents', 'hr'],
  ['hr-leave', '/admin/hr/leave', 'leave'],
  ['hr-attendance', '/admin/hr/attendance', 'attendance'],
  ['hr-holidays', '/admin/hr/holidays', 'attendance'],
  ['hr-attendance-reports', '/admin/hr/attendance/reports', 'attendance'],
  ['hr-payroll', '/admin/hr/payroll', 'payroll'],
  ['hr-loans', '/admin/hr/payroll/loans', 'payroll'],
  ['hr-bonuses', '/admin/hr/payroll/bonuses', 'payroll'],
  ['hr-pay-reports', '/admin/hr/payroll/reports', 'payroll'],
  ['hr-benefits', '/admin/hr/benefits', 'hr'],
  ['hr-benefit-elections', '/admin/hr/benefits/enrolments', 'hr'],
  ['hr-training', '/admin/hr/training', 'training'],
  ['hr-perf-cycles', '/admin/hr/performance/cycles', 'hr'],
  ['hr-skills', '/admin/hr/performance/skills', 'hr'],
  ['hr-learning', '/admin/hr/performance/learning', 'hr'],
  ['hr-feedback', '/admin/hr/performance/feedback', 'hr'],
  ['hr-intelligence', '/admin/hr/intelligence', 'hr'],
  ['hr-fusion', '/admin/hr/fusion', 'hr'],
  ['helpdesk', '/admin/helpdesk', 'helpdesk'],
  ['helpdesk-knowledge', '/admin/helpdesk/knowledge', 'helpdesk'],
  ['assets', '/admin/assets', 'assets'],
  ['announcements', '/admin/announcements', 'hr'],
  ['recognition', '/admin/announcements/recognition', 'hr'],
  ['projects', '/admin/projects', 'projects'],
  ['projects-roadmap', '/admin/projects/roadmap', 'projects'],
  ['workforce-analytics', '/admin/analytics/workforce', 'hr'],
  ['domain-dashboards', '/admin/analytics/domains/executive', 'hr'],
  ['hr-support', '/admin/hr-support', 'messages'],
  ['submissions', '/admin/submissions', 'hr'],
  ['appeals', '/admin/appeals', 'applications'],
  ['certificates', '/admin/certificates', 'training'],
  ['campus-ambassadors', '/admin/campus-ambassadors', 'hr'],
  ['finance', '/admin/finance', 'finance'],
  ['procurement', '/admin/procurement', 'finance'],
  ['procurement-vendors', '/admin/procurement/vendors', 'finance'],
  ['invoices', '/admin/finance/invoices', 'finance'],
  ['invoice-settings', '/admin/finance/invoices/settings', 'finance'],
  ['samarth', '/admin/samarth', 'samarth'],
  ['samarth-applications', '/admin/samarth/applications', 'samarth'],
  ['samarth-engagements', '/admin/samarth/engagements', 'samarth'],
  ['samarth-fees', '/admin/samarth/fees', 'samarth'],
  ['samarth-partners', '/admin/samarth/partners', 'samarth'],
  ['samarth-x', '/admin/samarth/x', 'samarth_x'],
  ['samarth-events', '/admin/samarth/events', 'samarth'],
  ['samarth-positions', '/admin/samarth/positions', 'samarth'],
  ['partnerships', '/admin/partnerships', 'settings'],
  ['profiles', '/admin/profiles', 'users'],
  ['resumes', '/admin/resumes', 'applications'],
  ['appsettings', '/admin/app-settings', 'settings'],
  ['flags', '/admin/feature-flags', 'settings'],
  ['credits', '/admin/credits', 'finance'],
  ['interviews', '/admin/interviews', 'interviews'],
  ['manual-interviews', '/admin/interviews/manual', 'interviews_manual'],
  ['ai-interviews', '/admin/interviews/ai', 'interviews_ai'],
  ['ai-interview-templates', '/admin/ai-interview-templates', 'interviews_ai'],
  ['tests', '/admin/tests', 'tests'],
  ['test-attempts', '/admin/tests/attempts', 'tests_proctoring'],
  ['identity-verifications', '/admin/identity-verifications', 'tests_proctoring'],
  ['aquintutor-overview', '/admin/aquintutor', 'lms'],
  ['aquintutor-courses', '/admin/aquintutor/courses', 'lms'],
  ['aquintutor-teaching', '/aquintutor/admin/lms', 'lms'],
  ['schools', '/admin/schools', 'lms'],
  ['courses', '/admin/courses', 'lms'],
  ['courses-external', '/admin/courses/external', 'lms'],
  ['paths', '/admin/paths', 'lms'],
  ['instructors', '/admin/instructors', 'lms'],
  ['aquintutor-partners', '/aquintutor/admin/partners', 'lms'],
  ['aquintutor-command', '/aquintutor/admin', 'settings'],
  ['aquintutor-bootstrap', '/admin/aquintutor-bootstrap', 'settings'],
  ['deployment-check', '/admin/deployment-check', 'settings'],
  ['custom-offer', '/admin/offer/blank', 'custom_offer'],
  ['hei-dashboard', '/admin/hei', 'hei_findings'],
  ['roles', '/admin/roles', 'roles'],
  ['role-divisions', '/admin/roles/divisions', 'roles'],
  ['role-intelligence', '/admin/roles/intelligence', 'roles'],
  ['talent-pipeline', '/admin/talent/pipeline', 'roles'],
  ['team-roles', '/admin/team/roles', 'team_roles'],
  ['departments', '/admin/departments', 'departments'],
  ['org-structure', '/admin/org/structure', 'departments'],
  ['events', '/admin/events', 'events'],
  ['forms', '/admin/forms', 'content'],
  ['products', '/admin/products', 'products'],
  ['visvambhara-public', '/products/visvambhara', 'products'],
  ['akasha-q-public', '/products/akasha-q', 'products'],
  ['content', '/admin/content', 'content'],
  ['mentors', '/admin/mentors', 'content'],
  ['knowledge', '/admin/knowledge', 'lms'],
  ['assessments', '/admin/assessments', 'lms'],
  ['tutor', '/admin/tutor', 'audit'],
  ['admissions', '/admin/admissions', 'applications'],
  ['enrolment', '/admin/enrolment', 'applications'],
  ['billing', '/admin/billing', 'finance'],
  ['schedule', '/admin/schedule', 'lms'],
  ['credentials', '/admin/credentials', 'audit'],
  ['credential-transfer', '/admin/credential-transfer', 'audit'],
  ['proctoring', '/admin/proctoring', 'tests_proctoring'],
  ['search', '/admin/search', 'audit'],
  ['learning-analytics', '/admin/learning-analytics', 'audit'],
  ['user-settings', '/admin/user-settings', 'audit'],
  ['xp-config', '/admin/xp-config', 'audit'],
  ['notification-log', '/admin/notification-log', 'audit'],
  ['community-moderation', '/admin/community-moderation', 'discussion'],
  ['moderation-live', '/admin/moderation-live', 'discussion'],
  ['moderation', '/admin/moderation', 'discussion'],
  ['campus', '/admin/campus', 'settings'],
  ['animations', '/admin/animations', 'lms'],
  ['vod', '/admin/vod', 'lms'],
  ['i18n', '/admin/i18n', 'content'],
  ['accessibility', '/admin/accessibility', 'content'],
  ['learning', '/admin/learning', 'audit'],
  ['render-policy', '/admin/render-policy', 'settings'],
  ['offline', '/admin/offline', 'audit'],
  ['sync', '/admin/sync', 'audit'],
  ['rbac', '/admin/rbac', 'team_roles'],
  ['observability', '/admin/observability', 'settings'],
  ['jobs', '/admin/jobs', 'settings'],
  ['hardening', '/admin/hardening', 'settings'],
  ['ops', '/admin/ops', 'settings'],
  ['backup', '/admin/backup', 'settings'],
  ['users', '/admin/users', 'users'],
  ['analytics', '/admin/analytics', 'audit'],
  ['activity', '/admin/activity', 'audit'],
  ['audit', '/admin/audit', 'audit'],
  ['audit-chat', '/admin/audit/chat', 'audit'],
  ['wellness', '/admin/wellness', 'audit'],
  ['notifications', '/admin/notifications', 'dashboard'],
  ['settings', '/admin/settings', 'settings'],
  ['settings-permissions', '/admin/settings/permissions', 'settings'],
  ['settings-face', '/admin/settings/face', 'settings'],
  ['sections', '/admin/sections', 'settings'],
  ['lti', '/admin/lti', 'settings'],
  ['sos', '/admin/sos', 'settings'],
  ['paid-stuck', '/admin/paid-stuck', 'settings'],
  ['diagnostics', '/admin/diagnostics', 'settings'],
];

/** The entries added since the freeze, and nothing else. Each is a live page that no menu reached. */
const ADDED: [string, string, string][] = [
  ['hr-reconciliation', '/admin/hr/reconciliation', 'hr'],
  ['hr-internships', '/admin/hr/internships', 'hr'],
  ['hr-leave-workflow', '/admin/hr/leave/workflow', 'leave'],
  ['hr-pay-components', '/admin/hr/payroll/components', 'payroll'],
  ['hr-expense-claims', '/admin/hr/payroll/claims', 'payroll'],
  ['setup', '/admin/setup', 'settings'],
  ['recruitment-specialisations', '/admin/recruitment/specialisations', 'applications'],
  ['recruitment-deadlines', '/admin/recruitment/deadlines', 'applications'],
  ['hr-absence-switch', '/admin/hr/attendance/absence-switch', 'attendance'],
  ['mail-log', '/admin/mail/log', 'settings'],
];

/** The built-in roles, in the order permissions.ts lists their default sections. */
const ROLES = [
  'super_admin', 'hr', 'hr_staff', 'recruiter', 'reviewer', 'department_head',
  'marketing', 'editor', 'applicant', 'partner', 'teacher', 'technical_moderator',
];

/** Links each role saw on main (deduplicated), and sees now. Measured, then pinned. */
const LINKS_BEFORE: Record<string, number> = {
  super_admin: 230, hr: 123, recruiter: 42, reviewer: 29, department_head: 33, marketing: 12, editor: 27,
  hr_staff: 3, applicant: 3, partner: 3, teacher: 3, technical_moderator: 3,
};
const LINKS_AFTER: Record<string, number> = {
  super_admin: 240, hr: 131, recruiter: 44, reviewer: 31, department_head: 35, marketing: 12, editor: 27,
  hr_staff: 3, applicant: 3, partner: 3, teacher: 3, technical_moderator: 3,
};
/** Top-level rows after the regroup (main had 97 / 44 / 26 / 14 / 20 / 11 / 18 for the first seven). */
const TOP_LEVEL_AFTER: Record<string, number> = {
  super_admin: 17, hr: 14, recruiter: 8, reviewer: 7, department_head: 8, marketing: 5, editor: 6,
  hr_staff: 3, applicant: 3, partner: 3, teacher: 3, technical_moderator: 3,
};

const flat = flattenNav(ADMIN_NAV);
const byId = new Map(flat.map((i) => [i.id, i]));

function visibleUnderRule(id: string, section: string, keys: Set<string> | null): boolean {
  if (keys === null) return true;
  if (UNIVERSAL_NAV_IDS.has(id)) return true;
  return keys.has(section);
}

describe('the catalogue moved, and nothing in it changed', () => {
  it('every id is unique', () => {
    const ids = flat.map((i) => i.id);
    const dupes = ids.filter((id, n) => ids.indexOf(id) !== n);
    expect(dupes).toEqual([]);
  });

  it('every entry that existed on main still exists with the same href and section', () => {
    const changed: string[] = [];
    for (const [id, href, section] of FROZEN) {
      const now = byId.get(id);
      if (!now) { changed.push(id + ': missing'); continue; }
      if (now.href !== href) changed.push(id + ': href ' + href + ' is now ' + now.href);
      if (now.section !== section) changed.push(id + ': section ' + section + ' is now ' + now.section);
    }
    expect(changed).toEqual([]);
  });

  it('the only new entries are the ten added on purpose, with the sections their doors ask for', () => {
    const frozenIds = new Set(FROZEN.map((r) => r[0]));
    const extra = flat.filter((i) => !frozenIds.has(i.id)).map((i) => [i.id, i.href, i.section]);
    expect(extra.sort()).toEqual([...ADDED].sort());
    expect(flat.length).toBe(FROZEN.length + ADDED.length);
  });

  it('the research access desk is listed once, and /admin/hr/bgv is still listed twice on purpose', () => {
    expect(flat.filter((i) => i.href === '/admin/visvambhara-access').map((i) => i.id)).toEqual(['visvambhara-access']);
    expect(flat.filter((i) => i.href === '/admin/hr/bgv').map((i) => i.id).sort()).toEqual(['hr-bgv', 'recruitment-bgv']);
  });

  it('the HR internship specialisations page sits beside the seats page, behind the same door', () => {
    const ids = flat.map((i) => i.id);
    expect(ids.indexOf('recruitment-specialisations')).toBe(ids.indexOf('recruitment-seats') + 1);
    expect(byId.get('recruitment-specialisations')!.section).toBe(byId.get('recruitment-seats')!.section);
  });
});

describe('who sees what is exactly what it was, plus the added pages', () => {
  for (const role of ROLES) {
    it(role, () => {
      const keys = defaultSectionKeysForRole(role);
      const visible = navForSectionKeys(ADMIN_NAV, keys);
      const links = flattenNav(visible).map((i) => i.id);

      const before = FROZEN.filter(([id, , s]) => visibleUnderRule(id, s, keys)).map((r) => r[0]);
      const added = ADDED.filter(([id, , s]) => visibleUnderRule(id, s, keys)).map((r) => r[0]);
      expect(before.length, role + ' before').toBe(LINKS_BEFORE[role]);
      expect([...links].sort(), role + ' links').toEqual([...before, ...added].sort());
      expect(links.length, role + ' after').toBe(LINKS_AFTER[role]);
      expect(visible.length, role + ' top-level rows').toBe(TOP_LEVEL_AFTER[role]);
    });
  }

  it('for every built-in role, the permission-vocabulary filter offers the same links', () => {
    // navForRole() is what /admin/access-preview shows; navForSectionKeys() is what the sidebar
    // renders. A role previewed one way and shown another would make the preview a lie.
    for (const role of ROLES) {
      const preview = flattenNav(navForRole(role)).map((i) => i.id).sort();
      const sidebar = flattenNav(navForSectionKeys(ADMIN_NAV, defaultSectionKeysForRole(role))).map((i) => i.id).sort();
      expect(preview, role).toEqual(sidebar);
    }
  });

  it('only super_admin gains Platform setup; hr gains the five HR pages', () => {
    const hr = flattenNav(navForSectionKeys(ADMIN_NAV, defaultSectionKeysForRole('hr'))).map((i) => i.id);
    for (const id of ['hr-reconciliation', 'hr-internships', 'hr-leave-workflow', 'hr-pay-components', 'hr-expense-claims']) {
      expect(hr, id).toContain(id);
    }
    expect(hr).not.toContain('setup');
    for (const role of ROLES.filter((r) => r !== 'super_admin')) {
      const ids = flattenNav(navForSectionKeys(ADMIN_NAV, defaultSectionKeysForRole(role))).map((i) => i.id);
      expect(ids, role).not.toContain('setup');
    }
  });
});

describe('the shape of the menu', () => {
  it('Dashboard and Notifications stand alone at the top; everything else is in a group', () => {
    expect(isNavGroup(ADMIN_NAV[0])).toBe(false);
    expect((ADMIN_NAV[0] as AdminNavItem).id).toBe('dashboard');
    expect(isNavGroup(ADMIN_NAV[1])).toBe(false);
    expect((ADMIN_NAV[1] as AdminNavItem).id).toBe('notifications');
    expect(ADMIN_NAV.slice(2).every((e) => isNavGroup(e))).toBe(true);
    // failsafeNav() finds them by looking at the top level only.
    expect(failsafeNav().map((e) => (e as AdminNavItem).id)).toEqual([...FAILSAFE_NAV_IDS]);
  });

  it('fifteen task groups, HR work first, labels unique, none longer than 28', () => {
    const groups = ADMIN_NAV.filter(isNavGroup) as AdminNavGroup[];
    expect(groups.map((g) => g.label)).toEqual([
      'Recruitment', 'Jobs and postings', 'Interviews and tests', 'Offers and joining', 'People',
      'Time, leave and pay', 'Performance and insight', 'Workplace', 'Communication', 'Finance',
      'Learning', 'Programmes and website', 'Access and audit', 'Mail administration', 'System',
    ]);
    const labels = groups.map((g) => g.label.toLowerCase());
    expect(new Set(labels).size).toBe(labels.length);
    const ids = groups.map((g) => g.groupId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const g of groups) {
      expect(g.children.length, g.label).toBeGreaterThan(0);
      expect(g.children.length, g.label).toBeLessThanOrEqual(28);
    }
  });

  it('every icon is one the admin stylesheet draws', () => {
    const css = readFileSync(join(ROOT, 'src', 'styles', 'admin.css'), 'utf8');
    const drawn = new Set([...css.matchAll(/\.admin-nav-icon\[data-icon="([^"]+)"\]/g)].map((m) => m[1]));
    expect(drawn.size).toBeGreaterThan(10);
    const used: string[] = [];
    for (const e of ADMIN_NAV) {
      used.push(e.icon);
      if (isNavGroup(e)) for (const c of e.children) used.push(c.icon);
    }
    expect(used.filter((icon) => !drawn.has(icon))).toEqual([]);
  });

  it('the SAMARTH entries stay one block, in their order', () => {
    const ids = flat.map((i) => i.id);
    const samarth = ids.filter((id) => id.startsWith('samarth'));
    const first = ids.indexOf(samarth[0]);
    expect(ids.slice(first, first + samarth.length)).toEqual(samarth);
    // The order main had them in. Another change inserts an entry inside this block, so it is kept
    // whole and unreordered here to leave that change a one-line merge.
    expect(samarth).toEqual(FROZEN.map((r) => r[0]).filter((id) => id.startsWith('samarth')));
    expect(samarth.length).toBe(8);
  });
});

describe('navForSectionKeys is the sidebar rule', () => {
  it('null (super_admin) returns the whole catalogue', () => {
    expect(navForSectionKeys(ADMIN_NAV, null)).toEqual(ADMIN_NAV);
  });

  it('an empty set leaves only the universal entries, and drops every empty group', () => {
    const visible = navForSectionKeys(ADMIN_NAV, new Set());
    expect(flattenNav(visible).map((i) => i.id).sort()).toEqual([...UNIVERSAL_NAV_IDS].sort());
    for (const e of visible) if (isNavGroup(e)) expect(e.children.length).toBeGreaterThan(0);
  });

  it('anything that is not a Set and not null is read as nothing granted', () => {
    const visible = navForSectionKeys(ADMIN_NAV, ['settings', 'hr'] as unknown as Set<string>);
    expect(flattenNav(visible).map((i) => i.id).sort()).toEqual([...UNIVERSAL_NAV_IDS].sort());
  });

  it('hides an entry with no section from a restricted reader', () => {
    const nav: AdminNavEntry[] = [
      { id: 'x', label: 'X', href: '/admin/x', icon: 'grid', section: '' as string },
      { id: 'dashboard', label: 'Dashboard', href: '/admin', icon: 'home', section: 'dashboard' },
    ];
    expect(navForSectionKeys(nav, new Set(['hr'])).map((e) => (e as AdminNavItem).id)).toEqual(['dashboard']);
  });

  it('is the same rule the layout applies, which it copies (a drift guard on AdminLayout.astro)', () => {
    // If one of these lines changes, navForSectionKeys must change with it, or the palette and the
    // sidebar will disagree about what a person may be shown.
    const layout = readFileSync(join(ROOT, 'src', 'layouts', 'AdminLayout.astro'), 'utf8');
    expect(layout).toMatch(/const UNIVERSAL_NAV = new Set\(\['dashboard', 'mail', 'notifications'\]\)/);
    expect(layout).toMatch(/if \(allowedKeys === null\) return true;/);
    expect(layout).toMatch(/if \(UNIVERSAL_NAV\.has\(id\)\) return true;/);
    expect(layout).toMatch(/if \(!key\) return false;/);
    expect(layout).toMatch(/return allowedKeys\.has\(key\);/);
    expect(layout).toMatch(/return children\.length \? \{ \.\.\.entry, children \} : null;/);
    expect([...UNIVERSAL_NAV_IDS].sort()).toEqual(['dashboard', 'mail', 'notifications']);
  });
});

describe('searchNav', () => {
  const everything = navForSectionKeys(ADMIN_NAV, null);

  it("'leave' finds Leave first", () => {
    const hits = searchNav(everything, 'leave');
    expect(hits[0]).toEqual({ label: 'Leave', group: 'Time, leave and pay', href: '/admin/hr/leave' });
    expect(hits.map((h) => h.href)).toContain('/admin/hr/leave/workflow');
  });

  it("'onboard' finds the onboarding entries", () => {
    const hrefs = searchNav(everything, 'onboard', 20).map((h) => h.href);
    for (const href of ['/admin/talent/codes', '/admin/talent/onboarding', '/admin/hr/onboarding/journey']) {
      expect(hrefs, href).toContain(href);
    }
  });

  it('a permission set without settings returns no settings pages', () => {
    const hr = navForSectionKeys(ADMIN_NAV, defaultSectionKeysForRole('hr'));
    expect(defaultSectionKeysForRole('hr')!.has('settings')).toBe(false);
    for (const q of ['settings', 'setup', 'mail', 'system', 'flags', 'backup', 'research']) {
      for (const hit of searchNav(hr, q, 50)) {
        const entry = flat.find((i) => i.href === hit.href)!;
        if (UNIVERSAL_NAV_IDS.has(entry.id)) continue; // shown to everyone by the sidebar too
        expect(entry.section, q + ' offered ' + hit.href).not.toBe('settings');
      }
    }
    // And the same search for super_admin does find them, so the line above is not vacuous.
    expect(searchNav(everything, 'settings', 50).some((h) => flat.find((i) => i.href === h.href)!.section === 'settings')).toBe(true);
  });

  it('offers a page listed twice only once', () => {
    const hits = searchNav(everything, 'background verification', 20);
    expect(hits.filter((h) => h.href === '/admin/hr/bgv').length).toBe(1);
  });

  it('ranks a label that starts with the query above a word match above a group match above a substring', () => {
    const nav: AdminNavEntry[] = [
      { id: 'd', label: 'Unleavened', href: '/d', icon: 'grid', section: 's' },
      { groupId: 'g', label: 'Leave and time', icon: 'grid', children: [
        { id: 'c', label: 'Holidays', href: '/c', icon: 'grid', section: 's' },
      ] },
      { id: 'b', label: 'Annual leave', href: '/b', icon: 'grid', section: 's' },
      { id: 'a', label: 'Leaver interviews', href: '/a', icon: 'grid', section: 's' },
    ];
    expect(searchNav(nav, 'leave').map((h) => h.href)).toEqual(['/a', '/b', '/c', '/d']);
  });

  it('needs every word typed, matches words across label and group, and folds accents', () => {
    expect(searchNav(everything, 'pay comp').map((h) => h.href)).toContain('/admin/hr/payroll/components');
    expect(searchNav(everything, 'leave zzzz')).toEqual([]);
    expect(searchNav(everything, 'visvambhara').map((h) => h.href)).toContain('/products/visvambhara');
  });

  it('returns label, group and href only, at most `limit`, and nothing for an empty query', () => {
    const hits = searchNav(everything, 'mail', 5);
    expect(hits.length).toBe(5);
    for (const h of hits) expect(Object.keys(h).sort()).toEqual(['group', 'href', 'label']);
    expect(searchNav(everything, '   ')).toEqual([]);
    expect(searchNav(everything, '%_')).toEqual([]);
  });
});
