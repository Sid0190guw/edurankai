// src/lib/admin-nav.ts — the admin sidebar, generated from the permissions a person actually holds.
//
// WHY THIS EXISTS. Until now the sidebar lived in the frontmatter of src/layouts/AdminLayout.astro as
// two hand-maintained lists: `navStructure` (what the menu contains) and `NAV_SECTION` (which section
// key each entry is gated by). Three things follow from that shape, and all three have already cost
// something here:
//
//   1. A new admin page needs an entry in BOTH lists. Forget the second and the entry fails closed —
//      invisible to every restricted admin, visible to super admins, so nobody notices for months.
//      Twenty-nine entries are in exactly that state today, including Mail configuration, fee
//      waivers, BGV and the whole Study Abroad queue.
//   2. Navigation could not follow the permission registry. The sidebar resolved through
//      getViewableSectionKeys() alone, which reads role_permissions and NOTHING else — so the section
//      matrix in /admin/team/roles produced links, but a permission granted through the registry's own
//      grants table (role_permission_grants, src/lib/auth/registry.ts) produced none, and no surface
//      could say why.
//   3. Nothing outside the layout can answer "what would this role see?" — an .astro file exports a
//      component, not its consts. /admin/access-preview had to READ THE LAYOUT'S SOURCE TEXT with
//      regular expressions (src/lib/admin-nav-parse.ts) to answer that question at all.
//
// This module is the one implementation. The catalogue below is the sidebar; every entry names the
// section key from src/lib/admin-sections.ts that gates it, so "unmapped" is a type error rather than
// a silent hole. buildAdminNav() answers for a PERSON (through resolvePermissions, so a custom role
// works with no deploy); navForPermissions() answers for a SET OF PERMISSIONS, which is how
// /admin/access-preview asks about a role with no session. Both walk the same tree with the same test.
//
// IT FAILS CLOSED, in three separate ways, because a sidebar is a disclosure even when every page
// behind it is locked — the link alone reveals what exists and who works on what:
//   - an entry whose section key is missing or not in the registry is hidden from anyone restricted;
//   - a group left with no visible children is dropped entirely, rather than rendering an expandable
//     heading that opens onto nothing;
//   - any failure — no session, a degraded resolve, a thrown query — returns ONLY the universal
//     entries (Dashboard, Notifications). Never the full tree. A menu that opens up when the database
//     blinks is the same mistake as a gate that does.
//
// THE MENU IS NOT THE LOCK. Hiding a link does not protect the page behind it; middleware.ts and the
// page's own canAccessSection() do that. This module decides what is OFFERED. Read it that way.
import { ALL_ADMIN_SECTION_KEYS } from '@/lib/admin-sections';
import { defaultSectionKeysForRole } from '@/lib/auth/permissions';
import { resolvePermissions, permissionsForRole, WILDCARD } from '@/lib/auth/registry';
import { logEvent } from '@/lib/logger';

// Declared before anything that uses them: `const` is not hoisted, and a handler reaching a later
// declaration has taken pages down on this project.
const reason = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');

// ---------------------------------------------------------------------------------------------
// Types. Deliberately the SAME shape AdminLayout already renders (id/label/href/icon/badge for an
// item, groupId/label/icon/children for a group), so swapping the layout over is a deletion and an
// import — not a rewrite of the JSX underneath it.
// ---------------------------------------------------------------------------------------------

export interface AdminNavItem {
  /** Matches the layout's `activeNav` prop, so highlighting keeps working unchanged. */
  id: string;
  label: string;
  href: string;
  /** Icon name resolved by the sidebar's CSS (`data-icon`), not an emoji and not an inline SVG here. */
  icon: string;
  /**
   * The section key from src/lib/admin-sections.ts that gates this entry. REQUIRED — that is the
   * whole point. The entry is offered when the person holds `<section>.view`.
   */
  section: string;
  badge?: number;
}

export interface AdminNavGroup {
  groupId: string;
  label: string;
  icon: string;
  children: AdminNavItem[];
}

export type AdminNavEntry = AdminNavItem | AdminNavGroup;

export function isNavGroup(entry: AdminNavEntry): entry is AdminNavGroup {
  return (entry as AdminNavGroup)?.groupId !== undefined;
}

/** True when the currently-open page is one of this group's children — the layout opens it. */
export function isNavGroupActive(group: AdminNavGroup, activeId: string): boolean {
  return (group?.children || []).some((c) => c.id === activeId);
}

// ---------------------------------------------------------------------------------------------
// Universal entries
// ---------------------------------------------------------------------------------------------

/**
 * Entries every signed-in admin keeps regardless of what they hold. Mirrors the layout's existing
 * UNIVERSAL_NAV exactly, `mail` included.
 *
 * WORTH A DECISION, NOT A SILENT CARRY-OVER: `mail` being universal means every admin who can open
 * this console sees the shared inbox link, whatever their role. That is today's behaviour and this
 * module reproduces it rather than changing access as a side effect of a refactor. If the inbox
 * should be gated on `settings` like the rest of the mail screens, remove it from this set — one
 * line, and every surface that asks this module agrees immediately.
 */
export const UNIVERSAL_NAV_IDS: ReadonlySet<string> = new Set(['dashboard', 'mail', 'notifications']);

/**
 * What is left when the answer cannot be computed. NARROWER than UNIVERSAL_NAV_IDS on purpose: the
 * shared mail inbox is not something to hand out on a failure path, and a person who genuinely holds
 * it loses one link for the length of an outage.
 */
export const FAILSAFE_NAV_IDS: readonly string[] = ['dashboard', 'notifications'];

// ---------------------------------------------------------------------------------------------
// THE CATALOGUE — the sidebar itself.
//
// Order, labels, hrefs, icons and grouping are copied verbatim from AdminLayout.astro's navStructure
// so that a super admin gets a byte-identical menu. The one addition is `section` on every entry.
//
// Where AdminLayout's NAV_SECTION already mapped an id, that mapping is reproduced exactly (including
// the two duplicate keys in that object literal, where the LAST one wins: `billing` resolves to
// 'finance', not 'applications'). Where it did not, the section is marked NEWLY MAPPED with the
// reason. Those are the only entries whose visibility changes, they change for restricted roles only,
// and every one of them is listed in the module's handover notes.
//
// 'settings' is this codebase's established key for platform-operator surfaces — infra, observability,
// background jobs, hardening, backup and diagnostics are all already gated on it, and no built-in role
// but super_admin holds it. Newly-mapped operator screens use it for the same reason, which keeps them
// exactly as hidden as they are today while making the gate explicit and grantable.
// ---------------------------------------------------------------------------------------------

