// src/lib/samarth/positions.ts - THE SAMARTH CONSULTING POSITIONS ON THE CAREERS PORTAL.
//
// Three jobs, all small:
//   1. publishSamarthPositions() puts the positions written in src/data/samarth-positions.ts into the
//      roles table. INSERT-ONLY: a slug that already exists is never touched, so a position an
//      editor has changed, closed or deleted in /admin/roles stays exactly as the editor left it.
//   2. ensureSamarthPositionsPublished() runs (1) once per list version, the first time
//      /samarth/careers is rendered after a deploy, and records that it did in audit_log. After the
//      record exists it never runs again for that version, so a deleted position is not re-created.
//   3. readSamarthPositions() says which positions are open, for /samarth/careers and the admin
//      page. A failed read is reported as failed, never as "nothing is open".
//
// Only base columns of roles are certain to exist in production. The additive columns (role-aicte,
// xscale) are written when they exist and skipped when they do not: the job page fills any empty
// field from the same data file, so the advert is complete either way.
import { db } from '@/lib/db';
import { roles, departments } from '@/lib/db/schema';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import {
  SAMARTH_POSITIONS, SAMARTH_DEPARTMENT, SAMARTH_DEPARTMENT_ID, SAMARTH_POSITIONS_VERSION,
  SAMARTH_PAY_POLICY, samarthPayLine, MAX_LAKH, payRangeProblem, type Grade, type SamarthPosition,
} from '@/data/samarth-positions';
import { setRoleAicteBulk } from '@/lib/role-aicte';
import { setRoleExtensionBulk } from '@/lib/xscale/roles-ext';
import { logAudit } from '@/lib/audit';
import { effectiveJobStatus } from '@/lib/xscale/taxonomy';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reason = (e: any): string => String(e?.cause?.message || e?.message || e || 'unknown error');

/** The marker that says a list version has been published. Entity + id hit audit_entity_idx. */
const MARKER_ENTITY = 'samarth_positions';
const markerId = (version: number) => 'v' + version;
export const PUBLISH_ACTION = 'samarth.positions.published';

export interface PublishResult {
  ok: boolean;
  /** Slugs this call inserted. */
  inserted: string[];
  /** Positions that were already in the roles table and were left alone. */
  alreadyThere: number;
  /** Whether the additive fields reached their columns (false when the columns do not exist). */
  extraFields: { aicte: boolean; extension: boolean };
  error?: string;
}

/**
 * Not featured, and sort_order 100 like the other bulk-published roles: the six featured cards on
 * /careers are chosen by is_featured and then sort_order, and 38 new rows would otherwise take every
 * one of them. SAMARTH has its own block on /careers instead.
 */
const SORT_ORDER = 100;

function baseRow(p: SamarthPosition) {
  return {
    slug: p.slug,
    departmentId: SAMARTH_DEPARTMENT_ID,
    title: p.title,
    level: p.level,
    function: p.function.slice(0, 300),
    engagementType: p.engagementType,
    location: p.location.slice(0, 100),
    duration: p.duration,
    salary: p.salary.slice(0, 300),
    about: p.about,
    responsibilities: p.responsibilities,
    skills: p.skills,
    eligibility: p.eligibility,
    isOpen: true,
    isFeatured: false,
    sortOrder: SORT_ORDER,
  };
}

/**
 * Insert every SAMARTH position whose slug is not in the roles table yet. Never updates, never
 * reopens, never deletes. Safe to run twice at once: the slug is unique and a conflict is skipped.
 */
export async function publishSamarthPositions(actor: { userId: string | null }, auto = false): Promise<PublishResult> {
  const result: PublishResult = { ok: false, inserted: [], alreadyThere: 0, extraFields: { aicte: false, extension: false } };
  try {
    await db.insert(departments).values({
      id: SAMARTH_DEPARTMENT.id, name: SAMARTH_DEPARTMENT.name, icon: SAMARTH_DEPARTMENT.icon,
      description: SAMARTH_DEPARTMENT.description, sortOrder: 1,
    }).onConflictDoNothing();

    const slugs = SAMARTH_POSITIONS.map((p) => p.slug);
    const present = await db.select({ slug: roles.slug }).from(roles).where(inArray(roles.slug, slugs));
    const have = new Set(rowsOf(present).map((r: any) => String(r.slug)));
    result.alreadyThere = have.size;
    const missing = SAMARTH_POSITIONS.filter((p) => !have.has(p.slug));

    if (missing.length) {
      const back = await db.insert(roles)
        .values(missing.map((p) => baseRow(p)))
        .onConflictDoNothing()
        .returning({ slug: roles.slug });
      result.inserted = rowsOf(back).map((r: any) => String(r.slug));
    }
  } catch (e) {
    result.error = 'The positions could not be added: ' + reason(e).slice(0, 240);
    console.error('[samarth/positions] publish failed:', reason(e));
    return result;
  }

  // Only the rows this call created get their additive fields: an existing row is an editor's.
  const mine = SAMARTH_POSITIONS.filter((p) => result.inserted.includes(p.slug));
  if (mine.length) {
    try {
      await setRoleAicteBulk(mine.map((p) => ({ slug: p.slug, a: { keywords: p.keywords || [], qualifications: p.qualifications || [], perks: p.perks || [] } })));
      result.extraFields.aicte = true;
    } catch (e) {
      console.error('[samarth/positions] keywords and qualifications not stored (columns missing?):', reason(e));
    }
    try {
      await setRoleExtensionBulk(mine.map((p) => ({
        slug: p.slug,
        ext: {
          // Only ever rows this call has just created, so this cannot reopen a closed advert.
          jobStatus: 'PUBLISHED',
          preferredSkills: p.ext.preferredSkills, tools: p.ext.tools, deliverables: p.ext.deliverables,
          evaluationCriteria: p.ext.evaluationCriteria, reportingTo: p.ext.reportingTo,
          collaboratesWith: p.ext.collaboratesWith, applicationInstructions: p.ext.applicationInstructions,
          integrityNote: p.ext.integrityNote || null,
        },
      })));
      result.extraFields.extension = true;
    } catch (e) {
      console.error('[samarth/positions] extended fields not stored (columns missing?):', reason(e));
    }
  }

  result.ok = true;
  const logged = await logAudit({
    userId: actor.userId,
    action: PUBLISH_ACTION,
    entity: MARKER_ENTITY,
    entityId: markerId(SAMARTH_POSITIONS_VERSION),
    diff: { version: SAMARTH_POSITIONS_VERSION, inserted: result.inserted, alreadyThere: result.alreadyThere, auto, extraFields: result.extraFields },
  });
  if (!logged.ok) console.error('[samarth/positions] published, but the audit record failed:', logged.error);
  return result;
}

