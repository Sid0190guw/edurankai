// src/pages/api/export/applications.ts
import type { APIRoute } from 'astro';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { csvCell } from '@/lib/csv';

export const GET: APIRoute = async ({ locals, request }) => {
  const user = locals.user;
  // A bulk CSV of the applicant pipeline must require the SAME permission that gates the
  // matching admin section. `role !== 'applicant'` was not that check: every internal role —
  // including editor, which offer letters auto-assign to candidates before they even accept —
  // passed it, so the whole file was one authenticated GET away for anyone who was not an applicant.
  if (!user) return new Response('Forbidden', { status: 403 });
  {
    const { canAccessSection } = await import('@/lib/auth/permissions');
    const allowed = await canAccessSection(user as any, 'applications', 'export').catch(() => false);
    if (!allowed) return new Response('Forbidden', { status: 403 });
  }
  // A bulk download of the applicant pipeline is an administrative action and is recorded as one.
  // AFTER the gate, so a refusal is not written as an export; logAudit swallows its own failure, so
  // an audit-table problem can never turn a permitted export into a 500.
  {
    const { logAudit } = await import('@/lib/audit');
    await logAudit({ userId: (user as any)?.id ?? null, action: 'export.applications', entity: 'applications' });
  }

  const url = new URL(request.url);
  const status = url.searchParams.get('status');
  const search = url.searchParams.get('search');

  let whereClause = sql`WHERE 1=1`;
  // Cast the column, not the value: a status the enum does not have is then no rows, not an error.
  if (status) whereClause = sql`WHERE status::text = ${status}`;
  if (search) {
    // Added to the status filter. It used to replace it, so a search inside one status exported all.
    whereClause = sql`${whereClause} AND (LOWER(first_name) LIKE ${'%' + search.toLowerCase() + '%'}
      OR LOWER(last_name) LIKE ${'%' + search.toLowerCase() + '%'}
      OR LOWER(email) LIKE ${'%' + search.toLowerCase() + '%'}
      OR LOWER(application_number) LIKE ${'%' + search.toLowerCase() + '%'})`;
  }

  try {
    const r = await db.execute(sql`
      SELECT
        application_number as "Application Number",
        first_name as "First Name",
        last_name as "Last Name",
        email as "Email",
        phone as "Phone",
        role_title_snapshot as "Role",
        status as "Status",
        created_at as "Applied On",
        education as "Education",
        why_era as "Why Us",
        portfolio_url as "Portfolio",
        linkedin as "LinkedIn",
        city as "Location",
        experience_band as "Years Experience"
      FROM applications
      ${whereClause}
      ORDER BY created_at DESC
      LIMIT 5000
    `);
    const rows = Array.isArray(r) ? r : (r?.rows || []);

    if (rows.length === 0) {
      return new Response('No data', { status: 404 });
    }

    const columns = Object.keys(rows[0] as any);
    const csvRows = [columns.map(csvCell).join(',')];
    for (const row of rows as any[]) {
      csvRows.push(columns.map(c => csvCell(row[c])).join(','));
    }
    const csv = '\uFEFF' + csvRows.join('\n');
    const filename = `applications-${new Date().toISOString().slice(0,10)}.csv`;

    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`
      }
    });
  } catch (e: any) {
    // The database's own reason, for the log. e.message is the text of the query that failed.
    console.error('[export/applications]', e?.cause?.message || e?.message);
    return new Response('The export could not be made just now. Nothing was changed; please try again in a minute.', {
      status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
};
