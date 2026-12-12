// src/lib/workforce/portal-identity.ts — WHICH PORTAL THIS SIGNED-IN PERSON BELONGS TO.
//
// The decision itself is pure and lives in portals.ts. This file gathers its inputs for one person:
// their own employee record (through requireEmployee, the gate every personal workforce screen uses),
// the classification fields and the level of the role they were hired into, and how many people are
// under them. It reads nothing about anybody else except that count.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { requireEmployee, type Workspace } from '@/lib/auth/workspace-access';
import {
  resolveTrack, resolveLevel, hasLeadPortal, portalFor,
  type TrackDecision, type LevelDecision, type PortalDef,
} from '@/lib/workforce/portals';
import type { PeopleUnderView } from '@/lib/workforce/people-under';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const why = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');

export interface PortalIdentity {
  workspace: Workspace;
  track: TrackDecision;
  level: LevelDecision;
  portal: PortalDef;
  /** People under them by reporting line (any depth) or a department they head. */
  peopleUnder: number;
  /** The list behind that count, for the Leadership portal. Null when it could not be read. */
  under: PeopleUnderView | null;
  /** The department this person leads, from the SESSION (department heads only). */
  scopeDepartmentId: string | null;
  leadPortal: boolean;
}

export type PortalGate =
  | { ok: true; identity: PortalIdentity }
  | { ok: false; title: string; reason: string; redirect: string | null };

/**
 * The classification fields and the hired-into role's level. These columns are created by modules
 * that bootstrap themselves, so on a database where they were never added the narrower read answers
 * and the decision falls back to the employment type alone — never an error on the page.
 */
async function signalsFor(employeeId: string): Promise<{ classification: string | null; reviewedAt: string | null; engagedVia: string | null; grade: string | null; seniority: string | null }> {
  const none = { classification: null, reviewedAt: null, engagedVia: null, grade: null, seniority: null };
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT e.classification, e.classification_reviewed_at::text AS reviewed_at, e.engaged_via, e.grade,
             (SELECT ro.level FROM applications a JOIN roles ro ON ro.id = a.role_id
               WHERE a.id = e.application_id LIMIT 1) AS seniority
        FROM hr_employees e WHERE e.id = ${employeeId}::uuid LIMIT 1`))[0];
    if (!r) return none;
    return {
      classification: r.classification ? String(r.classification) : null,
      reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      engagedVia: r.engaged_via ? String(r.engaged_via) : null,
      grade: r.grade ? String(r.grade) : null,
      seniority: r.seniority ? String(r.seniority) : null,
    };
  } catch (e: any) {
    if (String(e?.cause?.code || e?.code || '') !== '42703') {
      console.error('[portal-identity] signals', why(e));
      return none;
    }
    // A column is missing on this database. Ask for the one that comes from a table every hire has.
    try {
      const r = rowsOf(await db.execute(sql`
        SELECT (SELECT ro.level FROM applications a JOIN roles ro ON ro.id = a.role_id
                 WHERE a.id = e.application_id LIMIT 1) AS seniority
          FROM hr_employees e WHERE e.id = ${employeeId}::uuid LIMIT 1`))[0];
      return { ...none, seniority: r?.seniority ? String(r.seniority) : null };
    } catch (e2: any) {
      console.error('[portal-identity] signals (narrow)', why(e2));
      return none;
    }
  }
}

export async function resolvePortalIdentity(user: any, next: string, opts: { withPeople?: boolean } = {}): Promise<PortalGate> {
  const gate = await requireEmployee(user, next);
  if (!gate.ok) return { ok: false, title: gate.title, reason: gate.reason, redirect: gate.redirect };
  const ws = gate.workspace;

  const sig = await signalsFor(ws.employeeId);
  const track = resolveTrack({
    isIntern: ws.isIntern,
    classification: sig.classification,
    classificationReviewedAt: sig.reviewedAt,
    engagedVia: sig.engagedVia,
    employmentType: ws.employmentType,
  });

  // The full list only where it is shown (the Leadership portal); everywhere else one SQL count.
  let peopleUnder = 0;
  let under: PeopleUnderView | null = null;
  try {
    const mod = await import('@/lib/workforce/people-under');
    if (opts.withPeople) {
      under = await mod.peopleUnder(String(user.id), { scopeDepartmentId: gate.scopeDepartmentId, limit: 500 });
      peopleUnder = under.ok ? under.people.length : 0;
    } else {
      peopleUnder = (await mod.countPeopleUnder(String(user.id), gate.scopeDepartmentId)).n;
    }
  } catch (e: any) {
    console.error('[portal-identity] people under', why(e));
  }

  const level = resolveLevel({
    seniority: sig.seniority, grade: sig.grade, designation: ws.designation, peopleUnder,
  }, track.track);

  return {
    ok: true,
    identity: {
      workspace: ws,
      track,
      level,
      portal: portalFor(track.track),
      peopleUnder,
      under,
      scopeDepartmentId: gate.scopeDepartmentId || null,
      leadPortal: hasLeadPortal(level, peopleUnder),
    },
  };
}
