// src/lib/workforce/portals.ts — ONE PORTAL PER WAY OF WORKING HERE, AND ONE FOR THE PEOPLE WHO LEAD.
//
// Everybody on the register used to land in the same employee screen: an unpaid intern, a freelancer
// paid per deliverable and a permanent employee saw the same payslips, loans and benefits doors, and
// nothing told a contractor where their contract or their payments were. This file decides which
// portal a person belongs to and what each portal holds. It is PURE — no database, no I/O — so the
// rule can be tested on its own and read by the admin screen that explains it.
//
// THE PORTALS
//   employee     permanent, part-time, fixed-term and employer-of-record employees  /portal/employee
//   intern       interns, paid or unpaid, and apprentices                          /portal/intern
//   contract     independent contractors engaged directly or through an agency     /portal/contract
//   freelance    contractors engaged through a freelance marketplace, or recorded as freelance
//                                                                                 /portal/freelance
//   consultant   consultants and advisers                                          /portal/consultant
//   volunteer    volunteers                                                        /portal/volunteer
// and, by LEVEL rather than by engagement:
//   lead         anybody with people under them, and every Lead, Director or C-level role
//                                                                                 /portal/lead
//
// A portal is a doorway, not a permission. Every page a section links to keeps its own server-side
// gate; a contractor who types /portal/employee/payslips still gets that page's own answer. What the
// portal changes is what a person is SHOWN, so nobody is offered a door that is not theirs.
//
// WHERE THE TRACK COMES FROM, in this order:
//   1. the intern decision (src/lib/auth/intern-signals.ts resolveIsIntern, via the workspace) — the
//      one rule every intern gate in the product already uses;
//   2. the classification register, when a human has reviewed it (classification_reviewed_at);
//   3. the free-text employment type ("Freelance", "Contract", "Consultant", "Volunteer");
//   4. the classification register's value even unreviewed, which defaults to 'permanent'.
// "Contract" in free text means the contract portal here. The classification register still has to
// decide whether it is a contractor or a fixed-term EMPLOYEE, and the admin screen says so.

export type Track = 'employee' | 'intern' | 'contract' | 'freelance' | 'consultant' | 'volunteer';
export type LevelBand = 'leadership' | 'lead' | 'professional' | 'trainee';

export const TRACKS: readonly Track[] = ['employee', 'intern', 'contract', 'freelance', 'consultant', 'volunteer'];

export interface TrackSignals {
  isIntern?: boolean | null;
  classification?: string | null;
  classificationReviewedAt?: string | null;
  engagedVia?: string | null;
  employmentType?: string | null;
}

export interface TrackDecision {
  track: Track;
  /** One sentence on why, for the admin screen and for anybody asking "why am I in this portal". */
  basis: string;
}

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();

const EMPLOYEE_KEYS = new Set(['permanent', 'part_time', 'fixed_term', 'eor']);
const INTERN_KEYS = new Set(['intern', 'intern_unpaid', 'apprentice']);

function fromClassification(key: string, engagedVia: string): Track | null {
  if (INTERN_KEYS.has(key)) return 'intern';
  if (EMPLOYEE_KEYS.has(key)) return 'employee';
  if (key === 'contractor') return engagedVia === 'marketplace' ? 'freelance' : 'contract';
  if (key === 'consultant') return 'consultant';
  if (key === 'volunteer') return 'volunteer';
  return null;
}

function fromText(text: string): Track | null {
  const s = text.replace(/[\s_-]+/g, ' ').trim();
  if (!s) return null;
  // \bintern(?!a): "Internal Auditor" is not an intern. The same test the intern gates use.
  if (/\bapprentice/.test(s) || /\bintern(?!a)/.test(s)) return 'intern';
  if (/\bfreelanc/.test(s)) return 'freelance';
  if (/\bvolunteer|\bvoluntary\b/.test(s)) return 'volunteer';
  if (/\bconsultant\b|\bconsulting\b|\badvis[oe]r\b/.test(s)) return 'consultant';
  if (/\bcontractor\b|\bcontract\b|\bretainer\b/.test(s)) return 'contract';
  if (/\bfull time\b|\bpart time\b|\bpermanent\b|\bfixed term\b|\bemployee\b/.test(s)) return 'employee';
  return null;
}