export const ADMIN_NAV: AdminNavEntry[] = [
  { id: 'dashboard', label: 'Dashboard', href: '/admin', icon: 'home', section: 'dashboard' },
  { id: 'applications', label: 'Applications', href: '/admin/applications', icon: 'inbox', section: 'applications' },
  // NEWLY MAPPED. /admin/applications/intents is a sub-page of the applications pipeline and
  // middleware.ts already gates it on 'applications' by longest-prefix match — so anyone who can open
  // it by URL now sees the link too, instead of the menu disagreeing with the lock.
  { id: 'starters', label: 'Everyone who started', href: '/admin/applications/intents', icon: 'inbox', section: 'applications' },
  // RECRUITMENT — the parts of hiring that sit AROUND the pipeline: who your people recommend, who
  // you said no to and should call back, and what the interview panel actually thought.
  //
  // ALL GATED ON THE 'applications' SECTION, which tracks the capabilities the pages themselves ask
  // for: /admin/recruitment and the talent pool ask can(applications.view), the feedback console asks
  // can(applications.score), and the referral console additionally asks can(referrals.view) — granted
  // to exactly the roles holding applications.view. So every account offered one of these links can
  // open it, and nobody a page would refuse is shown one.
  //
  // WHY NOT A NEW `recruitment` SECTION KEY: it would create a checkbox in /admin/team/roles that
  // nothing enforces, and — because a section nobody has been granted is a section nobody holds — it
  // would hide these pages from every restricted admin on the day they shipped.
  {
    groupId: 'recruitment-group',
    label: 'Recruitment',
    icon: 'users',
    children: [
      { id: 'recruitment', label: 'Overview', href: '/admin/recruitment', icon: 'grid', section: 'applications' },
      // THE NUMBERS, AND NOTHING COULD REACH THEM. /admin/recruitment/dashboard is 342 lines that
      // answer "what is the state of hiring" — postings by status, applications by status, by
      // department, by division, by career level, each one saying whether it could be read. No
      // sidebar entry and no link from any reachable page, so the only way in was to type the URL.
      // Same section as its siblings: the page asks can(applications.view) in its own frontmatter,
      // so the menu and the lock agree.
      { id: 'recruitment-dashboard', label: 'Hiring dashboard', href: '/admin/recruitment/dashboard', icon: 'bar-chart-2', section: 'applications' },
      { id: 'recruitment-referrals', label: 'Referral programme', href: '/admin/recruitment/referrals', icon: 'users', section: 'applications' },
      { id: 'recruitment-talent-pool', label: 'Talent pool', href: '/admin/recruitment/talent-pool', icon: 'inbox', section: 'applications' },
      { id: 'recruitment-feedback', label: 'Interview feedback', href: '/admin/recruitment/feedback', icon: 'message-circle', section: 'applications' },
      // THE RECRUITMENT RULES (src/lib/recruitment/): every role's seats and its publication check,
      // what each role records about its work, and the rule checks for a single candidate. Same
      // section as their siblings: each page asks can(applications.view) in its own frontmatter, so
      // the menu and the lock agree. All three read; none of them writes.
      { id: 'recruitment-seats', label: 'Seats and publication', href: '/admin/recruitment/seats', icon: 'grid', section: 'applications' },
      { id: 'recruitment-coverage', label: 'Role coverage', href: '/admin/recruitment/coverage', icon: 'chart', section: 'applications' },
      { id: 'recruitment-tools', label: 'Recruitment tools', href: '/admin/recruitment/tools', icon: 'check-circle', section: 'applications' },
      // BGV already existed at this URL and is one of the entries this module's header describes as
      // missing from the layout's hand-maintained list — reachable only by typing the URL.
      { id: 'recruitment-bgv', label: 'Background verification', href: '/admin/hr/bgv', icon: 'shield', section: 'hr' },
      // WHERE CANDIDATES CAME FROM. /admin/application-sources was orphaned — no sidebar entry and no
      // link from any reachable page, so the only way in was to type the URL.
      //
      // 'hr' AND NOT 'applications', WHICH IS THE OBVIOUS-LOOKING CHOICE AND WOULD BE WIDER THAN THE
      // LOCK. The page's own gate is can(user, 'roles.edit'), held by super_admin, hr and
      // department_head. The 'applications' section is held by hr, recruiter, reviewer AND
      // department_head, and the 'roles' section by hr, recruiter and department_head — either would
      // put this link in a recruiter's sidebar and bounce them to /admin on click. 'hr' is held below
      // super_admin by `hr` alone, and `hr` holds roles.edit, so every account offered this entry can
      // open it. It UNDER-shows to department_head, which costs one message; the alternative hands a
      // recruiter a link the door refuses, which is the defect this module exists to remove.
      { id: 'application-sources', label: 'Application sources', href: '/admin/application-sources', icon: 'chart', section: 'hr' },
    ],
  },
  // ---------------------------------------------------------------------------------------------
  // TALENT-TO-ORGANIZATION — docs/talent-to-org/TALENT_TO_ORG_MASTER_SPEC.md.
  //
  // A GROUP OF ITS OWN rather than more children under Recruitment, because half of these entries
  // are not recruitment: the identity registry and the access engine are what happens AFTER somebody
  // has been hired, and filing them under Recruitment would put the access console in a recruiter's
  // mental model of their own desk.
  //
  // EACH ENTRY NAMES THE SECTION THAT GATES IT, and they are not all the same section. That is the
  // whole point of this module's header: an entry whose section is wider than the page's own lock
  // hands somebody a link the door refuses. `talent` is held by hr, recruiter, reviewer and
  // department_head; `talent_onboarding` and `talent_identity` by hr alone below super_admin;
  // `talent_access` by super_admin alone, because access administration is a separate desk from the
  // one that decides who joins.
  {
    groupId: 'talent-group',
    label: 'Talent to organization',
    icon: 'users',
    children: [
      { id: 'talent', label: 'Talent console', href: '/admin/talent', icon: 'grid', section: 'talent' },
      { id: 'talent-opportunities', label: 'Opportunities', href: '/admin/talent/opportunities', icon: 'inbox', section: 'talent' },
      { id: 'talent-candidates', label: 'Candidates', href: '/admin/talent/candidates', icon: 'users', section: 'talent' },
      { id: 'talent-sources', label: 'Recruitment sources', href: '/admin/talent/sources', icon: 'chart', section: 'talent' },
      { id: 'talent-selected', label: 'Selected candidates', href: '/admin/talent/selected', icon: 'check', section: 'talent_onboarding' },
      { id: 'talent-codes', label: 'Onboarding codes', href: '/admin/talent/codes', icon: 'shield', section: 'talent_onboarding' },
      { id: 'talent-onboarding', label: 'Onboarding review', href: '/admin/talent/onboarding', icon: 'inbox', section: 'talent_onboarding' },
      { id: 'talent-identity', label: 'Identity registry', href: '/admin/talent/identity', icon: 'users', section: 'talent_identity' },
      { id: 'talent-access', label: 'Access management', href: '/admin/talent/access', icon: 'shield', section: 'talent_access' },
    ],
  },
  { id: 'help', label: 'Help Inbox', href: '/admin/help', icon: 'chat', section: 'messages' },
  // WHAT THE PUBLIC CONTACT FORM COLLECTS. /admin/contact was orphaned: the page exists, writes
  // `handled_by_user_id` and `handled_at` back to contact_submissions, and nothing anywhere linked
  // it — so messages arrived and were marked handled by nobody. Filed on 'messages' beside the Help
  // Inbox, which is the same desk answering the same kind of thing; the page's own gate is "signed
  // in and not an applicant", so the section is strictly NARROWER than the door.
  { id: 'contact', label: 'Contact Inbox', href: '/admin/contact', icon: 'inbox', section: 'messages' },
  { id: 'messages', label: 'DMs', href: '/admin/messages', icon: 'chat', section: 'dms' },
  { id: 'chat', label: 'Discussion', href: '/admin/chat', icon: 'message-circle', section: 'discussion' },
  { id: 'offers', label: 'Offer Letters', href: '/admin/offers', icon: 'document', section: 'offers' },
  // Verification requests raised by scanning the QR on an issued offer letter. Firms pay for these,
  // so an unlinked console meant money could be taken for a request nobody could open and answer.
  { id: 'offer-verifications', label: 'Offer Verifications', href: '/admin/offer-verifications', icon: 'shield', section: 'offers' },
  // The template catalogue, its structural checks, and every issued letter re-decided from the
  // fields that were actually agreed. Linked because a review screen nobody can reach reviews
  // nothing: the governing template used to be an invisible column on the offer record, which is
  // how an internship letter reached a Chief AI Officer. /admin/offer maps to the 'offers' section
  // in src/middleware.ts, so this entry is offered to exactly the accounts the door admits.
  { id: 'offer-templates', label: 'Offer Templates', href: '/admin/offer/templates', icon: 'document', section: 'offers' },
  {
    groupId: 'mail-group',
    label: 'Mail',
    icon: 'inbox',
    children: [
      // `mail` is universal (see UNIVERSAL_NAV_IDS); the section below only matters if it stops being.
      { id: 'mail',           label: 'Inbox',             href: '/admin/mail',           icon: 'inbox',    section: 'settings' },
      // NEWLY MAPPED (all six). These are mail CONFIGURATION — SMTP/IMAP credentials, signatures,
      // templates, deliverability. 'settings' keeps them exactly where they are today: super admin only.
      // Registered HERE because the sidebar renders from this catalogue: a page added anywhere else
      // is a page nobody can find, which is how an engine ends up with no openable surface. The
      // shared-inbox queues, assignment, status and internal notes all live behind this one link.
      // Gated on 'settings' like its siblings; membership of a PARTICULAR shared mailbox is a
      // second question, asked per request by requireSharedAccess() in src/lib/mail-shared.ts.
      { id: 'mail-shared',    label: 'Shared mailboxes',  href: '/admin/mail/shared',    icon: 'users',    section: 'settings' },
      { id: 'mail-rules',     label: 'Signature & rules', href: '/admin/mail/rules',     icon: 'document', section: 'settings' },
      { id: 'mail-templates', label: 'Templates',         href: '/admin/mail/templates', icon: 'document', section: 'settings' },
      { id: 'mail-analytics', label: 'Analytics',         href: '/admin/mail/analytics', icon: 'document', section: 'settings' },
      // Contacts, segmentation and campaigns (Patch 5). Registered HERE because the sidebar renders
      // from this catalogue: a page added anywhere else is a page nobody can find. Same 'settings'
      // gate as the rest of the mail configuration -- these three screens between them decide who
      // receives bulk mail from this domain, which is the same level of trust as holding the SMTP
      // credentials. The API routes behind them additionally require the `mail.manage` capability.
      { id: 'mail-contacts',  label: 'Contacts',          href: '/admin/mail/contacts',  icon: 'users',    section: 'settings' },
      { id: 'mail-lists',     label: 'Lists & segments',  href: '/admin/mail/lists',     icon: 'users',    section: 'settings' },
      { id: 'mail-campaigns', label: 'Campaigns',         href: '/admin/mail/campaigns', icon: 'document', section: 'settings' },
      { id: 'mail-groups',    label: 'Groups',            href: '/admin/mail/groups',    icon: 'users',    section: 'settings' },
      // Registered HERE because the sidebar renders from this catalogue: a page added anywhere else
      // is a page nobody can find. Same 'settings' gate as the rest of the mail configuration -- an
      // automation is a machine that sends from the company mailbox without anybody watching.
      { id: 'mail-automation', label: 'Automation',       href: '/admin/mail/automation', icon: 'shield',  section: 'settings' },
      { id: 'mail-setup',     label: 'Setup wizard',      href: '/admin/mail/setup',     icon: 'shield',   section: 'settings' },
      { id: 'mail-health',    label: 'Health',            href: '/admin/mail/health',    icon: 'shield',   section: 'settings' },
      // NEWLY MAPPED, and overdue: these three were reachable only by cross-link from other mail
      // screens, which is the exact defect this catalogue exists to prevent. Settings is the one that
      // stings — eleven pages link to it and it holds the SMTP/IMAP credentials the whole subsystem
      // sends through, so the single most important mail screen was the one you had to already know
      // the URL of. Same 'settings' gate as their siblings: between them these three hold the sending
      // credentials and decide which domains may send at all, which is that level of trust exactly.
      { id: 'mail-settings',  label: 'Mail settings',     href: '/admin/mail/settings',  icon: 'cog',      section: 'settings' },
      { id: 'mail-domains',   label: 'Sending domains',   href: '/admin/mail/domains',   icon: 'globe',    section: 'settings' },
      { id: 'mail-mailboxes', label: 'Mailboxes',         href: '/admin/mail/mailboxes', icon: 'inbox',    section: 'settings' },
      { id: 'mail-access',    label: 'Employee mail access', href: '/admin/mail/access', icon: 'shield', section: 'settings' },
      // The commercial layer. 'settings' for the same reason as the six above: these are mail
      // PLATFORM screens (tenants, plans, quotas, invoices), super admin only.
      { id: 'mail-tenants',   label: 'Tenants & teams',   href: '/admin/mail/tenants',   icon: 'users',    section: 'settings' },
      { id: 'mail-billing',   label: 'Billing & usage',   href: '/admin/mail/billing',   icon: 'document', section: 'settings' },
      // The transactional developer platform (Patch 9). Registered HERE because the sidebar renders
      // from this catalogue: a page added anywhere else is a page nobody can find, which is the
      // defect that buried about fifty surfaces until the layout was changed to read this list.
      { id: 'mail-api',       label: 'Transactional API', href: '/admin/mail/api',       icon: 'cog',      section: 'settings' },
      { id: 'mail-webhooks',  label: 'Webhooks',          href: '/admin/mail/webhooks',  icon: 'globe',    section: 'settings' },
      // The integration platform (Patch 15). Registered HERE because the sidebar renders from this
      // catalogue: a page added anywhere else is a page nobody can find, which is the defect that
      // buried about fifty surfaces until the layout was changed to read this list. Same 'settings'
      // gate as the rest of the mail platform — these two screens between them hold integration
      // credentials and decide which events cause mail to be sent to a person.
      { id: 'mail-integrations', label: 'Integrations',    href: '/admin/mail/integrations', icon: 'globe', section: 'settings' },
      { id: 'mail-event-bus', label: 'Event bus',          href: '/admin/mail/event-bus', icon: 'chart',    section: 'settings' },
      { id: 'mail-continuity',label: 'Continuity & DR',   href: '/admin/mail/continuity', icon: 'shield', section: 'settings' },
      // Performance & capacity (Patch 8). Gated on `settings` like its siblings so it appears in the
      // same place in the menu; the PAGE itself additionally requires `administer` on the platform,
      // the same capability behind /admin/ops and /api/health/deep, because it discloses queue
      // contents, connection-pool internals and a traffic profile. The menu decides what is OFFERED,
      // never what is permitted — see this file's header.
      { id: 'mail-performance', label: 'Performance',     href: '/admin/mail/performance', icon: 'shield', section: 'settings' },
      // The enterprise control plane (Patch 14). Registered HERE for the same reason as everything
      // above it: a page that is not in this catalogue is a page nobody can find.
      //
      // Gated on 'settings' like its siblings, which is super-admin only today — deliberately NARROWER
      // than the console's own authorisation. A support engineer or an auditor holds a governance grant
      // (mailapi_platform_admins) and reaches these pages directly; the sidebar offers them only to the
      // accounts that already administer mail. The menu decides what is OFFERED; src/lib/mailgov/guard.ts
      // decides what is PERMITTED, and every one of these pages calls it before it reads anything.
      //
      // The audit entry is the exception, gated on 'audit' rather than 'settings': the audit log is
      // exactly the surface that should be reachable by somebody who oversees administrators without
      // being one.
      { id: 'mail-gov',       label: 'Enterprise console', href: '/admin/mail/enterprise',           icon: 'shield',   section: 'settings' },
      { id: 'mail-gov-audit', label: 'Mail audit log',     href: '/admin/mail/enterprise/audit',     icon: 'document', section: 'audit' },
      { id: 'mail-gov-sec',   label: 'Mail security',      href: '/admin/mail/enterprise/security',  icon: 'shield',   section: 'settings' },
      { id: 'mail-gov-ret',   label: 'Mail retention',     href: '/admin/mail/enterprise/retention', icon: 'document', section: 'settings' },
      { id: 'mail-gov-data',  label: 'Export & deletion',  href: '/admin/mail/enterprise/data',      icon: 'document', section: 'settings' },
      { id: 'mail-gov-holds', label: 'Legal holds',        href: '/admin/mail/enterprise/holds',     icon: 'shield',   section: 'settings' },
    ],
  },
  // NEWLY MAPPED. A messaging surface, gated like the other one (DMs).
  // The page that fills the organization graph. Registered HERE because the sidebar now renders from
  // this catalogue — a page added anywhere else is a page nobody can find, which is the defect that
  // buried about fifty surfaces until the layout was changed to read this list.
  { id: 'org-graph', label: 'Organization graph', href: '/admin/org/graph', icon: 'users', section: 'employees' },
  // The clock-out review surface. Registered here because the sidebar renders from this catalogue.
  { id: 'hr-reports', label: 'Daily reports', href: '/admin/hr/reports', icon: 'document', section: 'attendance' },
  { id: 'threads', label: 'All Threads', href: '/admin/threads', icon: 'chat', section: 'dms' },
  { id: 'infra', label: 'Infrastructure', href: '/admin/infra', icon: 'shield', section: 'settings' },
  {
    groupId: 'study-abroad-group',
    label: 'Study Abroad',
    icon: 'package',
    children: [
      // NEWLY MAPPED (both). No section in the registry describes the study-abroad product, so these
      // stay operator-only under 'settings' rather than being folded into 'applications', which would
      // hand a different product's request queue to every recruiter and reviewer. The honest fix is a
      // `study_abroad` key in src/lib/admin-sections.ts — a two-line change that makes it grantable.
      { id: 'study-abroad', label: 'Request queue', href: '/admin/study-abroad', icon: 'inbox', section: 'settings' },
      { id: 'study-abroad-consultants', label: 'Consultants', href: '/admin/study-abroad/consultants', icon: 'users', section: 'settings' },
    ],
  },
  { id: 'notifications-setup', label: 'Push Notifications', href: '/admin/notifications-setup', icon: 'shield', section: 'settings' },
  {
    groupId: 'access-group',
    label: 'Access & Hardship',
    icon: 'shield',
    children: [
      { id: 'visvambhara-access',   label: 'Viśvambhara Access',     href: '/admin/visvambhara-access',   icon: 'shield',   section: 'settings' },
      // NEWLY MAPPED (three). Money surfaces, gated with the other one. Note that a fee-waiver request
      // carries a hardship statement, so 'finance' — held by HR and nobody else below super admin — is
      // the narrowest honest home for it. If that is one role too many, move these to 'settings'.
      { id: 'fee-waivers',          label: 'Fee Waivers',            href: '/admin/fee-waivers',          icon: 'shield',   section: 'finance' },
      { id: 'fee-waiver-coupons',   label: 'Waiver Coupons',         href: '/admin/fee-waiver-coupons',   icon: 'document', section: 'finance' },
      { id: 'intl-payments',        label: 'International Payments', href: '/admin/intl-payments',        icon: 'package',  section: 'finance' },
    ],
  },
  {
    groupId: 'hr-group',
    label: 'HR Management',
    icon: 'users',
    children: [
      { id: 'hr',             label: 'Overview',        href: '/admin/hr',                       icon: 'home',     section: 'hr' },
      { id: 'hr-employees',   label: 'Employees',       href: '/admin/hr/employees',             icon: 'users',    section: 'employees' },
      // HORIZON (PATCH-11) — one person as one record across twelve sections, each naming where it
      // got what it shows. Filed under `employees` beside the employee desk because it is a READ of
      // the same people and is strictly narrower: the page additionally requires `people.view_360`
      // and gates every tab on its own capability. It does not replace the employee record screen —
      // that one is where a value is edited, this one is where a value is explained.
      { id: 'horizon-records', label: 'Intelligence records', href: '/admin/horizon',            icon: 'grid',     section: 'employees' },
      // ITS OWN HEADER SAYS WHY THIS ENTRY HAD TO EXIST: "It exists so the layer is reachable rather
      // than a set of files nobody can open." It was not reachable. PATCH 03's read surface — the
      // twelve neutral professional dimensions — had no sidebar entry and no inbound link, so the
      // one page written to make the layer openable could only be opened by typing the URL.
      // `employees`, because middleware maps /admin/horizon to that section by longest prefix and
      // the page additionally asks can(horizon.interpretation.view) for itself.
      { id: 'horizon-interpretation', label: 'Professional interpretation', href: '/admin/horizon/interpretation', icon: 'grid', section: 'employees' },
      // HORIZON INTEGRATION (PATCH-20) — the build's own state: which patches are reachable, which
      // concepts have two owners, and which Definition-of-Done items are actually proven rather than
      // asserted. Filed under `settings` and NOT `employees`, because it is the one HORIZON screen
      // that reads no person at all: every value on it is about code and table declarations, so the
      // narrower people sections would file it with reads it does not perform.
      { id: 'horizon-integration', label: 'HORIZON integration', href: '/admin/horizon/integration', icon: 'grid', section: 'settings' },
      // THE SIGNAL QUEUE — changes the platform noticed in records the organisation already keeps,
      // in four bands, each one naming its evidence. Filed under `hr` rather than a narrower people
      // section because /admin/hr/* is what middleware gates on by longest-prefix match, and the page
      // then applies its own per-band, per-relationship policy on top (signal-visibility.ts), which is
      // strictly narrower than the section. A link is a disclosure even when the page behind it is
      // locked; this one reveals only that a signal queue exists.
      { id: 'hr-signals', label: 'Signals', href: '/admin/hr/signals', icon: 'chart', section: 'hr' },
      // Somebody writes in because they cannot sign in: find them, send a one-time link, or decide on
      // the ID they sent. The page asks can(identity.manage), which `hr` holds with this section.
      { id: 'hr-sign-in-help', label: 'Sign-in help', href: '/admin/hr/sign-in-help', icon: 'shield', section: 'hr' },
      { id: 'hr-onboarding',  label: 'Joining documents', href: '/admin/hr/onboarding',          icon: 'document', section: 'employees' },
      // THE ONBOARDING JOURNEY — the tracked sequence a joiner works through (equipment, accounts,
      // introductions, first-week reading, policy acknowledgements), each step with an owner resolved
      // per joiner from the Organization Graph and a due date counted from their joining date. Filed
      // under `employees` beside the joining-documents screen because they are the two halves of one
      // arrival, and BOTH are /admin/hr/* paths, which middleware already gates on the 'hr' section by
      // longest-prefix match. The page then asks for `employee.manage` in its own frontmatter, which
      // is strictly narrower. It does NOT replace /admin/hr/onboarding: that reviews the credentials,
      // this tracks everything else that has to happen.
      { id: 'hr-onboarding-journey', label: 'Onboarding journey', href: '/admin/hr/onboarding/journey', icon: 'grid', section: 'employees' },
      // NEWLY MAPPED (four). Every one is an /admin/hr/* page, and middleware.ts already gates
      // /admin/hr/* on 'hr' — so an HR account can open all four by typing the URL today while the
      // sidebar pretends they do not exist. Mapping them to 'hr' makes the menu tell the truth.
      { id: 'hr-requisitions',label: 'Requisitions',    href: '/admin/hr/requisitions',          icon: 'document', section: 'hr' },
      // ROLE COMPARISON — one person's recorded evidence against several roles' recorded
      // requirements, side by side and deliberately unranked (src/lib/horizon/role-compare.ts).
      //
      // SECTION 'hr' AND NOT 'employees', for the same reason the roles-requirements entry above
      // carries a comment: the page's own gate is can(user, 'match.run'), held below super_admin by
      // `hr` alone. The 'employees' section is wider, so filing it there would put this link in
      // sidebars belonging to accounts the page then bounces — offering somebody a link the door
      // refuses. 'hr' is held below super_admin by `hr`, and `hr` holds match.run, so every account
      // offered this entry can actually open it.
      { id: 'hr-role-compare', label: 'Role comparison', href: '/admin/hr/role-compare',         icon: 'grid',     section: 'hr' },
      // THE HRMS OPERATING MODEL (src/lib/hrms). The proposed role / skill / duty / feature catalogue,
      // with an access preview that shows a duty never grants anything; and the procedures' arithmetic
      // as forms. Both read no person and write nothing, so the 'hr' view that middleware already
      // applies to /admin/hr/* is the whole gate, and each page asks it again for itself.
      { id: 'hr-operating-model', label: 'Operating model', href: '/admin/hr/operating-model',   icon: 'grid',     section: 'hr' },
      { id: 'hr-operating-tools', label: 'Operating tools', href: '/admin/hr/operating-tools',   icon: 'chart',    section: 'hr' },
      { id: 'hr-bgv',         label: 'BGV (verification)', href: '/admin/hr/bgv',                icon: 'shield',   section: 'hr' },
      { id: 'hr-classification',label: 'Classification register', href: '/admin/hr/classification', icon: 'grid', section: 'hr' },
      // Which portal each person is in (Employee, Intern, Contract, Freelance, Consultant, Volunteer,
      // Leadership) and what each shows. Read-only; the portal follows the classification above.
      // Formal warnings, and the register of every conduct flag behind them.
      { id: 'hr-warnings',    label: 'Warnings',        href: '/admin/hr/warnings',              icon: 'shield',   section: 'hr' },
      { id: 'hr-flags',       label: 'Conduct register', href: '/admin/hr/flags',                icon: 'shield',   section: 'hr' },
      { id: 'hr-portals',     label: 'Portals',         href: '/admin/hr/portals',               icon: 'grid',     section: 'hr' },
      // THE EMPLOYEE LIFECYCLE. Every one is an /admin/hr/* page, which middleware.ts already gates on
      // the 'hr' section (longest-prefix match on '/admin/hr'), so mapping them to 'hr' RECORDS the
      // gate the door already applies rather than inventing a second one. Each page asks the same
      // question again in its own frontmatter, and every WRITE on them asks for `employee.manage` on
      // top of it — opening a register is not changing what somebody is engaged as.
      { id: 'hr-contracts',   label: 'Contracts',       href: '/admin/hr/contracts',             icon: 'document', section: 'hr' },
      // PROBATION AND CONFIRMATION. Under contracts because a probation is a TERM of the engagement
      // ('probationary' is one of the contract types in src/lib/contracts.ts) and confirmation is the
      // moment that term ends. Gated on 'hr' like every other /admin/hr path; the page then asks for
      // `employee.manage` before it will let anybody raise a decision.
      { id: 'hr-probation',   label: 'Probation and confirmation', href: '/admin/hr/contracts/probation', icon: 'shield', section: 'hr' },
      { id: 'hr-transfers',   label: 'Transfers',       href: '/admin/hr/transfers',             icon: 'users',    section: 'hr' },
      // ONE REGISTER FOR PROMOTIONS, DEMOTIONS AND RE-DESIGNATIONS. They are one table and one
      // approval chain (DESIGNATION_CHANGE_KINDS in src/lib/hr-lifecycle.ts), so they are ONE entry —
      // a second link to the same console under a different word would be two doors into one room,
      // and people would come to believe the two behaved differently.
      { id: 'hr-promotions',  label: 'Designation changes', href: '/admin/hr/promotions',        icon: 'users',    section: 'hr' },
      // Signed ID cards: issue, print, revoke. Verification itself is public at /verify/id/<code>.
      { id: 'hr-id-cards',    label: 'ID cards',        href: '/admin/hr/id-cards',              icon: 'shield',   section: 'hr' },
      // Internships and contracts at their end: lead review, automatic certificate, manual override.
      { id: 'hr-completions', label: 'Completions',     href: '/admin/hr/completions',           icon: 'shield',   section: 'hr' },
      // /admin/hr/separations redirects here — one console over one hr_separations table.
      { id: 'hr-separations', label: 'Separation and exit', href: '/admin/hr/separation',        icon: 'inbox',    section: 'hr' },
      // FULL AND FINAL SETTLEMENT. A surface BESIDE the separation console rather than inside it:
      // working out the money owed on an exit is a different job from closing the exit, and the two
      // are often done by different people on different days.
      { id: 'hr-settlement',  label: 'Final settlement', href: '/admin/hr/separation/settlement', icon: 'document', section: 'hr' },
      // HR DOCUMENTS. Experience letters, no-objection certificates and relieving letters, each in its own
      // format, numbered and verifiable; payslips from payroll listed beside them. The page asks for
      // employee.manage (or the payslip roles) in its own frontmatter.
      { id: 'hr-documents',   label: 'HR documents',    href: '/admin/hr/documents',             icon: 'document', section: 'hr' },
      { id: 'hr-leave',       label: 'Leave',           href: '/admin/hr/leave',                 icon: 'calendar', section: 'leave' },
      { id: 'hr-attendance',  label: 'Attendance',      href: '/admin/hr/attendance',            icon: 'calendar', section: 'attendance' },
      // WORKING TIME. Both are /admin/hr/* pages, so middleware's longest-prefix match already gates
      // them; mapping them to `attendance` RECORDS the desk they belong to rather than inventing a
      // second gate, and each page asks the same question again in its own frontmatter (the
      // `attendance` section at edit level OR attendance.roster.manage — the capability that already
      // means "defines working time: shifts, rosters, the holiday list"). Neither approves anything:
      // an overtime claim and an attendance correction are routed per row from the Organization Graph.
      { id: 'hr-holidays',    label: 'Holiday calendar', href: '/admin/hr/holidays',             icon: 'calendar', section: 'attendance' },
      { id: 'hr-attendance-reports', label: 'Attendance reports', href: '/admin/hr/attendance/reports', icon: 'chart', section: 'attendance' },
      { id: 'hr-payroll',     label: 'Payroll',         href: '/admin/hr/payroll',               icon: 'document', section: 'payroll' },
      // THE THREE PAY SURFACES BESIDE THE RUN, all on the `payroll` section — the same section the
      // run itself carries, because each of them reads or writes what people are paid. Every one of
      // the three then asks for `payroll.manage` through can() in its own frontmatter, which is
      // strictly NARROWER: a custom role granted the `payroll` section checkbox passes middleware and
      // is still refused at the page. Mapping the menu to the section rather than to the capability
      // is deliberate and matches how procurement is mapped a few lines below — buildAdminNav()
      // resolves through the registry, where a custom role's grant is spelled as a SECTION and never
      // as the capability, so asking for the capability here would hide links from roles the page
      // itself admits.
      { id: 'hr-loans',       label: 'Loans and advances', href: '/admin/hr/payroll/loans',      icon: 'package',  section: 'payroll' },
      { id: 'hr-bonuses',     label: 'Bonuses and incentives', href: '/admin/hr/payroll/bonuses', icon: 'chart',   section: 'payroll' },
      { id: 'hr-pay-reports', label: 'Payroll reports', href: '/admin/hr/payroll/reports',       icon: 'chart',    section: 'payroll' },
      // BENEFITS. Two surfaces: the CATALOGUE of what the company offers (with eligibility recorded
      // as data, never as a rule inside a component) and the QUEUE of elections people have made.
      // Mapped to the `hr` section rather than `payroll`, deliberately — a benefit is not pay, holds
      // no amount, and reaches nobody's payslip; filing it under payroll would put the catalogue
      // behind the key that sets salaries. Both are /admin/hr/* paths, so middleware's longest-prefix
      // match already gates them on 'hr', and each page then asks for `employee.manage` through can(),
      // which is strictly narrower than the section checkbox. NEITHER entry approves anything: an
      // election is routed per row from the Organization Graph by src/lib/workflow.ts.
      { id: 'hr-benefits',    label: 'Benefits catalogue', href: '/admin/hr/benefits',           icon: 'package',  section: 'hr' },
      { id: 'hr-benefit-elections', label: 'Benefit elections', href: '/admin/hr/benefits/enrolments', icon: 'inbox', section: 'hr' },
      { id: 'hr-training',    label: 'Training',        href: '/admin/hr/training',              icon: 'book',     section: 'training' },
      // PERFORMANCE AND LEARNING. Three /admin/hr/* pages, so middleware's longest-prefix match on
      // '/admin/hr' already gates them on the 'hr' section — mapping them to 'hr' RECORDS the gate the
      // door already applies rather than inventing a second one. Each page then asks for its OWN
      // capability in its frontmatter (performance.manage / skills.manage / learning.assign), and
      // refuses IN PLACE with a sentence rather than bouncing silently, so somebody who holds the
      // console but not the desk is told what they are looking at instead of concluding it is broken.
      //
      // /admin/hr/performance — the older single-page console — is left exactly where it is. These
      // are surfaces beside it, not a replacement for it.
      { id: 'hr-perf-cycles', label: 'Appraisal cycles', href: '/admin/hr/performance/cycles',   icon: 'chart',    section: 'hr' },
      { id: 'hr-skills',      label: 'Skills',          href: '/admin/hr/performance/skills',    icon: 'grid',     section: 'hr' },
      { id: 'hr-learning',    label: 'Assigned learning', href: '/admin/hr/performance/learning', icon: 'book',    section: 'hr' },
      // THE FEEDBACK RECORD. Same '/admin/hr' prefix, so middleware's longest-prefix match already
      // gates it on the 'hr' section, and the page then asks for `performance.manage` in its own
      // frontmatter and refuses IN PLACE rather than bouncing — the same shape as the three above.
      // It is the ONLY surface that shows the people-desk feedback channel, the per-item weighting
      // and the patterns across individual authors; a reporting manager reads their own reports'
      // feedback from the workspace, through the reporting line, and reaches none of that.
      { id: 'hr-feedback',    label: 'Feedback record', href: '/admin/hr/performance/feedback',  icon: 'chat',     section: 'hr' },
      // THE HR INTELLIGENCE VIEW. Same '/admin/hr' prefix, so middleware's longest-prefix match
      // already gates it on the 'hr' section; the page then asks for `employee.manage` OR
      // `people.view_360` through can() and refuses IN PLACE with a sentence, the same shape as the
      // four above. It reads across the surfaces beside it — appraisals, skills, learning, feedback
      // — and adds no source data of its own; what it adds is the reading and the six actions.
      //
      // IT IS NOT THE MANAGER VIEW. A reporting line does not open it: a team lead reading their
      // reports' delivery is a different record for a different question. And it is not the 360
      // record either — that assembles who somebody IS, this one reads what they NEED.
      { id: 'hr-intelligence', label: 'HR intelligence', href: '/admin/hr/intelligence',         icon: 'chart',    section: 'hr' },
      // THE FUSION DESK. Same '/admin/hr' prefix, so middleware's longest-prefix match already gates
      // it on the 'hr' section; the page then asks for `performance.manage` through can() and
      // otherwise opens only the people the ORGANISATION GRAPH records the viewer as responsible
      // for — a per-row relationship, resolved by src/lib/performance-scope.ts, not a capability.
      // It refuses IN PLACE with a sentence, the same shape as its neighbours.
      //
      // IT IS A SEPARATE ENTRY FROM 'HR intelligence' ABOVE, DELIBERATELY. That one reads what a
      // person NEEDS and offers actions. This one reads the same person along ten named dimensions
      // and reports what five kinds of evidence AGREE and CONTRADICT about each — it takes no
      // action, moves nothing, and produces no overall score for anybody. Two questions, two
      // screens; merging them would put a number and a button on the same row about a human.
      { id: 'hr-fusion',      label: 'Intelligence profile', href: '/admin/hr/fusion',           icon: 'grid',     section: 'hr' },
      // WORKPLACE SERVICES. New surfaces, new section keys - so nothing here is "newly mapped" from
      // an older hand-written list: the page, the sidebar entry and the capability were written
      // together and ask the same question. Only super_admin and `hr` hold these sections today.
      { id: 'helpdesk',       label: 'Helpdesk',        href: '/admin/helpdesk',                 icon: 'chat',     section: 'helpdesk' },
      // THE STAFF HANDBOOK. It lives UNDER /admin/helpdesk on purpose — it is what the desk hands
      // somebody INSTEAD of a ticket — so middleware's longest-prefix match already gates it on the
      // same 'helpdesk' section this entry names. Menu, door and page ask one question. WRITING needs
      // `knowledge.manage` on top of it, asked by the page; READING an article is gated by the
      // article's own audience in the WHERE clause and needs no permission of its own.
      { id: 'helpdesk-knowledge', label: 'Knowledge base', href: '/admin/helpdesk/knowledge',    icon: 'book',     section: 'helpdesk' },
      { id: 'assets',         label: 'Asset register',  href: '/admin/assets',                   icon: 'package',  section: 'assets' },
      // ANNOUNCEMENTS AND RECOGNITION. Mapped to 'hr' — the section whose built-in holders are
      // super_admin (unrestricted) and `hr`, which is exactly the population granted
      // `announcements.publish` and `recognition.moderate` in permissions.ts. Both pages accept
      // EITHER the section OR the capability, so the menu entry and the door admit the same accounts
      // rather than two overlapping sets, and a CUSTOM role holding the people-desk section is not
      // shut out of a console it can already reach — the registry spells a custom grant as a section
      // and never as the capability.
      //
      // MAPPING TO THE SECTION IS NOT THE LOCK, and here that matters more than usual: middleware.ts
      // has no PATH_SECTION entry for '/admin/announcements', so the only structural gate on the URL
      // is canOpenAdmin(). Each page therefore asks the real question in its own frontmatter, and
      // every WRITE is re-checked against the posted id inside src/lib/announcements.ts and
      // src/lib/recognition.ts. A middleware entry mapping that prefix to 'hr' would tighten the door
      // too and is reported rather than made, because that file is being edited in parallel.
      //
      // NEITHER ENTRY IS WHERE RECOGNITION HAPPENS. Sending one needs no capability at all and is
      // done at /portal/feed/company by anybody with an employee record; this console shows AGGREGATE
      // counts and can take one down. There is no leaderboard behind either link and no query that
      // could build one.
      { id: 'announcements',  label: 'Announcements',   href: '/admin/announcements',            icon: 'message-circle', section: 'hr' },
      { id: 'recognition',    label: 'Recognition',     href: '/admin/announcements/recognition', icon: 'chart',   section: 'hr' },
      // PROJECTS. Both pages gate on canAccessSection('projects','view') OR the 'projects.view'
      // capability, so the menu entry and the door ask the same question — the section is the one
      // named here, and `hr` carries it in ROLE_SECTIONS alongside the capability grant.
      //
      // NEITHER ENTRY IS WHERE A PROJECT IS RUN. Milestones, people, work and risks are managed at
      // /portal/employee/projects/[id] by whoever the Organization Graph records as running the
      // project, who is not an administrator and needs nothing in this sidebar. These two are the
      // register and the portfolio timeline.
      { id: 'projects',       label: 'Projects',        href: '/admin/projects',                 icon: 'grid',     section: 'projects' },
      { id: 'projects-roadmap', label: 'Project roadmap', href: '/admin/projects/roadmap',       icon: 'chart',    section: 'projects' },
      // AGGREGATE REPORTING. Both pages ask can(user, 'analytics.view') in their own frontmatter, and
      // that capability is held by super_admin and `hr` — which is exactly the population the 'hr'
      // section admits, since `hr` is the only built-in role carrying it and super_admin is
      // unrestricted. The menu therefore offers these to the same accounts the page admits.
      //
      // NOT 'audit' — which is what the /admin/analytics prefix resolved to in middleware.ts, and
      // which `hr` does not hold in ROLE_SECTIONS. That mismatch bounced every hr account off the
      // workforce console before its own gate ever ran; it is fixed at the door too, in the two
      // PATH_SECTION entries added there.
      { id: 'workforce-analytics', label: 'Workforce analytics', href: '/admin/analytics/workforce', icon: 'chart', section: 'hr' },
      { id: 'domain-dashboards', label: 'Domain dashboards', href: '/admin/analytics/domains/executive', icon: 'chart', section: 'hr' },
      // NEWLY MAPPED (five). Support and applicant-facing queues follow the surface they belong to;
      // the employee-record ones follow 'hr'.
      { id: 'hr-support',     label: 'Application Support', href: '/admin/hr-support',           icon: 'message-circle', section: 'messages' },
      { id: 'submissions',    label: 'Submissions inbox', href: '/admin/submissions',            icon: 'inbox',    section: 'hr' },
      { id: 'appeals',        label: 'Appeals',         href: '/admin/appeals',                  icon: 'shield',   section: 'applications' },
      { id: 'certificates',   label: 'Certificates',    href: '/admin/certificates',             icon: 'document', section: 'training' },
      { id: 'campus-ambassadors', label: 'Campus Ambassadors', href: '/admin/campus-ambassadors', icon: 'users',   section: 'hr' },
    ],
  },
  { id: 'finance', label: 'Finance', href: '/admin/finance', icon: 'package', section: 'finance' },
  // PROCUREMENT. Gated on 'finance' — the same section each page accepts as one of its two arms, so
  // the menu and the lock ask one question rather than two that can drift apart. Below super admin
  // that is `hr` alone in ROLE_SECTIONS, which is exactly who holds `procurement.view` in
  // PERMS_BY_ROLE, so the two arms admit the same accounts.
  //
  // NOT gated on the capability here, deliberately: buildAdminNav() resolves through the registry,
  // where a CUSTOM role's finance grant spells `finance.edit` and never `procurement.view` — asking
  // for the capability would hide the link from custom roles whose page gate admits them, which is
  // the "menu disagrees with the lock" defect this module exists to remove.
  //
  // There is no PATH_SECTION entry for /admin/procurement in src/middleware.ts, and that is also
  // deliberate: adding one would make the middleware the gate and would bounce anybody whose access
  // comes from the capability arm rather than the section arm. Each page carries its own gate as its
  // first await, above every read, and every write is re-checked where it binds.
  {
    groupId: 'procurement-group',
    label: 'Procurement',
    icon: 'package',
    children: [
      { id: 'procurement',         label: 'Purchase requests', href: '/admin/procurement',         icon: 'inbox', section: 'finance' },
      { id: 'procurement-vendors', label: 'Vendors',           href: '/admin/procurement/vendors', icon: 'users', section: 'finance' },
    ],
  },
  // INVOICES. Gated on 'finance' for exactly the reasons written above the procurement group: the
  // menu and the lock must ask ONE question, and buildAdminNav() resolves through the registry where a
  // custom role's finance grant spells `finance.edit` and never `invoices.view`. Asking for the
  // capability here would hide the link from custom roles whose page gate admits them.
  //
  // These pages sit UNDER /admin/finance, so src/middleware.ts PATH_SECTION already gates the subtree
  // on the same 'finance' section for custom roles — no new entry there, and no second question.
  {
    groupId: 'invoices-group',
    label: 'Invoices',
    icon: 'document',
    children: [
      { id: 'invoices',          label: 'Invoices',          href: '/admin/finance/invoices',          icon: 'document', section: 'finance' },
      { id: 'invoice-settings',  label: 'Numbering & tax',   href: '/admin/finance/invoices/settings', icon: 'package',  section: 'finance' },
    ],
  },
  // NEWLY MAPPED. Partnership records are commercial, not covered by any section; operator-only.
  // SAMARTH (src/lib/samarth). Gated on the two SAMARTH sections, the same keys middleware PATH_SECTION
  // and each page ask for, so the menu and the lock answer the same question.
  {
    groupId: 'samarth-group',
    label: 'SAMARTH',
    icon: 'briefcase',
    children: [
      { id: 'samarth',              label: 'Overview',              href: '/admin/samarth',              icon: 'chart',    section: 'samarth' },
      { id: 'samarth-applications', label: 'Consultation requests', href: '/admin/samarth/applications', icon: 'inbox',    section: 'samarth' },
      { id: 'samarth-engagements',  label: 'Engagements',           href: '/admin/samarth/engagements',  icon: 'document', section: 'samarth' },
      { id: 'samarth-fees',         label: 'Booking fees',          href: '/admin/samarth/fees',         icon: 'package',  section: 'samarth' },
      { id: 'samarth-partners',     label: 'Partners',              href: '/admin/samarth/partners',     icon: 'users',    section: 'samarth' },
      { id: 'samarth-x',            label: 'SAMARTH X',             href: '/admin/samarth/x',            icon: 'grid',     section: 'samarth_x' },
      { id: 'samarth-events',       label: 'Events',                href: '/admin/samarth/events',       icon: 'calendar', section: 'samarth' },
      { id: 'samarth-positions',    label: 'Consulting positions',  href: '/admin/samarth/positions',    icon: 'briefcase', section: 'samarth' },
    ],
  },
  { id: 'partnerships', label: 'Partnerships', href: '/admin/partnerships', icon: 'package', section: 'settings' },
  // NEWLY MAPPED. Account records — gated with Users, which no built-in role but super admin holds,
  // so this is both honest and unchanged in practice.
  { id: 'profiles', label: 'Profiles', href: '/admin/profiles', icon: 'package', section: 'users' },
  // NEWLY MAPPED. Candidate resumes are the applications pipeline by another name.
  { id: 'resumes', label: 'Resumes', href: '/admin/resumes', icon: 'package', section: 'applications' },
  // NEWLY MAPPED (three). Platform configuration and ledger; operator-only, like the rest.
  { id: 'appsettings', label: 'App Settings', href: '/admin/app-settings', icon: 'package', section: 'settings' },
  { id: 'flags', label: 'Feature Flags', href: '/admin/feature-flags', icon: 'package', section: 'settings' },
  { id: 'credits', label: 'Account Credit', href: '/admin/credits', icon: 'package', section: 'finance' },
  {
    groupId: 'interviews-group',
    label: 'Interviews',
    icon: 'calendar',
    children: [
      { id: 'interviews', label: 'Scheduled', href: '/admin/interviews', icon: 'calendar', section: 'interviews' },
      { id: 'manual-interviews', label: 'Manual (panel)', href: '/admin/interviews/manual', icon: 'users', section: 'interviews_manual' },
      { id: 'ai-interviews', label: 'AI Sessions', href: '/admin/interviews/ai', icon: 'message-circle', section: 'interviews_ai' },
      { id: 'ai-interview-templates', label: 'AI Templates', href: '/admin/ai-interview-templates', icon: 'book', section: 'interviews_ai' },
    ],
  },
  {
    groupId: 'proctoring',
    label: 'Tests & Proctoring',
    icon: 'check-circle',
    children: [
      { id: 'tests', label: 'Tests', href: '/admin/tests', icon: 'check-circle', section: 'tests' },
      { id: 'test-attempts', label: 'Attempts (log)', href: '/admin/tests/attempts', icon: 'inbox', section: 'tests_proctoring' },
      { id: 'identity-verifications', label: 'Identity Verifications', href: '/admin/identity-verifications', icon: 'shield', section: 'tests_proctoring' },
    ],
  },
  {
    groupId: 'aquintutor',
    label: 'AquinTutor LMS',
    icon: 'book',
    children: [
      { id: 'aquintutor-overview', label: 'Overview', href: '/admin/aquintutor', icon: 'grid', section: 'lms' },
      // THE COURSE AUTHORING CONSOLE. Orphaned: /admin/aquintutor/courses creates a course, writes
      // the caller into training_course_authors and redirects into the lesson editor, and nothing
      // linked it — so an author could edit a course only by already holding its URL. Distinct from
      // 'courses' below, which is the older /admin/courses catalogue over a different console.
      // src/middleware.ts maps the whole /admin/aquintutor subtree to 'lms', so this entry names the
      // gate the door already applies.
      { id: 'aquintutor-courses', label: 'Course authoring', href: '/admin/aquintutor/courses', icon: 'book', section: 'lms' },
      // THE TEACHING CONSOLE — assignments, the grading queue, the gradebook, sections and rosters.
      // It leaves /admin like the Command Center below it, but unlike that page it does NOT require
      // super_admin: it guards itself per course through src/lib/lms/access.ts teachClaim(), and a
      // person with no teaching claim on any course sees an empty console rather than a bounce. So
      // it belongs on 'lms' with the rest of the group, where faculty can actually reach it.
      { id: 'aquintutor-teaching', label: 'Teaching: assignments & grading', href: '/aquintutor/admin/lms', icon: 'book', section: 'lms' },
      { id: 'schools', label: 'Schools & Departments', href: '/admin/schools', icon: 'book', section: 'lms' },
      { id: 'courses', label: 'Courses', href: '/admin/courses', icon: 'book', section: 'lms' },
      // Courses and communities on outside providers, offered to learners who use their own accounts.
      { id: 'courses-external', label: 'External learning library', href: '/admin/courses/external', icon: 'book', section: 'lms' },
      { id: 'paths', label: 'Learning Paths', href: '/admin/paths', icon: 'grid', section: 'lms' },
      { id: 'instructors', label: 'Faculty', href: '/admin/instructors', icon: 'users', section: 'lms' },
      // THE ACCREDITED-PARTNER REGISTRY, which is not the partner console. AquinAdminLayout's nav
      // already carries /aquintutor/admin/partner — a partner's OWN view, gated on the AquinTutor
      // principal. This is the plural page: who the accredited partners are, their accreditation,
      // MoU status and capacity. It is the register behind "partners award the credentials, we do
      // not", and nothing linked to it.
      //
      // It goes HERE rather than in AquinAdminLayout's nav because it does not use that gate: it is
      // on AquintutorLayout and checks Astro.locals.user's EduRankAI role for itself. That shell's
      // header is explicit that it exists so there is exactly ONE gate, and putting a page with a
      // different one into its menu is the disagreement it warns about.
      //
      // 'lms' UNDER-OFFERS ON PURPOSE, by the same rule as the Command Center below: the page admits
      // super_admin, hr, editor and admin, and no section key matches that set. 'lms' is held by
      // editor and super_admin, both of which the page's own guard admits — so every person shown
      // this link can open it. hr and admin keep the URL and lose the link, which is the safe way to
      // be wrong here; a link that bounces on click is not.
      { id: 'aquintutor-partners', label: 'Accredited partners', href: '/aquintutor/admin/partners', icon: 'users', section: 'lms' },
      // NEWLY MAPPED, and NOT on 'lms' with the rest of this group, which is where it was first put.
      // This is the only entry in the catalogue whose href leaves /admin, so middleware's
      // PATH_SECTION never sees it and the page guards itself: src/pages/aquintutor/admin/index.astro
      // redirects anything that is not super_admin to /aquintutor. Gating it on 'lms' therefore
      // offered it to `editor` — the one restricted built-in role holding 'lms' — and to any custom
      // role granted lms.view, as a link that bounces on click. 'settings' is held by no built-in role
      // but super_admin, so the entry stays exactly as visible as it is today and the menu goes on
      // mirroring the lock. Widen it the day that page's own guard widens, not before.
      { id: 'aquintutor-command', label: 'Command Center', href: '/aquintutor/admin', icon: 'shield', section: 'settings' },
      // A page nobody can navigate to is a page nobody runs, and this one is the only way AquinTutor
      // gets its first administrator — until it runs, /aquintutor/admin/login has nobody to admit.
      // Same 'settings' section as the entry above, which is held by super_admin alone.
      { id: 'aquintutor-bootstrap', label: 'AquinTutor: first super admin', href: '/admin/aquintutor-bootstrap', icon: 'shield', section: 'settings' },
      // The page to open FIRST on a new hosting account. Unreachable is useless: this one exists to
      // be found by somebody who has just moved the project and does not yet know what is missing.
      { id: 'deployment-check', label: 'Deployment check', href: '/admin/deployment-check', icon: 'shield', section: 'settings' },
    ],
  },
  { id: 'custom-offer', label: 'Custom Offer', href: '/admin/offer/blank', icon: 'file-text', section: 'custom_offer' },
  { id: 'hei-dashboard', label: 'HEI Control Plane', href: '/admin/hei', icon: 'book', section: 'hei_findings' },
  { id: 'roles', label: 'Roles', href: '/admin/roles', icon: 'briefcase', section: 'roles' },
  // DIVISIONS — the level between a department and a posting, and the console the Extreme-Scale
  // department is imported and published from.
  //
  // SECTION 'roles', NOT A NEW KEY, for the reason this file's header gives about the Recruitment
  // group: a new section key creates a checkbox in /admin/team/roles that nothing enforces, and —
  // because a section nobody has been granted is a section nobody holds — it would hide this page
  // from every restricted admin on the day it shipped. The page's own gate is
  // can(roles.view) || can(roles.edit), so 'roles' is EXACTLY the population the door admits.
  { id: 'role-divisions', label: 'Divisions', href: '/admin/roles/divisions', icon: 'grid', section: 'roles' },
  // THE GOVERNANCE SURFACE FOR THE GUIDED CAREERS EXPERIENCE. What /careers ranks on, what it is
  // structurally unable to touch, and whether candidates agree with the order it produces.
  //
  // It is in the nav rather than being a page somebody has to know about, because a system that
  // reads what candidates say about themselves and orders opportunities for them needs a place
  // somebody accountable actually walks past. Same section key, same door, same reason as above.
  { id: 'role-intelligence', label: 'Career Intelligence', href: '/admin/roles/intelligence', icon: 'grid', section: 'roles' },
  // THE EVALUATION PIPELINE. Read-only register of the internal stages an application is worked
  // through, and the published step each one projects onto.
  //
  // FILED ON 'roles' RATHER THAN A NEW SECTION KEY, for the reason this file's header gives about
  // the Recruitment group: a new key would create a checkbox in /admin/team/roles that nothing
  // enforces, and — because a section nobody has been granted is a section nobody holds — it would
  // hide this page from every restricted admin on the day it shipped. The page's own gate is
  // can(user, 'roles.view') || can(user, 'roles.edit'), so 'roles' is EXACTLY the population the
  // door admits: nobody is offered a link that bounces them, and nobody who may open it is hidden
  // from it.
  { id: 'talent-pipeline', label: 'Evaluation pipeline', href: '/admin/talent/pipeline', icon: 'grid', section: 'roles' },
  { id: 'team-roles', label: 'Custom Roles', href: '/admin/team/roles', icon: 'shield', section: 'team_roles' },
  { id: 'departments', label: 'Departments', href: '/admin/departments', icon: 'grid', section: 'departments' },
  // THE ORGANISATION LAYER'S SECOND SURFACE, and until this entry it was reachable only by typing
  // the URL or by finding it on the /admin/setup checklist. src/lib/org-structure.ts is the writer
  // for org_teams, org_positions and org_employee_assignments — the tables src/lib/org-chart.ts
  // reads to draw the Team dimension of /portal/organization — so a page nobody can find is a team
  // dimension that stays structurally empty. Filed BESIDE Departments because they are the same
  // layer (where a seat is, and who is in it) and on the SAME section key, so the population that
  // is offered this link is exactly the population already offered Departments: no new disclosure.
  //
  // The section is the menu's gate, not the page's. middleware.ts has no PATH_SECTION entry for
  // /admin/org, and the page guards itself — `admin.access` to read, `employee.manage` to change
  // anything — so a reader without that capability gets the page in read-only form and is told so.
  // It is NOT an authorization screen: posting somebody to a team grants nothing, capabilities
  // still come from auth/permissions.ts and relationships from org-graph.ts.
  { id: 'org-structure', label: 'Teams & Positions', href: '/admin/org/structure', icon: 'users', section: 'departments' },
  { id: 'events', label: 'Events', href: '/admin/events', icon: 'calendar', section: 'events' },
  { id: 'forms', label: 'Forms', href: '/admin/forms', icon: 'document', section: 'content' },
  { id: 'products', label: 'Products', href: '/admin/products', icon: 'package', section: 'products' },
  {
    groupId: 'visvambhara-group',
    // Labelled for the LINE, not for one of its two programmes. The group holds the Akasha-Q public
    // page as well, and a sidebar reading "Visvambhara > Akasha-Q public page" renders Akasha-Q as a
    // child of the swarm — the exact framing the separation removed. groupId is unchanged so no
    // stored menu state moves.
    label: 'Restricted research',
    icon: 'package',
    children: [
      { id: 'visvambhara-public', label: 'Public page', href: '/products/visvambhara', icon: 'globe', section: 'products' },
      // Same id as the entry in the Access & Hardship group above — duplicated in the layout today and
      // reproduced here so the menu is unchanged. Both are gated identically, so the duplication is
      // cosmetic; collapsing it is a product decision, not a permissions one.
      { id: 'visvambhara-access', label: 'Access control', href: '/admin/visvambhara-access', icon: 'shield', section: 'settings' },
      // Akasha-Q is a separate programme with its own public page, gated by the SAME approval record
      // as Viśvambhara — one access list, two programmes. It sits in this group for that reason, not
      // because it is part of the swarm.
      { id: 'akasha-q-public', label: 'Akasha-Q public page', href: '/products/akasha-q', icon: 'globe', section: 'products' },
    ],
  },
  { id: 'content', label: 'Content Pages', href: '/admin/content', icon: 'document', section: 'content' },
  // THE ONLY SURFACE THAT CAN PUT A MENTOR ON THE MARKETPLACE, and it had no entry here at all.
  // /portal/mentors renders the grid and /portal/mentors/[slug] takes the booking, both linked from
  // the portal — but `mentors` had no INSERT reachable from any menu, so the marketplace could only
  // ever render empty and every booking screen was unreachable by construction. The page also holds
  // the other half nobody could find: pendingSessions(), the queue where a booking request is
  // answered. A request a learner can send and no admin is shown is the same broken promise.
  //
  // Gated on `content` because that mirrors the door: the page asks for `admin.access` to open and
  // `content.edit` before it will create, verify or de-list anybody. middleware.ts has no
  // PATH_SECTION entry for /admin/mentors, so the page's own guard is the lock and this is the menu.
  { id: 'mentors', label: 'Mentor marketplace', href: '/admin/mentors', icon: 'users', section: 'content' },
  { id: 'knowledge', label: 'Knowledge', href: '/admin/knowledge', icon: 'grid', section: 'lms' },
  { id: 'assessments', label: 'Assessments', href: '/admin/assessments', icon: 'document', section: 'lms' },
  { id: 'tutor', label: 'AI Tutor (Ask Aquin)', href: '/admin/tutor', icon: 'chat', section: 'audit' },
  { id: 'admissions', label: 'Admissions', href: '/admin/admissions', icon: 'inbox', section: 'applications' },
  { id: 'enrolment', label: 'Enrolment & records', href: '/admin/enrolment', icon: 'users', section: 'applications' },
  // 'billing' is listed TWICE in the layout's NAV_SECTION map — 'applications' first, 'finance' later.
  // An object literal keeps the last one, so 'finance' is what the sidebar actually uses today and
  // what is reproduced here. Reading only the first line would have quietly widened this to every
  // recruiter and reviewer.
  { id: 'billing', label: 'Payments & refunds', href: '/admin/billing', icon: 'chart', section: 'finance' },
  { id: 'schedule', label: 'Schedule & deadlines', href: '/admin/schedule', icon: 'document', section: 'lms' },
  { id: 'credentials', label: 'Credentials', href: '/admin/credentials', icon: 'shield', section: 'audit' },
  // CREDENTIAL RECOGNITION AND TRANSFER — prior learning brought in from elsewhere. Orphaned, and the
  // page still declares `activeNav="credential-transfer"`, so the sidebar entry it was written for
  // existed once and went missing. 'audit' beside Credentials, which no built-in role but super_admin
  // holds; the page's own gate is "signed in and not an applicant", so the section only narrows it.
  { id: 'credential-transfer', label: 'Credential transfer', href: '/admin/credential-transfer', icon: 'shield', section: 'audit' },
  { id: 'proctoring', label: 'Proctoring (ATLAS)', href: '/admin/proctoring', icon: 'shield', section: 'tests_proctoring' },
  { id: 'search', label: 'Search index', href: '/admin/search', icon: 'grid', section: 'audit' },
  { id: 'learning-analytics', label: 'Learning analytics', href: '/admin/learning-analytics', icon: 'chart', section: 'audit' },
  { id: 'user-settings', label: 'User settings', href: '/admin/user-settings', icon: 'cog', section: 'audit' },
  { id: 'xp-config', label: 'Gamification', href: '/admin/xp-config', icon: 'chart', section: 'audit' },
  { id: 'notification-log', label: 'Notifications log', href: '/admin/notification-log', icon: 'bell', section: 'audit' },
  { id: 'community-moderation', label: 'Discussion moderation', href: '/admin/community-moderation', icon: 'message-circle', section: 'discussion' },
  { id: 'moderation-live', label: 'Live safety', href: '/admin/moderation-live', icon: 'shield', section: 'discussion' },
  // FLAGGED CONTENT AND BLOCKED DOMAINS — the queue where a reported post is resolved or dismissed
  // and a domain is blocked. The page already declares `activeNav="moderation"`, which is the fossil
  // of a sidebar entry that was lost: the layout was highlighting a tab that no longer existed. Third
  // of the three moderation surfaces and gated identically to the other two, on 'discussion' —
  // strictly narrower than the page's own gate, which is "signed in and not an applicant".
  { id: 'moderation', label: 'Flagged content', href: '/admin/moderation', icon: 'shield', section: 'discussion' },
  { id: 'campus', label: 'Campus content', href: '/admin/campus', icon: 'globe', section: 'settings' },
  { id: 'animations', label: 'Teaching board', href: '/admin/animations', icon: 'grid', section: 'lms' },
  { id: 'vod', label: 'Recordings & VOD', href: '/admin/vod', icon: 'document', section: 'lms' },
  { id: 'i18n', label: 'Translations', href: '/admin/i18n', icon: 'globe', section: 'content' },
  { id: 'accessibility', label: 'Accessibility', href: '/admin/accessibility', icon: 'shield', section: 'content' },
  { id: 'learning', label: 'Learning runtime', href: '/admin/learning', icon: 'chart', section: 'audit' },
  { id: 'render-policy', label: 'Rendering policy', href: '/admin/render-policy', icon: 'grid', section: 'settings' },
  { id: 'offline', label: 'Offline packages', href: '/admin/offline', icon: 'package', section: 'audit' },
  { id: 'sync', label: 'Knowledge sync', href: '/admin/sync', icon: 'shield', section: 'audit' },
  { id: 'rbac', label: 'Access / RBAC', href: '/admin/rbac', icon: 'shield', section: 'team_roles' },
  { id: 'observability', label: 'Observability', href: '/admin/observability', icon: 'shield', section: 'settings' },
  { id: 'jobs', label: 'Background jobs', href: '/admin/jobs', icon: 'package', section: 'settings' },
  { id: 'hardening', label: 'Hardening & ops', href: '/admin/hardening', icon: 'shield', section: 'settings' },
  // The incident board — what is broken, right now, in one view. 'settings' for the same reason as
  // every other operator screen here: no built-in role but super_admin holds it, and the page itself
  // asks for `administer` on the platform, so the link is never offered more widely than the lock
  // behind it allows. An operator screen with no sidebar entry is a screen nobody opens at 2am.
  { id: 'ops', label: 'Ops console', href: '/admin/ops', icon: 'chart', section: 'settings' },
  { id: 'backup', label: 'Backup & integrity', href: '/admin/backup', icon: 'package', section: 'settings' },
  { id: 'users', label: 'Users', href: '/admin/users', icon: 'users', section: 'users' },
  { id: 'analytics', label: 'Analytics', href: '/admin/analytics', icon: 'chart', section: 'audit' },
  // Every recorded activity, and the digest of what was too routine to push. Previously the page
  // existed but nothing linked to it, so the feed was written and never read.
  { id: 'activity', label: 'Activity', href: '/admin/activity', icon: 'inbox', section: 'audit' },
  { id: 'audit', label: 'Audit Log', href: '/admin/audit', icon: 'shield', section: 'audit' },
  // FORENSIC ACCESS TO PRIVATE CHAT, AND EVERY VIEW OF IT IS LOGGED. Orphaned until now, which is
  // the wrong kind of quiet for a surface like this: an unlinked forensic console is not safer, it is
  // merely undiscovered, and the people who should be able to audit it did not know it existed.
  // /admin/audit is mapped to the 'audit' section in src/middleware.ts by longest-prefix match and
  // the page then asks can(user, 'audit.view') for itself, so the menu, the door and the page all ask
  // one question. The entry is NOT what protects the contents; the logged read is.
  { id: 'audit-chat', label: 'Chat audit (logged)', href: '/admin/audit/chat', icon: 'shield', section: 'audit' },
  // PROGRAMME OVERSIGHT FOR THE WELLNESS PROGRAMME — AGGREGATE ONLY, AND THAT IS THE WHOLE PAGE.
  // There is no query behind this link that returns a row per person: no name, no user id, no cycle,
  // no symptom, no message, no drill-down and no "view as user". Every figure comes from the four
  // oversight functions in src/lib/wellness.ts, which withhold anything covering fewer than MIN_GROUP
  // distinct people AND drop the surviving categories with it, so a total cannot be differenced back
  // into the ones held back. Gated on 'audit' — super_admin alone among built-in roles — which is
  // narrower than the page's own can(user, 'audit.view'). Linking it changes nobody's access.
  { id: 'wellness', label: 'Wellness oversight (aggregate)', href: '/admin/wellness', icon: 'chart', section: 'audit' },
  // Universal (see UNIVERSAL_NAV_IDS), so the section is only a fallback — but it is deliberately
  // 'dashboard' and not 'audit'. This is the person's OWN notification inbox, not the admin log at
  // /admin/notification-log; gating it on 'audit' would hide everybody's inbox from everybody the day
  // the universal set is trimmed.
  { id: 'notifications', label: 'Notifications', href: '/admin/notifications', icon: 'bell', section: 'dashboard' },
  { id: 'settings', label: 'Settings', href: '/admin/settings', icon: 'cog', section: 'settings' },
  // THE PERMISSION EDITOR AND THE FACE-SIGN-IN SETTINGS. Both live UNDER /admin/settings, which
  // src/middleware.ts already maps to the 'settings' section by longest-prefix match, so these two
  // entries name the gate the door applies rather than inventing a second one. /admin/settings/
  // permissions additionally asks can(user, 'settings.edit') in its own frontmatter — strictly
  // narrower — and /admin/settings/face asks nothing beyond a session, so the section is the lock.
  // Neither was linked from anywhere: the screen that decides who may do what was reachable only by
  // typing its address.
  { id: 'settings-permissions', label: 'Permission editor', href: '/admin/settings/permissions', icon: 'shield', section: 'settings' },
  { id: 'settings-face', label: 'Face sign-in', href: '/admin/settings/face', icon: 'shield', section: 'settings' },
  // CUSTOM SECTIONS. Orphaned, and the page declares `activeNav="sections"` — another entry the
  // hand-maintained list lost. 'settings' is the narrowest honest home: the page's own gate is
  // "signed in and not an applicant", which is far wider than anything that should be offered a
  // structural editor, and no built-in role but super_admin holds 'settings'.
  { id: 'sections', label: 'Custom sections', href: '/admin/sections', icon: 'grid', section: 'settings' },
  // LTI 1.1 INTEGRATIONS. The page asks can(user, 'settings.edit') on its own first lines, so this
  // entry mirrors that exactly; there is no PATH_SECTION entry for /admin/lti in src/middleware.ts,
  // which is why the page carries its own gate and why the menu must agree with the page rather than
  // with the door.
  { id: 'lti', label: 'LTI integrations', href: '/admin/lti', icon: 'package', section: 'settings' },
  // SOS AND PROXIMITY — emergency events raised from the app, and the last recorded location of the
  // people who raised them. Orphaned, and the page declares `activeNav="sos"`.
  //
  // 'settings' — super_admin alone among built-in roles — and NOT anything wider, DELIBERATELY. The
  // page itself gates on "signed in and not an applicant", which would show live staff locations to
  // every recruiter, reviewer, editor and marketing account with a console login. That is a real
  // finding about the PAGE and it is reported rather than fixed here, because a nav module must not
  // become the lock: this entry narrows who is OFFERED the door and changes nothing about who can
  // open it by typing the address. The page needs `locations.view` (super_admin only today) as its
  // own first await.
  { id: 'sos', label: 'SOS and safety', href: '/admin/sos', icon: 'shield', section: 'settings' },
  // PAYMENTS THAT TOOK MONEY AND STUCK. The page asks can(user, 'payments.retry'), which is held by
  // super_admin ALONE — hr holds payments.view and payments.refund and NOT retry. So the section here
  // is 'settings' and not 'finance': 'finance' would put this link in the hr sidebar and bounce them
  // to /admin on click, which is precisely the menu-disagrees-with-the-lock defect this module
  // exists to remove. Somebody paid and got nothing; an unlinked console meant nobody went looking.
  { id: 'paid-stuck', label: 'Stuck payments', href: '/admin/paid-stuck', icon: 'package', section: 'settings' },
  { id: 'diagnostics', label: 'Diagnostics', href: '/admin/diagnostics', icon: 'shield', section: 'settings' },
];

