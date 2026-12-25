// src/lib/role-catalog-insert.ts — ONE CATALOGUE ROLE INTO THE roles TABLE, AND THREE NARROW WRITES.
//
// insertCatalogRole() is the single-row insert the catalogue import on /admin/roles has always made,
// moved here so /admin/recruitment/specialisations makes exactly the same row. Two callers, two modes:
//
//   the import            draft: false. is_open TRUE and no job_status, which every reader treats as
//                         published. This is the import's behaviour for every role except the HR
//                         specialisation listings (catalogImportMode below), which it inserts as
//                         drafts, because those are published only from the specialisations page.
//   the specialisations   draft: true. is_open FALSE and job_status DRAFT, written in ONE transaction,
//   page                  so the row is never public, not even for a moment, before a person makes it
//                         live through the desk's rules (planDeskChange and applyVacancyChange in
//                         src/lib/recruitment/), where the publication gate and the vacancy history
//                         apply. Its seats are set there too, not here (writeOpenings: false), so the
//                         seat number is recorded with whoever approved it.
//
// After the base row, the optional parts are written each in its own try, as the import always did:
// one failing never skips the others, and each failure is returned as "created, but ... failed".
//
// THE THREE NARROW WRITES change one column of one role: the mentor line and the review criteria only
// where the row has none, and no_of_interns only where it holds a different number. They exist
// because the general writers are not narrow. setRoleExtension() writes every extension column,
// job_status included; setRoleExtensionBulk() writes every one except job_status; setRoleAicte()
// writes all thirteen AICTE columns. Any of them would overwrite an editor's work on a live row.
//
// THEY NEVER THROW. Each says whether the role exists and whether a row changed, and on failure gives
// the database's reason (e.cause, where postgres-js keeps it). A column that does not exist yet
// (42703: the hand-run SQL has not been applied to this database) is said as such, with the script
// that adds it.
import { db } from '@/lib/db';
import { sql, type SQL } from 'drizzle-orm';
import { roles, departments } from '@/lib/db/schema';
import { CATALOG_DEPARTMENTS, type CatalogRole } from '@/data/role-catalog';
import { textArray } from '@/lib/pg-array';
import { setRoleProducts, setRoleOpenings } from '@/lib/role-products';
import { setRoleAicte, type RoleAicte } from '@/lib/role-aicte';
import { setRoleSecurity } from '@/lib/role-security';
import { HR_SPECIALISATION_LISTINGS } from '@/lib/recruitment/internship-terms';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || e);
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** SQLSTATE 42703, or its message: a column the statement names is not on this database. */
export function isMissingColumn(e: unknown): boolean {
  return codeOf(e) === '42703' || /column "[^"]+"( of relation "[^"]+")? does not exist/i.test(reasonOf(e));
}

/** Where each optional column comes from, for the sentence a missing column is reported with. */
export const COLUMN_MISSING_XSCALE = 'column missing, run db/xscale-schema.sql or press Create module tables';
export const COLUMN_MISSING_AICTE = 'column missing, run db/december-2026-missing-tables.sql or press Create module tables';

// ── the catalogue row ────────────────────────────────────────────────────────────────────────────

/**
 * The import's title key: lower case, punctuation removed, a plural s dropped, spaces removed. A
 * catalogue role whose key matches an existing role's is not imported, because most roles were
 * written by hand in the admin panel first and must never be duplicated.
 */
export const normTitle = (s: string): string =>
  (s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).map((w) => w.replace(/s$/, '')).join('');

/** The AICTE fields of a catalogue role, as setRoleAicte() takes them. */
export function aicteOf(c: CatalogRole): Partial<RoleAicte> {
  return {
    keywords: c.keywords, learningOutcomes: c.learningOutcomes, qualificationType: c.qualificationType,
    qualifications: c.qualifications, specialisations: c.specialisations, noOfInterns: c.noOfInterns,
    perks: c.perks, internshipMode: c.internshipMode, workingDaysPerWeek: c.workingDaysPerWeek,
    hoursPerWeek: c.hoursPerWeek, projectHoursPerDay: c.projectHoursPerDay,
    wellbeingHoursPerDay: c.wellbeingHoursPerDay, engagementNotes: c.engagementNotes,
  };
}

