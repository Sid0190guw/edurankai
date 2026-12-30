// src/lib/needs/requirement-route.ts — WHO A REQUIREMENT GOES TO (Directive XXIII-21, slice N1).
//
// Each category names the kinds of authority it goes to, in order (CATEGORY_DEFS in
// src/lib/needs/requirement-rule.ts). This file finds the people, from the organisation graph and the
// desks' approval-owner edges, at the moment it is asked. It never names a fixed person and has no
// fallback to a role name: a kind with nobody behind it says why, in words, and stays on the route so the
// page can show who is missing.
//
//   unit_authority    a person's reporting manager (getManager); the head of a department, or of the
//                     department a team or a position belongs to (getDepartmentHead); a project's manager
//                     (getProjectManager). The whole organisation has none.
//   senior_authority  the person the unit authority reports to; with no unit authority, the owner of the
//                     'requirements.executive' approval domain, as executive approval is routed by the
//                     workflow engine ('<domain>.executive').
//   hr_desk, technical, finance
//                     the owner of the HR, IT or finance desk, exactly as a support ticket of that kind is
//                     routed (resolveDeskRoute in src/lib/helpdesk.ts).
//   procurement       the owner of the 'procurement' approval domain, the purchase chain's own rung.
//   learning, recognition, security, compliance
//                     the owner of 'requirements.<kind>'. Recorded as an approval-owner edge, as every
//                     desk is; until one is, the route says nobody is recorded for it.
//
// THIS DECIDES NOTHING ABOUT ACCESS. The people it names may see the requirement and take its decisions;
// nothing here changes what anybody may open anywhere else.
//
// "NOBODY" AND "COULD NOT BE READ" ARE DIFFERENT ANSWERS. The graph's readers answer null on their own
// failures, which would be written onto the requirement as "no reporting manager is recorded" and send
// it to the next person on its route. So the whole route is worked out inside graphReadsChecked(): when
// any read failed, the answer is `unread`, and the store saves nothing on it.
import { isInitialized, getManager, getDepartmentHead, getProjectManager, getApprovalOwner, graphReadsChecked, type OrgPerson } from '@/lib/org-graph';
import { resolveDeskRoute } from '@/lib/helpdesk';
import {
  categoryDef, legLabel, legDomain, dedupeRoute, isUuid, normId,
  type ResolvedLeg, type RouteLeg,
} from '@/lib/needs/requirement-rule';

/** What the route is worked out from: the unit, as the store read it. */
export interface RouteUnit {
  level: string;
  unitId: string;
  /** The department the unit belongs to: its own for a department, its team's or position's otherwise. */
  departmentId: string | null;
  /** The person, for a requirement about one person. */
  subjectEmployeeId: string | null;
}

export interface RouteAnswer {
  legs: ResolvedLeg[];
  /** Set when no leg could be worked out at all (the graph is not set up, or could not be read). */
  note: string | null;
  /** A read of the graph failed: the legs say nobody, and that is not known. Nothing may be saved on it. */
  unread: boolean;
}

export const GRAPH_NOT_SET_UP = 'The organisation graph is not set up yet, so nobody can be found for this.';
export const GRAPH_UNREAD = 'The organisation graph could not be read just now, so nobody was found for this.';

const person = (leg: RouteLeg, p: OrgPerson | null, why: string): ResolvedLeg => {
  const id = normId(p?.employeeId);
  return isUuid(id)
    ? { leg, employeeId: id, userId: isUuid(normId(p?.userId)) ? normId(p?.userId) : null, name: p?.fullName || null, why: null }
    : { leg, employeeId: null, userId: null, name: null, why };
};

const nobodyFor = (domain: string): string => 'No owner is recorded for ' + domain + ' (an approval-owner edge in the organisation graph).';