// ---------------------------------------------------------------------------------------------
// Integrity of the catalogue itself.
//
// A `section` pointing at a key the registry does not define is the same failure as the old unmapped
// entry: no role can ever be granted it, so the link is hidden from every restricted admin forever
// while looking perfectly fine in source. It is checked once, at module load, and reported — both to
// the log and to /admin/access-preview, which is the screen whose job is to notice.
// ---------------------------------------------------------------------------------------------

/** Every entry, groups flattened, with the group heading it appears under (null at top level). */
export function flattenNav(entries: AdminNavEntry[] = ADMIN_NAV): (AdminNavItem & { group: string | null })[] {
  const out: (AdminNavItem & { group: string | null })[] = [];
  for (const entry of entries || []) {
    if (isNavGroup(entry)) {
      for (const child of entry.children || []) out.push({ ...child, group: entry.label });
    } else if (entry) {
      out.push({ ...entry, group: null });
    }
  }
  return out;
}

/** Section keys named by the nav that the registry does not define. Should always be empty. */
export function danglingNavSections(entries: AdminNavEntry[] = ADMIN_NAV): { id: string; section: string }[] {
  const known = new Set(ALL_ADMIN_SECTION_KEYS);
  return flattenNav(entries)
    .filter((item) => !item.section || !known.has(item.section))
    .map((item) => ({ id: item.id, section: String(item.section || '') }));
}