/** Does the catalogue role carry any AICTE field at all? */
export const hasAicteData = (c: CatalogRole): boolean =>
  !!(c.keywords || c.learningOutcomes || c.qualificationType || c.qualifications || c.specialisations
    || c.noOfInterns || c.perks || c.internshipMode || c.workingDaysPerWeek || c.hoursPerWeek
    || c.projectHoursPerDay || c.wellbeingHoursPerDay || c.engagementNotes);

/**
 * The catalogue department a new role belongs to, added if this database lacks it, exactly as the
 * import adds every catalogue department before it inserts a role (ON CONFLICT DO NOTHING: a
 * department that exists is never changed). roles.department_id references departments.id, so a
 * role in a missing department cannot be inserted at all. A department the catalogue does not
 * define is left to the insert, which then fails with the database's reason.
 */
export async function ensureCatalogDepartment(id: string): Promise<{ ok: boolean; reason: string | null }> {
  const d = CATALOG_DEPARTMENTS.find((x) => x.id === id);
  if (!d) return { ok: true, reason: null };
  try {
    await db.insert(departments).values({ id: d.id, name: d.name, icon: d.icon, description: d.description, sortOrder: 50 }).onConflictDoNothing();
    return { ok: true, reason: null };
  } catch (e: any) {
    console.error('[role-catalog-insert] department', id, reasonOf(e));
    return { ok: false, reason: reasonOf(e).slice(0, 300) };
  }
}

/** The slugs of the HR specialisation listings, confirmed or close matches alike. */
const SPECIALISATION_SLUGS: ReadonlySet<string> = new Set(
  Object.values(HR_SPECIALISATION_LISTINGS).filter((m): m is { slug: string; match: 'same' | 'close' } => !!m).map((m) => m.slug),
);

/**
 * How the catalogue import on /admin/roles inserts a role it does not have. Every role as before
 * (published, its openings from the catalogue), except an HR specialisation listing: that one is a
 * DRAFT with no seats, the same row /admin/recruitment/specialisations makes, so pressing Import
 * catalog can never publish it around the desk's rules (eight approved seats with the approver, the
 * publication gate, the vacancy history). The specialisations page then sets its seats and publishes it.
 */
export function catalogImportMode(slug: string): { draft: boolean; writeOpenings: boolean } {
  return SPECIALISATION_SLUGS.has(slug) ? { draft: true, writeOpenings: false } : { draft: false, writeOpenings: true };
}

export interface InsertCatalogOptions {
  /** The specialisations page: a DRAFT, not public. The import: false (published on insert, as before). */
  draft: boolean;
  /** Write roles.openings from the catalogue. The import does; the specialisations page sets seats on the desk. */
  writeOpenings: boolean;
  /** The visible products, for a catalogue role that names a productMatch. */
  productOptions: ReadonlyArray<{ slug: string; name: string }>;
}

export type InsertCatalogResult =
  | { ok: true; id: string; problems: string[] }
  | { ok: false; reason: string; columnMissing: boolean };

/**
 * Insert one catalogue role. Never throws: a failed base row is { ok: false } with the database's
 * reason; a row that was made but whose optional parts failed is { ok: true } with each failure in
 * `problems`, worded as the import has always worded them.
 */
