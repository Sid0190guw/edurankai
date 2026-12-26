// src/lib/auth/intern-conversion.ts — HAS THIS INTERNSHIP BEEN CONVERTED INTO A NEW ROLE?
//
// The read behind arm 2 of src/lib/auth/intern-signals.ts resolveIsIntern(). It answers one question
// for one record (or a batch): the employment type set by the most recent APPLIED designation change
// that set one, on /admin/hr/promotions (hr_promotions.to_employment_type). That register is the one
// place the product records an intern graduating into a new role, with a reason, an approval chain
// and the previous values kept on the row.
//
// ASKED ONLY WHEN IT CAN CHANGE THE ANSWER. Callers test needsConversionSignal() first, so this costs
// nothing for anybody who is not an intern-level hire whose title no longer names an internship.
//
// A READ THAT DID NOT ANSWER IS NO CONVERSION. Every failure returns null, which leaves the record an
// internship exactly as it was before this file existed: the strict direction. hr_promotions comes
// from the "Create module tables" button (module `hr-moves`); a database without it, or without the
// to_employment_type column, has recorded no conversion, and is told nothing different.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';

// Declared first: `const` is not hoisted.
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 42P01: no hr_promotions table. 42703: no to_employment_type column. Neither has a conversion to report. */
function notInstalled(e: any): boolean {
  const c = codeOf(e);
  return c === '42P01' || c === '42703';
}

/** The latest applied designation change that set an employment type, for one record. */
export interface ConversionFact {
  /** hr_promotions.to_employment_type, as stored ('Full-time', 'Part-time', 'Contract' or 'Intern'). */
  type: string;
  /** The civil day it was applied (YYYY-MM-DD), or null when the row carries no applied time. */
  appliedOn: string | null;
}

/**
 * The latest applied conversion for each record asked about, with the day it was applied. Records
 * with none are absent from the map. Null when the read did not answer at all.
 */
export async function readConversionFacts(employeeIds: readonly string[]): Promise<Map<string, ConversionFact> | null> {
  const ids = Array.from(new Set((employeeIds || []).map((v) => String(v || '').trim().toLowerCase())))
    .filter((v) => UUID_RE.test(v))
    .slice(0, 2000);
  const out = new Map<string, ConversionFact>();
  if (!ids.length) return out;
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT DISTINCT ON (p.employee_id)
             p.employee_id::text AS employee_id, p.to_employment_type,
             to_char(p.applied_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS applied_on
        FROM hr_promotions p
       WHERE p.employee_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
         AND p.state = 'applied'
         AND p.to_employment_type IS NOT NULL
       ORDER BY p.employee_id, p.applied_at DESC NULLS LAST, p.created_at DESC`));
    for (const row of r) {
      const id = String(row.employee_id || '').toLowerCase();
      const type = String(row.to_employment_type || '').trim();
      const on = String(row.applied_on || '').trim();
      if (id && type) out.set(id, { type, appliedOn: /^\d{4}-\d{2}-\d{2}$/.test(on) ? on : null });
    }
    return out;
  } catch (e: any) {
    if (!notInstalled(e)) console.error('[intern-conversion] read', reasonOf(e));
    return null;
  }
}

/**
 * The employment type the latest applied conversion set, for each record asked about. Records with
 * none are absent from the map. Null when the read did not answer at all.
 */
export async function readConversions(employeeIds: readonly string[]): Promise<Map<string, string> | null> {
  const facts = await readConversionFacts(employeeIds);
  if (!facts) return null;
  const out = new Map<string, string>();
  for (const [id, f] of facts) out.set(id, f.type);
  return out;
}

/** One record. Null when there is no applied conversion, or the read did not answer. */
export async function readConversion(employeeId: string): Promise<string | null> {
  const id = String(employeeId || '').trim().toLowerCase();
  if (!UUID_RE.test(id)) return null;
  const m = await readConversions([id]);
  return m ? (m.get(id) ?? null) : null;
}