/**
 * The mirror image: a section the permission editor can grant that no nav entry points at. Granting
 * it puts no link in anybody's sidebar — harmless when the page is reached another way, a dead end
 * when it is not.
 */
export function unusedSectionKeys(entries: AdminNavEntry[] = ADMIN_NAV): string[] {
  const used = new Set(flattenNav(entries).map((item) => item.section));
  return ALL_ADMIN_SECTION_KEYS.filter((k) => !used.has(k));
}

/** Computed once per process, exported so a page can render it instead of only a log line reading it. */
export const NAV_SECTION_PROBLEMS: { id: string; section: string }[] = danglingNavSections(ADMIN_NAV);
if (NAV_SECTION_PROBLEMS.length > 0) {
  logEvent('warn', 'admin.nav.dangling-sections', {
    count: NAV_SECTION_PROBLEMS.length,
    entries: NAV_SECTION_PROBLEMS.map((p) => p.id + ' -> ' + p.section).join(', '),
  });
}

// ---------------------------------------------------------------------------------------------
// The pure core. No database, no session — safe to unit test, and safe to call once per role on a
// page that has to describe all of them.
// ---------------------------------------------------------------------------------------------

/** Wildcard-aware membership, matching holdsPermission() in the registry. */
function holds(permissions: Set<string>, key: string): boolean {
  return permissions.has(WILDCARD) || permissions.has(key);
}

