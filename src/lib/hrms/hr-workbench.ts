// src/lib/hrms/hr-workbench.ts — THE HR WORKBENCH: one person's HR specialisation and the tools that go
// with it, as data. Pure: no database, no request, nothing stored.
//
// WHY THIS EXISTS. The owner asked that a person hired into the HR department find their HR features
// in their own dashboard once onboarding is done, with nobody assigning anything by hand. Almost every
// HR hire is an intern on one of the seventeen specialisation listings (R01 to R17), and an internship
// is refused the HR desk and the admin console by design: interns do not open live employee records.
// What an HR intern CAN use from day one is what the operating books train them on: the 27 calculators
// behind the procedures (17 in src/lib/hrms/workbench.ts, 10 in src/lib/recruitment/workbench.ts),
// worked on fictional or anonymised cases. This file says which of those belong to which
// specialisation, and what that specialisation's duty card says, so the portal page and every door to
// it agree.
//
// WHAT IT NEVER DOES. It grants nothing and appoints nobody. The specialisation card is the HRMS
// directive's PROPOSED template (src/lib/hrms/catalogue-seed.ts says so in its header), and the
// catalogue's "feature" names are mostly not product screens, so they are shown as words, never as
// links. Every tool computes on what is typed into it and stores nothing.
import { TOOLS as HRMS_TOOLS, runTool as runHrmsTool, type ToolSpec, type ToolInput, type ToolResult } from './workbench';
import { TOOLS as RECRUITMENT_TOOLS, runTool as runRecruitmentTool } from '@/lib/recruitment/workbench';
import { SEED_ROWS } from './catalogue-seed';
import { TITLES_REQUIRING_VALIDATION } from './catalogue';
import { HR_SPECIALISATION_LISTINGS } from '@/lib/recruitment/internship-terms';

/** Every calculator, HRMS first, then recruitment. 27 today; the keys never collide (tested). */
export const WORKBENCH_TOOLS: readonly ToolSpec[] = Object.freeze([...HRMS_TOOLS, ...RECRUITMENT_TOOLS]);

const RECRUITMENT_KEYS: ReadonlySet<string> = new Set(RECRUITMENT_TOOLS.map((t) => t.key));

/** Run one calculator by key, whichever bench it lives on. Never throws; an unknown key is an error line. */
export function runWorkbenchTool(key: string, input: ToolInput): ToolResult {
  return RECRUITMENT_KEYS.has(key) ? runRecruitmentTool(key, input) : runHrmsTool(key, input);
}

/**
 * THE TOOLS EACH SPECIALISATION STARTS WITH. Chosen against each seed row's skill and evidence test:
 * R04 schedules a campus drive, so it gets interview slots, availability across time zones and panel
 * effort; R14 calibrates evidence, so it gets the seniority check (which flags reviewers two points
 * apart), competencies and scenarios; R15 benchmarks pay, so it gets the band, package and ledger
 * checks. "All tools" always shows all 27.
 *
 * Where no calculator covers the skill (R07 summarises feedback without identifying anybody; R09 tests
 * an access boundary), the list is short on purpose and the card says the practice is with the mentor.
 */
export const SPECIALISATION_TOOLS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  R01: ['response', 'preparation', 'ladder', 'replan'],
  R02: ['competency', 'experience', 'availability', 'portfolio-request', 'portfolio-status', 'acknowledgements', 'funnel', 'waits'],
  R03: ['scenarios', 'competency', 'seniority', 'panel', 'slots'],
  R04: ['slots', 'availability', 'panel', 'reviewers', 'week', 'funnel'],
  R05: ['ledger', 'timepay', 'preparation'],
  R06: ['scenarios', 'competency'],
  R07: ['preparation'],
  R08: ['funnel', 'cohorts', 'waits'],
  R09: ['preparation'],
  R10: ['package', 'acknowledgements'],
  R11: ['availability', 'competency', 'reviewers', 'week', 'replan'],
  R12: ['band', 'funnel', 'cohorts', 'preparation'],
  R13: ['preparation', 'ladder'],
  R14: ['seniority', 'competency', 'scenarios', 'failure', 'escalation'],
  R15: ['band', 'package', 'timepay', 'incentive', 'contract', 'ledger'],
  R16: ['week', 'slots', 'reviewers', 'panel', 'availability', 'replan'],
  R17: ['waits', 'response', 'replan', 'ladder', 'preparation'],
});