export async function insertCatalogRole(c: CatalogRole, o: InsertCatalogOptions): Promise<InsertCatalogResult> {
  const values = {
    slug: c.slug,
    departmentId: c.departmentId,
    title: c.title,
    level: c.level,
    function: c.function,
    engagementType: c.engagementType,
    location: c.location,
    duration: c.duration,
    salary: c.salary,
    about: c.about,
    responsibilities: c.responsibilities as string[],
    skills: c.skills as string[],
    eligibility: c.eligibility as string[],
    isOpen: !o.draft,
    isFeatured: !!c.isFeatured,
    sortOrder: 50,
  };
  let id: string;
  try {
    if (o.draft) {
      // One transaction: if job_status cannot be written (the column is missing on this database),
      // the row is not created at all, rather than created with no status, which reads as closed.
      id = await db.transaction(async (tx: any) => {
        const inserted = await tx.insert(roles).values(values).returning({ id: roles.id });
        const rid = String(inserted[0].id);
        const marked = rowsOf(await tx.execute(sql`UPDATE roles SET job_status = 'DRAFT' WHERE id = ${rid}::uuid RETURNING id`));
        if (!marked.length) throw new Error('The new row could not be marked as a draft, so it was not created.');
        return rid;
      });
    } else {
      const inserted = await db.insert(roles).values(values).returning({ id: roles.id });
      id = String(inserted[0].id);
    }
  } catch (e: any) {
    console.error('[role-catalog-insert] insert', c.slug, reasonOf(e));
    const missing = o.draft && isMissingColumn(e);
    return {
      ok: false,
      columnMissing: missing,
      reason: missing ? COLUMN_MISSING_XSCALE + ' (' + reasonOf(e).slice(0, 160) + ')' : (e?.cause?.message || e?.message || 'unknown error'),
    };
  }

  // Independent try blocks, never one shared block: a shared catch once let a failing product-tag
  // write silently skip the openings and the AICTE fields of every product-matched role.
  const problems: string[] = [];
  const why = (e: any): string => e?.cause?.message || e?.message || 'unknown';
  if (c.productMatch) {
    try {
      const tags = o.productOptions.filter((p) => p.slug.includes(c.productMatch!) || p.name.toLowerCase().includes(c.productMatch!)).map((p) => p.slug);
      if (tags.length) await setRoleProducts(id, tags);
    } catch (e: any) {
      problems.push('created, but product tags failed: ' + why(e));
    }
  }
  if (o.writeOpenings && c.openings) {
    try { await setRoleOpenings(id, c.openings); }
    catch (e: any) { problems.push('created, but openings failed: ' + why(e)); }
  }
  if (hasAicteData(c)) {
    try { await setRoleAicte(id, aicteOf(c)); }
    catch (e: any) { problems.push('created, but AICTE fields failed: ' + why(e)); }
  }
  // Security classification. If this write fails the role still imports, but WITHOUT the
  // precise-location requirement, so it is reported loudly rather than swallowed.
  if (c.requiresPreciseLocation) {
    try { await setRoleSecurity(id, true, c.securityNote || null); }
    catch (e: any) { problems.push('created, but the security classification did NOT save — precise-location requirement is not active: ' + why(e)); }
  }
  // The mentor line and the review criteria, through the narrow writers: on a row made a moment ago
  // both are empty, so both are filled; nothing else on the row is touched.
  const mentor = String(c.reportingTo || '').trim();
  const criteria = (c.evaluationCriteria || []).map((x) => String(x || '').trim()).filter(Boolean);
  if (mentor || criteria.length) {
    try {
      const failed: string[] = [];
      if (mentor) { const w = await fillReportingTo(id, mentor); if (!w.ok) failed.push(w.reason || 'unknown'); }
      if (criteria.length) { const w = await fillEvaluationCriteria(id, criteria); if (!w.ok) failed.push(w.reason || 'unknown'); }
      if (failed.length) problems.push('created, but the mentor/review fields failed: ' + failed.join('; '));
    } catch (e: any) {
      problems.push('created, but the mentor/review fields failed: ' + why(e));
    }
  }
  return { ok: true, id, problems };
}

// ── the narrow writes ────────────────────────────────────────────────────────────────────────────

export interface NarrowWrite {
  ok: boolean;
  /** The role exists. With ok and not changed, it already had a value and was left as it was. */
  found: boolean;
  /** This call changed the row. */
  changed: boolean;
  /** The column is not on this database yet. */
  columnMissing: boolean;
  /** Why it failed, in the database's words. Null when ok. */
  reason: string | null;
}

const refused = (reason: string): NarrowWrite => ({ ok: false, found: false, changed: false, columnMissing: false, reason });