export function resolveTrack(s: TrackSignals | null | undefined): TrackDecision {
  const sig = s || {};
  if (sig.isIntern === true) {
    return { track: 'intern', basis: 'Recorded as an internship or apprenticeship.' };
  }
  const key = norm(sig.classification);
  const via = norm(sig.engagedVia);
  const reviewed = String(sig.classificationReviewedAt ?? '').trim() !== '';
  if (reviewed) {
    const t = fromClassification(key, via);
    if (t) return { track: t, basis: 'From the worker classification register (reviewed).' };
  }
  const t2 = fromText(norm(sig.employmentType));
  if (t2) return { track: t2, basis: 'From the employment type on their record: "' + String(sig.employmentType || '').trim() + '".' };
  const t3 = fromClassification(key, via);
  if (t3) return { track: t3, basis: key === 'permanent' && !reviewed
    ? 'No engagement type is recorded, so the register default (permanent employee) applies.'
    : 'From the worker classification register.' };
  return { track: 'employee', basis: 'No engagement type is recorded, so they are treated as an employee.' };
}

// -------------------------------------------------------------------------------------------------
// LEVEL
// -------------------------------------------------------------------------------------------------

export interface LevelSignals {
  /** roles.level of the role they were hired into: Intern, Apprentice, Junior, Mid, Senior, Lead, Director, C-Level. */
  seniority?: string | null;
  grade?: string | null;
  designation?: string | null;
  /** Anybody recorded under them, by reporting line or a department they head. */
  peopleUnder?: number | null;
}

export interface LevelDecision {
  band: LevelBand;
  label: string;
}

export const LEVEL_LABELS: Readonly<Record<LevelBand, string>> = {
  leadership: 'Leadership',
  lead: 'Lead',
  professional: 'Professional',
  trainee: 'Trainee',
};

export function resolveLevel(s: LevelSignals | null | undefined, track: Track): LevelDecision {
  const sig = s || {};
  const seniority = norm(sig.seniority);
  const words = (norm(sig.designation) + ' ' + norm(sig.grade)).replace(/[\s_-]+/g, ' ');
  const under = Number(sig.peopleUnder) || 0;

  const leadership = seniority === 'c-level' || seniority === 'director'
    || /\bchief\b|\bc level\b|\bcxo\b|\bceo\b|\bcto\b|\bcoo\b|\bcfo\b|\bcio\b|\bfounder\b|\bdirector\b|\bvice president\b|\bvp\b|\bhead of\b/.test(words);
  if (leadership) return { band: 'leadership', label: LEVEL_LABELS.leadership };

  if (seniority === 'lead' || under > 0 || /\blead\b|\bmanager\b|\bsupervisor\b/.test(words)) {
    return { band: 'lead', label: LEVEL_LABELS.lead };
  }
  if (track === 'intern' || seniority === 'intern' || seniority === 'apprentice') {
    return { band: 'trainee', label: LEVEL_LABELS.trainee };
  }
  return { band: 'professional', label: LEVEL_LABELS.professional };
}

/** The leadership portal is for anybody who leads people or holds a leadership role. */
export function hasLeadPortal(level: LevelDecision, peopleUnder: number): boolean {
  return level.band === 'leadership' || level.band === 'lead' || peopleUnder > 0;
}

// -------------------------------------------------------------------------------------------------
// WHAT EACH PORTAL HOLDS
// -------------------------------------------------------------------------------------------------

export interface PortalSection {
  href: string;
  label: string;
  blurb: string;
  /** Path data for a 24x24 stroked glyph. Monochrome, no emoji. */
  glyph: string;
}

export interface PortalDef {
  key: Track | 'lead';
  name: string;
  path: string;
  /** Who it is for, in a sentence. */
  audience: string;
  sections: PortalSection[];
}