/** Specialisations whose core skill has no calculator yet; their card says so rather than implying one. */
export const SPECIALISATIONS_WITHOUT_A_CORE_TOOL: readonly string[] = Object.freeze(['R07', 'R09']);

export interface SpecialisationMatch {
  key: string;
  /** 'same': the listing is this specialisation. 'close': a person still has to confirm it. */
  match: 'same' | 'close';
}

/**
 * Which specialisation a hired-into listing is, by its slug. Reverses HR_SPECIALISATION_LISTINGS, the
 * one reviewed mapping, so the plan on /admin/recruitment/seats and this page can never disagree.
 */
export function specialisationForSlug(slug: string | null | undefined): SpecialisationMatch | null {
  const s = String(slug || '').trim().toLowerCase();
  if (!s) return null;
  for (const [key, listing] of Object.entries(HR_SPECIALISATION_LISTINGS)) {
    if (listing && listing.slug === s) return { key, match: listing.match };
  }
  return null;
}

export interface SpecialisationCard {
  key: string;
  /** The specialisation as the directive names it, e.g. "Talent Acquisition". */
  name: string;
  skill: string;
  evidenceTest: string;
  /** The catalogue's feature name. A word, never a link: most are not product screens. */
  feature: string;
  action: string;
  fixedDuty: string;
  trigger: string;
  response: string;
  proof: string;
  reviewer: string;
  fallback: string;
  /** R13 to R17: the directive asks for the title to be validated against authorised records. */
  needsTitleValidation: boolean;
  /** No calculator covers this specialisation's core skill yet. */
  noCoreTool: boolean;
}

/** The duty card for one specialisation, from the directive's seed. Null for anything but R01-R17. */
export function specialisationCard(key: string | null | undefined): SpecialisationCard | null {
  const k = String(key || '').trim().toUpperCase();
  if (!SPECIALISATION_TOOLS[k]) return null;
  const row = SEED_ROWS.find((r) => r.role_id === k);
  if (!row) return null;
  return {
    key: k,
    name: row.role,
    skill: row.skill,
    evidenceTest: row.evidence_test,
    feature: row.feature,
    action: row.action,
    fixedDuty: row.fixed_duty,
    trigger: row.dynamic_trigger,
    response: row.response,
    proof: row.proof,
    reviewer: row.reviewer,
    fallback: row.fallback,
    needsTitleValidation: TITLES_REQUIRING_VALIDATION.includes(k),
    noCoreTool: SPECIALISATIONS_WITHOUT_A_CORE_TOOL.includes(k),
  };
}

/** The tool keys a specialisation starts with, in its own order. Empty for an unknown key. */
export function toolKeysFor(key: string | null | undefined): string[] {
  const k = String(key || '').trim().toUpperCase();
  return [...(SPECIALISATION_TOOLS[k] || [])];
}

/**
 * The tools to show, in order. `keys` first in their own order, then — only when `all` — every other
 * tool. A submitted tool is always included, so a result never lands outside the cards (ToolBench
 * shows a result for a tool not on the page as a stray error above them).
 */
export function toolsToShow(keys: readonly string[], all: boolean, activeKey = ''): ToolSpec[] {
  const byKey = new Map(WORKBENCH_TOOLS.map((t) => [t.key, t] as [string, ToolSpec]));
  const out: ToolSpec[] = [];
  const seen = new Set<string>();
  const add = (k: string) => {
    const t = byKey.get(k);
    if (t && !seen.has(k)) { seen.add(k); out.push(t); }
  };
  for (const k of keys) add(k);
  if (all || out.length === 0) for (const t of WORKBENCH_TOOLS) add(t.key);
  if (activeKey) add(activeKey);
  return out;
}