/**
 * One statement that reports whether the role exists and whether it changed: a data-modifying CTE,
 * so the check and the change see the same row. A fresh fragment per call, never shared.
 */
async function narrowWrite(what: string, q: SQL, missing: string): Promise<NarrowWrite> {
  try {
    const row = rowsOf(await db.execute(q))[0] || {};
    return { ok: true, found: Number(row.found || 0) > 0, changed: Number(row.changed || 0) > 0, columnMissing: false, reason: null };
  } catch (e: any) {
    console.error('[role-catalog-insert] ' + what, reasonOf(e));
    const columnMissing = isMissingColumn(e);
    const reason = reasonOf(e).slice(0, 300);
    return { ok: false, found: false, changed: false, columnMissing, reason: columnMissing ? missing + ' (' + reason + ')' : reason };
  }
}

/**
 * Write the mentor line (roles.reporting_to) only where the role has none: NULL or blank. A line an
 * editor wrote is never replaced. VARCHAR(200): a longer line is refused, never cut.
 */
export async function fillReportingTo(roleId: string, line: string): Promise<NarrowWrite> {
  const v = String(line ?? '').replace(/\s+/g, ' ').trim();
  if (!UUID.test(String(roleId || ''))) return refused('No role was named.');
  if (!v) return refused('There is no mentor line to write.');
  if (v.length > 200) return refused('The mentor line is longer than the 200 characters roles.reporting_to holds.');
  return narrowWrite('reporting_to', sql`
    WITH t AS (SELECT id FROM roles WHERE id = ${roleId}::uuid),
         u AS (UPDATE roles SET reporting_to = ${v}, updated_at = NOW()
                WHERE id = ${roleId}::uuid AND (reporting_to IS NULL OR btrim(reporting_to) = '')
               RETURNING id)
    SELECT (SELECT count(*) FROM t)::int AS found, (SELECT count(*) FROM u)::int AS changed`, COLUMN_MISSING_XSCALE);
}

/**
 * Write how the work is judged (roles.evaluation_criteria) only where the role has none: NULL, an
 * empty array, or an array of blank items, which every reader shows as none (textList() drops blank
 * items). Criteria an editor wrote are never replaced.
 */
export async function fillEvaluationCriteria(roleId: string, items: readonly string[]): Promise<NarrowWrite> {
  const list = (items || []).map((x) => String(x ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!UUID.test(String(roleId || ''))) return refused('No role was named.');
  if (!list.length) return refused('There are no review criteria to write.');
  return narrowWrite('evaluation_criteria', sql`
    WITH t AS (SELECT id FROM roles WHERE id = ${roleId}::uuid),
         u AS (UPDATE roles SET evaluation_criteria = ${textArray(list)}, updated_at = NOW()
                WHERE id = ${roleId}::uuid
                  AND NOT EXISTS (SELECT 1 FROM unnest(evaluation_criteria) AS c(x) WHERE btrim(c.x) <> '')
               RETURNING id)
    SELECT (SELECT count(*) FROM t)::int AS found, (SELECT count(*) FROM u)::int AS changed`, COLUMN_MISSING_XSCALE);
}

/**
 * Set roles.no_of_interns, the "Positions" the careers page shows, on one role. Only that column:
 * setRoleAicte() would rewrite all thirteen AICTE columns. Changes nothing when it already holds n.
 */
export async function setNoOfInterns(roleId: string, n: number): Promise<NarrowWrite> {
  if (!UUID.test(String(roleId || ''))) return refused('No role was named.');
  if (!Number.isInteger(n) || n < 1 || n > 10000) return refused('The number of positions must be a whole number from 1.');
  return narrowWrite('no_of_interns', sql`
    WITH t AS (SELECT id FROM roles WHERE id = ${roleId}::uuid),
         u AS (UPDATE roles SET no_of_interns = ${n}, updated_at = NOW()
                WHERE id = ${roleId}::uuid AND no_of_interns IS DISTINCT FROM ${n}::int
               RETURNING id)
    SELECT (SELECT count(*) FROM t)::int AS found, (SELECT count(*) FROM u)::int AS changed`, COLUMN_MISSING_AICTE);
}