const G = {
  tasks: 'M9 11l3 3 8-8M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9',
  projects: 'M3 7h18M3 12h18M3 17h12',
  calendar: 'M4 6h16v14H4zM4 10h16M9 3v4M15 3v4',
  doc: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 13.5a6.5 6.5 0 0 1 3.5 6.5',
  book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 5v16',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  leave: 'M3 12h18M12 3a9 9 0 0 1 0 18M12 3a9 9 0 0 0 0 18',
  money: 'M3 6h18v12H3zM3 10h18M7 15h3',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01',
  shield: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z',
  check: 'M4 12l5 5L20 6',
  report: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.5 2.9 1-6.1L3.2 9.5l6.1-.9z',
  card: 'M3 5h18v14H3zM7 10a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM5.5 16a3.5 3.5 0 0 1 7 0M14 9h5M14 13h4',
  flow: 'M5 5h5v5H5zM14 14h5v5h-5zM10 7.5h4a2 2 0 0 1 2 2V14',
} as const;

const s = (href: string, label: string, blurb: string, glyph: string): PortalSection => ({ href, label, blurb, glyph });

/** Sections every portal on the register shares. */
const COMMON: PortalSection[] = [
  s('/portal/tasks', 'Tasks', 'Work assigned to you, and work you have assigned.', G.tasks),
  s('/portal/employee/projects', 'Projects', 'The projects you are on.', G.projects),
  s('/portal/employee/calendar', 'Calendar', 'Your week at a glance.', G.calendar),
  s('/portal/employee/documents', 'Documents', 'Letters and documents issued to you.', G.doc),
  s('/portal/courses/external', 'Learning library', 'Courses and communities chosen for you.', G.book),
  s('/portal/employee/knowledge', 'Handbook', 'Policies, guides and what to acknowledge.', G.book),
  s('/portal/employee/directory', 'Directory', 'Find a colleague.', G.people),
  s('/portal/employee/profile', 'Profile', 'Your details on record.', G.person),
  s('/portal/employee/conduct', 'HR notices', 'Notices from HR, and your replies.', G.report),
  s('/portal/employee/support', 'Support', 'Ask the people desk.', G.help),
  s('/portal/employee/security', 'Security', 'Sign-in methods and devices.', G.shield),
];