/**
 * Is this ONE entry offered to somebody holding `permissions`?
 *
 * Universal entries always. Otherwise `<section>.view` must be held — and an entry with no section at
 * all is hidden, which is the fail-closed direction: forgetting to describe a new entry under-exposes
 * it instead of showing it to everyone.
 *
 * `<section>.view` is not a shape invented here. It is the same key seedCatalogueRows() writes into
 * permission_catalogue and the same one customRoleKeys() derives from a role_permissions page-key
 * row, so the sidebar, the permission editor and the resolver all name one ability the same way.
 */
export function canSeeNavItem(item: AdminNavItem, permissions: Set<string>): boolean {
  if (!item || !item.id) return false;
  if (UNIVERSAL_NAV_IDS.has(item.id)) return true;
  if (!item.section) return false;
  return holds(permissions, item.section + '.view');
}

/**
 * THE ONE IMPLEMENTATION. Filter a nav tree down to what a given permission set may see.
 *
 * Pure on purpose: /admin/access-preview needs the answer for a ROLE, which has no session and no
 * user id to resolve, and the only way for that screen to be believed is for it to run the same code
 * the sidebar runs — not a second copy that drifts, and not a regex reading the layout's source.
 *
 * A GROUP WITH NO VISIBLE CHILDREN IS DROPPED. An expandable heading that opens onto nothing tells
 * somebody a section exists while refusing to let them into it, which is worse than not mentioning it.
 *
 * @param sections    the nav tree to filter — pass ADMIN_NAV unless you are testing.
 * @param permissions permission keys, e.g. 'applications.view'. WILDCARD ('*') means everything.
 */
