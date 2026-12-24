// src/pages/api/export/employees.ts
import type { APIRoute } from 'astro';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { csvCell } from '@/lib/csv';

/** The most rows one export holds. One more is read, so a cut is known and said, never silent. */
const EXPORT_CAP = 5000;

/** The download's headers. One function, so a HEAD answer and the GET it describes cannot drift. */
function csvHeaders(): Record<string, string> {
  return {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="employees-${new Date().toISOString().slice(0, 10)}.csv"`,
    'cache-control': 'no-store',
  };
}

export const GET: APIRoute = async ({ locals, request }) => {
  const user = locals.user;
  // A bulk CSV of the employee roster (includes salary) must require the SAME permission that gates the
  // matching admin section. `role !== 'applicant'` was not that check: every internal role —
  // including editor, which offer letters auto-assign to candidates before they even accept —
  // passed it, so the whole file was one authenticated GET away for anyone who was not an applicant.
  if (!user) return new Response('Forbidden', { status: 403 });
  {
    const { canAccessSection } = await import('@/lib/auth/permissions');
    const allowed = await canAccessSection(user as any, 'employees', 'export').catch(() => false);
    if (!allowed) return new Response('Forbidden', { status: 403 });
  }

  // A HEAD REQUEST GETS THE HEADERS AND NOTHING ELSE. Astro answers HEAD by running this GET and
  // throwing the body away, so it used to read the employee roster and record an export that delivered
  // nothing. Nothing is read past the gate and no row is written.
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers: csvHeaders() });

  try {
    const r = await db.execute(sql`
      SELECT
        employee_code as "Code",
        full_name as "Full Name",
        email as "Email",
        phone as "Phone",
        designation as "Designation",
        employment_type as "Type",
        work_mode as "Work Mode",
        employment_status as "Status",
        joining_date as "Joining Date",
        base_salary as "Base Salary",
        currency as "Currency",
        is_active as "Active"
      FROM hr_employees ORDER BY created_at DESC LIMIT ${EXPORT_CAP + 1}
    `);
    const read = Array.isArray(r) ? r : (r?.rows || []);
    const truncated = read.length > EXPORT_CAP;
    const rows = read.slice(0, EXPORT_CAP);
    if (rows.length === 0) return new Response('No data', { status: 404 });
    const columns = Object.keys(rows[0] as any);
    const csvRows = [columns.map(csvCell).join(',')];
    for (const row of rows as any[]) {
      csvRows.push(columns.map(c => csvCell(row[c])).join(','));
    }
    // The cut is DECLARED IN THE FILE. A file that stopped at the cap and looks whole is the one
    // somebody reconciles and cannot explain.
    if (truncated) {
      csvRows.push('# This export stopped at ' + EXPORT_CAP.toLocaleString('en-IN') + ' rows and is INCOMPLETE.');
    }

    // The employee roster carries salary. A bulk download of it is recorded, AFTER the gate and AFTER
    // the read, so a refusal or a failed read is never written as an export and the row can say how
    // many people left and whether the cap cut them short. logAudit swallows its own failure, so this
    // can never turn a permitted export into a 500.
    const { logAudit } = await import('@/lib/audit');
    await logAudit({
      userId: (user as any)?.id ?? null, action: 'export.employees', entity: 'hr_employees',
      diff: { rows: rows.length, truncated },
    });

    return new Response('\uFEFF' + csvRows.join('\n'), { headers: csvHeaders() });
  } catch (e: any) {
    // The database's own reason goes to the log, never to the caller: e.message is the text of the
    // query that failed, and the reason is on e.cause.
    console.error('[export/employees]', e?.cause?.message || e?.message);
    return new Response('The export could not be made just now. Nothing was changed; please try again in a minute.', {
      status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
};