export const PORTALS: Readonly<Record<Track | 'lead', PortalDef>> = {
  employee: {
    key: 'employee', name: 'Employee portal', path: '/portal/employee',
    audience: 'Permanent, part-time, fixed-term and employer-of-record employees.',
    sections: [
      s('/portal/employee/attendance', 'Attendance', 'Check in, check out and breaks.', G.clock),
      s('/portal/employee/leave', 'Leave', 'Apply for leave and see your balance.', G.leave),
      s('/portal/employee/payslips', 'Payslips', 'Your monthly payslips.', G.money),
      s('/portal/employee/benefits', 'Benefits', 'What you are enrolled in.', G.star),
      s('/portal/employee/expenses', 'Expenses', 'Claim what you spent for work.', G.money),
      s('/portal/employee/loans', 'Loans and advances', 'Requests and repayments.', G.money),
      s('/portal/employee/performance', 'Performance', 'Goals, reviews and feedback.', G.chart),
      s('/portal/employee/learning', 'Learning', 'Training assigned to you.', G.book),
      s('/portal/employee/referrals', 'Referrals', 'Refer somebody for an open role.', G.people),
      s('/portal/employee/id-card', 'ID card', 'Your employee ID card.', G.card),
      ...COMMON,
    ],
  },
  intern: {
    key: 'intern', name: 'Intern portal', path: '/portal/intern',
    audience: 'Interns, paid or unpaid, and apprentices.',
    sections: [
      s('/portal/employee/internship', 'My internship', 'Your dates, progress and the record it is measured from.', G.flow),
      s('/portal/employee/reports', 'Daily report', 'File today’s report.', G.report),
      s('/portal/employee/schedule', 'My week', 'Plan your hours for the week.', G.calendar),
      s('/portal/employee/attendance', 'Check in', 'Check in and out.', G.clock),
      s('/portal/employee/credits', 'Credits', 'Your weeks, and why each one counts.', G.check),
      s('/portal/employee/leave', 'Leave', 'Leave moves your end date forward.', G.leave),
      s('/portal/employee/learning', 'Learning', 'Training assigned to you.', G.book),
      s('/portal/employee/evidence', 'Evidence', 'File the evidence for what you did.', G.doc),
      s('/portal/employee/id-card', 'ID card', 'Your ID card.', G.card),
      ...COMMON,
    ],
  },
  contract: {
    key: 'contract', name: 'Contract portal', path: '/portal/contract',
    audience: 'Independent contractors engaged directly or through an agency.',
    sections: [
      s('/portal/employee/contract', 'My contract', 'Your terms, dates and scope.', G.doc),
      s('/portal/employee/timesheet', 'Timesheet', 'Your week, sent for approval.', G.clock),
      s('/portal/employee/evidence', 'Deliverables', 'File the evidence for what you delivered.', G.check),
      s('/portal/employee/wallet', 'Payments', 'Your balance and withdrawals.', G.money),
      s('/portal/employee/expenses', 'Expenses', 'Reimbursable costs agreed in your contract.', G.money),
      ...COMMON,
    ],
  },
  freelance: {
    key: 'freelance', name: 'Freelance portal', path: '/portal/freelance',
    audience: 'Freelancers, engaged per piece of work.',
    sections: [
      s('/portal/employee/contract', 'Engagement terms', 'What you were engaged for, and until when.', G.doc),
      s('/portal/employee/evidence', 'Deliverables', 'File each piece of work you deliver.', G.check),
      s('/portal/employee/timesheet', 'Time log', 'Hours, where your engagement is by the hour.', G.clock),
      s('/portal/employee/wallet', 'Payments', 'Your balance and withdrawals.', G.money),
      ...COMMON,
    ],
  },
  consultant: {
    key: 'consultant', name: 'Consultant portal', path: '/portal/consultant',
    audience: 'Consultants and advisers.',
    sections: [
      s('/portal/employee/contract', 'Consulting agreement', 'Your terms and scope.', G.doc),
      s('/portal/employee/timesheet', 'Time log', 'Sessions and hours, sent for approval.', G.clock),
      s('/portal/employee/wallet', 'Payments', 'Your balance and withdrawals.', G.money),
      s('/portal/employee/expenses', 'Expenses', 'Agreed costs.', G.money),
      ...COMMON,
    ],
  },
  volunteer: {
    key: 'volunteer', name: 'Volunteer portal', path: '/portal/volunteer',
    audience: 'Volunteers.',
    sections: [
      s('/portal/employee/reports', 'Daily report', 'What you did today.', G.report),
      s('/portal/employee/evidence', 'Contributions', 'File what you contributed.', G.check),
      s('/portal/employee/learning', 'Learning', 'Training offered to you.', G.book),
      ...COMMON,
    ],
  },
  lead: {
    key: 'lead', name: 'Leadership portal', path: '/portal/lead',
    audience: 'Anybody with people under them, and every Lead, Director and C-level role.',
    sections: [
      s('/portal/tasks', 'Assign work', 'Give work to anybody under you.', G.tasks),
      s('/portal/manager', 'My team', 'What the people you manage are working on.', G.people),
      s('/portal/employee/reports/team', 'Team reports', 'Daily reports from your people.', G.report),
      s('/portal/employee/attendance/approvals', 'Attendance approvals', 'Corrections and timesheets waiting for you.', G.clock),
      s('/portal/employee/credits/approvals', 'Credit approvals', 'Intern weeks waiting for you.', G.check),
      s('/portal/employee/schedule/approvals', 'Schedule approvals', 'Planned weeks waiting for you.', G.calendar),
      s('/portal/employee/performance', 'Performance', 'Reviews you owe and goals you set.', G.chart),
      s('/portal/approvals', 'All approvals', 'Everything routed to you.', G.check),
      s('/portal/employee/delegation', 'Delegation', 'Hand something over while you are away.', G.flow),
      s('/portal/team', 'Department', 'Capacity and attendance for a department you lead.', G.people),
    ],
  },
};

export function portalFor(track: Track): PortalDef {
  return PORTALS[track];
}

/** Every portal, in the order the admin screen lists them. */
export function allPortals(): PortalDef[] {
  return [...TRACKS.map((t) => PORTALS[t]), PORTALS.lead];
}