export function navForPermissions(
  sections: AdminNavEntry[],
  permissions: Iterable<string> | Set<string> | null | undefined,
): AdminNavEntry[] {
  const held = permissions instanceof Set ? permissions : new Set<string>(permissions || []);
  const out: AdminNavEntry[] = [];
  for (const entry of sections || []) {
    if (!entry) continue;
    if (isNavGroup(entry)) {
      const children = (entry.children || []).filter((c) => canSeeNavItem(c, held));
      if (children.length === 0) continue;
      out.push({ ...entry, children });
    } else if (canSeeNavItem(entry, held)) {
      out.push(entry);
    }
  }
  return out;
}

/**
 * What a BUILT-IN role may VIEW, with no database: the per-role section defaults (ROLE_SECTIONS, via
 * defaultSectionKeysForRole) written as `<section>.view` so the whole module speaks one vocabulary.
 *
 * WHY THE GRANULAR MATRIX IS DELIBERATELY NOT FOLDED IN. PERMS_BY_ROLE is the other built-in matrix,
 * and it is tempting to union the two — a role that holds `roles.view` surely may see the Roles link.
 * It may not, and shipping that would have put dead links in the sidebar: `reviewer` and `editor` both
 * hold `roles.view` in PERMS_BY_ROLE, neither has `roles` in ROLE_SECTIONS, and middleware.ts gates
 * /admin/roles on the SECTION via getViewableSectionKeys — so the click ends at
 * /admin?denied=roles. The two matrices disagree, the section one is the one the door enforces, and a
 * menu that offers what the door refuses is worse than a menu that stays quiet. Read this as: the nav
 * mirrors the lock, and the disagreement between the two matrices is a real finding for someone to
 * settle in permissions.ts, not something for this module to paper over.
 *
 * A ROLE WITH NO SECTION LIST GETS NOTHING HERE, which is a deliberate and narrow tightening.
 * defaultSectionKeysForRole() returns null for two different situations: super_admin (unrestricted on
 * purpose, handled first and given the wildcard) and a role with no ROLE_SECTIONS entry — an unknown
 * value written straight into the database, or a renamed role left behind in the data. The old sidebar
 * read that second null as "do not restrict" and would have handed such an account the entire menu.
 * Nothing is exposed by that today, because canOpenAdmin() refuses any role that does not hold
 * admin.access before the layout ever renders — but that gate was then the only thing standing there,
 * and a menu should not be relying on it.
 */