let publishedHere = false;
let publishing: Promise<void> | null = null;

/**
 * Publish the current list version once. Called from /samarth/careers. Costs one indexed read per
 * server instance after the first publish, and nothing after that. Never throws.
 */
export function ensureSamarthPositionsPublished(): Promise<void> {
  if (publishedHere) return Promise.resolve();
  if (publishing) return publishing;
  publishing = (async () => {
    try {
      const r = await db.execute(sql`
        SELECT 1 AS done FROM audit_log
        WHERE entity = ${MARKER_ENTITY} AND entity_id = ${markerId(SAMARTH_POSITIONS_VERSION)} AND action = ${PUBLISH_ACTION}
        LIMIT 1`);
      if (rowsOf(r).length) { publishedHere = true; return; }
      const res = await publishSamarthPositions({ userId: null }, true);
      if (res.ok) publishedHere = true;
    } catch (e) {
      // Leave publishedHere false: the next render tries again. The page itself does not depend on it.
      console.error('[samarth/positions] could not check whether the positions are published:', reason(e));
    } finally {
      publishing = null;
    }
  })();
  return publishing;
}

/* -------------------------------------------------------------------------------------- reading */

export interface PositionRow {
  id: string;
  slug: string;
  title: string;
  isOpen: boolean;
  /** Open and accepting applications now: is_open, status and deadline together. */
  accepting: boolean;
  /** Listed on the site at all (not a draft or archived). */
  visible: boolean;
  salary: string;
  createdAt: string | null;
}

export type PositionsRead = { ready: true; rows: PositionRow[] } | { ready: false; error: string };

/** Every roles row in the SAMARTH Consulting department, with the same open test as the job page. */
export async function readSamarthPositions(): Promise<PositionsRead> {
  try {
    const r = await db.execute(sql`
      SELECT r.id, r.slug, r.title, r.is_open, r.application_deadline, r.salary, r.created_at,
             to_jsonb(r)->>'job_status' AS job_status
      FROM roles r
      WHERE r.department_id = ${SAMARTH_DEPARTMENT_ID}
      ORDER BY r.sort_order ASC, r.title ASC`);
    const rows = rowsOf(r).map((x: any): PositionRow => {
      const status = effectiveJobStatus({ jobStatus: x.job_status ?? null, isOpen: x.is_open !== false, applicationDeadline: x.application_deadline ?? null });
      return {
        id: String(x.id), slug: String(x.slug), title: String(x.title), isOpen: x.is_open !== false,
        accepting: !!status.acceptsApplications, visible: !!status.publiclyVisible,
        salary: String(x.salary ?? ''), createdAt: x.created_at ? new Date(x.created_at).toISOString() : null,
      };
    });
    return { ready: true, rows };
  } catch (e) {
    console.error('[samarth/positions] reading the positions failed:', reason(e));
    return { ready: false, error: 'The list of open positions could not be read just now.' };
  }
}

/* ------------------------------------------------------------------------------------------ pay */

// The range check lives beside the pay line in the data module, which a unit test can import
// without a database client.
export { MAX_LAKH, payRangeProblem };

/**
 * Set the pay line of every SAMARTH position of one grade: a yearly range, or (with null) back to
 * the policy sentence. Touches only rows of the SAMARTH Consulting department whose slug belongs to
 * the grade, and moves updated_at so search engines are told the advert changed.
 */
export async function setSamarthGradePay(grade: Grade, range: { minLakh: number; maxLakh: number } | null): Promise<{ ok: true; updated: number; line: string } | { ok: false; error: string }> {
  const line = range ? samarthPayLine(range.minLakh, range.maxLakh) : SAMARTH_PAY_POLICY;
  if (range) {
    const problem = payRangeProblem(range.minLakh, range.maxLakh);
    if (problem) return { ok: false, error: problem };
  }
  try {
    const back = await db.update(roles)
      .set({ salary: line, updatedAt: new Date() })
      .where(and(eq(roles.departmentId, SAMARTH_DEPARTMENT_ID), like(roles.slug, 'samarth-' + grade + '-consultant-%')))
      .returning({ slug: roles.slug });
    return { ok: true, updated: rowsOf(back).length, line };
  } catch (e) {
    console.error('[samarth/positions] pay not saved:', reason(e));
    return { ok: false, error: 'Nothing was saved: ' + reason(e).slice(0, 200) };
  }
}