async function unitAuthority(unit: RouteUnit): Promise<ResolvedLeg> {
  if (unit.level === 'enterprise') return person('unit_authority', null, 'An organisation-wide requirement has no unit authority; the senior authority answers for it.');
  if (unit.level === 'individual') {
    const m = isUuid(unit.subjectEmployeeId) ? await getManager(unit.subjectEmployeeId) : null;
    return person('unit_authority', m, 'No reporting manager is recorded for them.');
  }
  if (unit.level === 'project') {
    const pm = await getProjectManager(unit.unitId);
    return person('unit_authority', pm, 'No project manager is recorded for this project.');
  }
  // A department, or a team or a position, which answers through its department.
  const dept = String(unit.departmentId || '').trim();
  if (!dept) {
    return person('unit_authority', null, unit.level === 'department'
      ? 'That department could not be identified.'
      : 'It belongs to no department, so there is no department head to ask.');
  }
  const head = await getDepartmentHead(dept);
  return person('unit_authority', head, 'No head is recorded for its department.');
}

async function seniorAuthority(ua: ResolvedLeg): Promise<ResolvedLeg> {
  if (ua.employeeId) {
    const up = await getManager(ua.employeeId);
    return person('senior_authority', up, 'Nobody is recorded above ' + (ua.name || 'the unit authority') + '.');
  }
  const exec = await getApprovalOwner('requirements.executive');
  return person('senior_authority', exec, nobodyFor('requirements.executive'));
}

async function desk(leg: RouteLeg, unit: RouteUnit): Promise<ResolvedLeg> {
  const subject = isUuid(unit.subjectEmployeeId) ? unit.subjectEmployeeId : null;
  if (leg === 'hr_desk' || leg === 'technical' || leg === 'finance') {
    const cat = leg === 'hr_desk' ? 'hr' : leg === 'technical' ? 'it' : 'finance';
    const r = await resolveDeskRoute(cat, subject);
    return r.ok && r.employeeId
      ? { leg, employeeId: normId(r.employeeId), userId: isUuid(normId(r.userId)) ? normId(r.userId) : null, name: r.fullName || null, why: null }
      : { leg, employeeId: null, userId: null, name: null, why: r.routeNote || nobodyFor(String(legDomain(leg))) };
  }
  const domain = String(legDomain(leg));
  const owner = await getApprovalOwner(domain, { employeeId: subject });
  return person(leg, owner, nobodyFor(domain));
}

/**
 * The route for a requirement of this category about this unit, now. Each kind is asked in the
 * category's order; the same person found for two kinds is kept at the first (dedupeRoute).
 */
export async function resolveRequirementRoute(category: string, unit: RouteUnit): Promise<RouteAnswer> {
  const def = categoryDef(category);
  if (!def) return { legs: [], note: 'That is not a category of requirement.', unread: false };
  const nobody = (why: string): ResolvedLeg[] => def.legs.map((leg) => ({ leg, employeeId: null, userId: null, name: null, why }));
  let checked: { value: RouteAnswer; failed: string[] };
  try {
    checked = await graphReadsChecked(async (): Promise<RouteAnswer> => {
      if (!(await isInitialized())) return { legs: nobody(GRAPH_NOT_SET_UP), note: GRAPH_NOT_SET_UP, unread: false };
      const out: ResolvedLeg[] = [];
      let ua: ResolvedLeg | null = null;
      if (def.legs.indexOf('unit_authority') >= 0 || def.legs.indexOf('senior_authority') >= 0) ua = await unitAuthority(unit);
      for (const leg of def.legs) {
        if (leg === 'unit_authority') out.push(ua!);
        else if (leg === 'senior_authority') out.push(await seniorAuthority(ua!));
        else out.push(await desk(leg, unit));
      }
      return { legs: dedupeRoute(out), note: null, unread: false };
    });
  } catch (e: any) {
    // The graph's readers answer null on their own failures; this is anything they could not catch.
    console.error('[requirements] route', e?.cause?.message || e?.message);
    return { legs: nobody(GRAPH_UNREAD), note: GRAPH_UNREAD, unread: true };
  }
  if (checked.failed.length) {
    console.error('[requirements] route: graph reads failed:', checked.failed.join(', '));
    return { legs: nobody(GRAPH_UNREAD), note: GRAPH_UNREAD, unread: true };
  }
  return checked.value;
}

/** For a page: "HR desk: Asha Rao" or "HR desk: nobody, because ...". */
export function legLine(l: ResolvedLeg): string {
  return legLabel(l.leg) + ': ' + (l.employeeId ? (l.name || 'a named person') : 'nobody yet. ' + (l.why || ''));
}