export function navPermissionsForRole(role: string | null | undefined): Set<string> {
  const set = new Set<string>();
  const key = String(role || '').trim();
  if (!key) return set;

  // super_admin holds everything, including permissions invented next week. Same meaning the registry
  // gives WILDCARD, so the two never disagree about what "super admin" means.
  if (key === 'super_admin') { set.add(WILDCARD); return set; }

  const sections = defaultSectionKeysForRole(key);
  if (sections === null) return set;
  for (const s of sections) set.add(s + '.view');
  return set;
}

/**
 * The sidebar a built-in role would be handed, with no session and no database.
 *
 * This is what /admin/access-preview should call. It describes the BUILT-IN role only — a person also
 * assigned a custom role gets at least this and possibly more, which buildAdminNav() resolves for real.
 */
export function navForRole(role: string | null | undefined, sections: AdminNavEntry[] = ADMIN_NAV): AdminNavEntry[] {
  return navForPermissions(sections, navPermissionsForRole(role));
}

/** Dashboard and Notifications, taken from the catalogue so their labels and hrefs live in one place. */
export function failsafeNav(sections: AdminNavEntry[] = ADMIN_NAV): AdminNavEntry[] {
  const out: AdminNavEntry[] = [];
  for (const id of FAILSAFE_NAV_IDS) {
    const found = (sections || []).find((e) => !isNavGroup(e) && (e as AdminNavItem).id === id);
    if (found) out.push(found);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The answer for a PERSON.
// ---------------------------------------------------------------------------------------------

/** Satisfied by `Astro.locals.user` — the drizzle users row, so there is no second user query. */
export interface AdminNavUser {
  id?: string | null;
  role?: string | null;
  isActive?: boolean | null;
}

/**
 * The nav tree this specific person should see.
 *
 * The identity, the built-in role and the list of custom roles come from resolvePermissions()
 * (src/lib/auth/registry.ts). What each custom role actually grants comes from permissionsForRole(),
 * which returns the explicit grants in role_permission_grants UNION the page-key rows /admin/team/roles
 * writes into role_permissions — so a role created in the admin panel produces navigation with NO code
 * change. That was impossible before: the sidebar consulted only getViewableSectionKeys(), which never
 * looks at the registry's grants table at all.
 *
 * THE BRANCHES MIRROR THE DOOR, deliberately, because the menu must not offer what middleware.ts will
 * refuse:
 *   super_admin        -> everything (WILDCARD)
 *   >= 1 custom role   -> exactly what those roles grant, plus dashboard
 *   otherwise          -> the built-in role's ROLE_SECTIONS defaults
 * That is getViewableSectionKeys()'s own structure, in permission vocabulary, with the registry's
 * grants added to the middle branch.
 *
 * THE ONE PLACE THE MENU CAN STILL LEAD SOMEWHERE THE DOOR REFUSES, stated plainly rather than
 * discovered later: a permission granted ONLY through role_permission_grants (the registry's own
 * table) produces a link here, but middleware.ts still asks getViewableSectionKeys(), which reads only
 * role_permissions — so that link redirects to /admin?denied=<section>. Granting through the section
 * matrix in /admin/team/roles is unaffected and works end to end today. This is the SAME seam
 * registry.ts already documents for admin.access at canOpenAdmin(), and closing it is one change in
 * one place, for a human to make deliberately: have the middleware permission gate resolve through the
 * registry too. Until then, prefer the section matrix when granting.
 *
 * A CUSTOM ROLE ONLY ADDS to what that role itself grants; it never subtracts from another role.
 * Assigning somebody a custom role does REPLACE their built-in section defaults, which is what the
 * door has always done — a custom role is the precise override, not a supplement.
 *
 * PASS `locals`. resolvePermissions memoises per request on Astro.locals, so a page that also checks
 * permissions in its own frontmatter pays for one lookup rather than two.
 *
 * FAILS CLOSED at every step: no session, a resolve that answered anything other than 'ok' (an
 * outage, a deactivated account, a deleted account with a live cookie), or a thrown anything returns
 * failsafeNav() — Dashboard and Notifications, never the full tree.
 */
export async function buildAdminNav(
  user: AdminNavUser | null | undefined,
  opts: { locals?: any; sections?: AdminNavEntry[] } = {},
): Promise<AdminNavEntry[]> {
  const sections = opts.sections || ADMIN_NAV;
  try {
    if (!user?.id) return failsafeNav(sections);
    const role = String(user.role || '').trim();

    // FAST PATH, and the reason it is safe to take: super_admin is unrestricted in BOTH systems — the
    // wildcard in the registry, and the `null` (no filtering) getViewableSectionKeys returns — and a
    // custom role cannot narrow that. No database read can change the answer, so none is made. This
    // keeps every page load by the people who load the console most at zero extra queries, which is
    // what the sidebar costs today and is worth preserving on a database billed by compute time.
    // isActive is still checked: a deactivated account keeps its role, and resolvePermissions would
    // have refused it. `=== true`, not `!== false`. Astro.locals.user is the full users row and validateSession()
    // already deletes the session of a deactivated account, so the fast path still costs zero
    // queries for the real caller. A caller passing a PARTIAL user ({ id, role }) has no isActive to
    // check, and reading "absent" as "active" is how a fast path hands the whole console to an
    // account somebody deactivated an hour ago. Absent now falls through to resolvePermissions,
    // which reads is_active from the database and answers correctly either way.
    if (role === 'super_admin' && user.isActive === true) {
      return navForPermissions(sections, navPermissionsForRole('super_admin'));
    }

    const resolved = await resolvePermissions(String(user.id), { locals: opts.locals });

    // ANY answer that is not 'ok' means the resolver DECLINED to say what this person holds, and its
    // permission set is empty in every one of those cases. Trusting `degraded` alone was a fail-OPEN
    // hole: denied() marks 'not-found' and 'account-disabled' as degraded=false — they are honest
    // answers, not outages — so both fell through to the branch below, which throws the resolver's
    // answer away and recomputes the menu from `user.role` on the session object. A deactivated HR
    // account got the full 34-entry HR sidebar; an account deleted mid-session got the sidebar of
    // whatever role its stale cookie still claimed. Neither could open the pages behind those links,
    // but the link list itself is the disclosure this module exists to withhold.
    if (resolved.reason !== 'ok') {
      // Said out loud, with the reason: an empty sidebar and no explanation reads as a permissions
      // problem and sends somebody looking in the wrong place for hours. 'lookup-failed' is an
      // outage; 'account-disabled' and 'not-found' are a stale session and want a different fix.
      logEvent('warn', 'admin.nav.not-resolved', {
        userId: String(user.id),
        role: role || null,
        reason: resolved.reason,
        degraded: resolved.degraded,
      });
      return failsafeNav(sections);
    }

    if (resolved.customRoles.length === 0) {
      // resolved.role, NOT `resolved.role || role`. Past this point the resolver answered 'ok', so
      // it read users.role from the database — that is the authoritative value, and the one the door
      // enforces against. Falling back to the role on the session object would let a stale or
      // tampered cookie name a wider role than the account actually has and get a wider menu for it.
      // A null here means the stored role is blank, and navPermissionsForRole() answers that with an
      // empty set: nothing but the universal entries, which is the correct answer to "no role".
      return navForPermissions(sections, navPermissionsForRole(resolved.role));
    }

    // 'dashboard' unconditionally, exactly as getViewableSectionKeys does for anyone holding a custom
    // role. It is universal in the nav anyway, so this only matters if that ever changes — and then it
    // should still match the door rather than quietly differ from it.
    const held = new Set<string>(['dashboard.view']);
    if (resolved.permissions.has(WILDCARD)) held.add(WILDCARD);
    for (const custom of resolved.customRoles) {
      // Grants UNION the section matrix, per role. permissionsForRole() logs and returns [] on
      // failure, so a broken read shrinks the menu; it can never grow it.
      for (const grant of await permissionsForRole(custom.id)) held.add(grant.key);
    }
    return navForPermissions(sections, held);
  } catch (e: any) {
    logEvent('error', 'admin.nav.failed', { userId: String(user?.id || ''), message: reason(e) });
    return failsafeNav(sections);
  }
}
