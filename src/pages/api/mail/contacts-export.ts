// GET /api/mail/contacts-export — the contacts you can see, as a CSV file.
//
// EXPORTS WHAT THE SCREEN SHOWS. It takes the same query parameters as /admin/mail/contacts, so
// "export" always means "these contacts", never "some other set the export code decided on". A
// segment can be posted as JSON in `segment` for the filter that has not been saved yet.
import type { APIRoute } from 'astro';
import { denyAdminApi } from '@/lib/auth/api-guard';
import { exportRows, exportColumns, isUuid, dbReason, type ContactQuery } from '@/lib/mail-contacts';
import { toCsv } from '@/lib/mail-csv';
import { segmentErrors, type SegmentNode } from '@/lib/mail-segments';

function json(d: any, s = 200) {
  return new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json', 'cache-control': 'no-store' } });
}

/** A hard ceiling so a mistyped filter cannot pull the whole book into one response. */
const CAP = 50000;

/** The download's headers. One function, so a HEAD answer and the GET it describes cannot drift. */
function csvHeaders(): Record<string, string> {
  const stamp = new Date().toISOString().slice(0, 10);
  return {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="contacts-' + stamp + '.csv"',
    'cache-control': 'no-store',
  };
}

export const GET: APIRoute = async ({ url, request, locals }) => {
  const denied = await denyAdminApi(locals, { permission: 'mail.manage', label: 'mail.contacts.export' });
  if (denied) return denied;

  // A HEAD REQUEST GETS THE HEADERS AND NOTHING ELSE. Astro answers HEAD by running this GET and
  // throwing the body away, so it used to read the contacts and record an export that delivered
  // nothing. No contact is read and no row is written. X-Export-Rows and X-Export-Truncated are left
  // off, because they count rows that were read and a HEAD reads none.
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers: csvHeaders() });

  let segment: SegmentNode | null = null;
  const raw = url.searchParams.get('segment');
  if (raw) {
    try {
      segment = JSON.parse(raw);
      const errs = segmentErrors(segment as SegmentNode);
      if (errs.length) return json({ ok: false, error: errs.join(' ') }, 400);
    } catch {
      return json({ ok: false, error: 'That segment could not be read.' }, 400);
    }
  }

  try {
    const filter: ContactQuery = {
      // Trimmed here because contactFilters() trims it before searching: the record holds the search
      // that ran, and a search of spaces is no search at all.
      q: (url.searchParams.get('q') || '').trim(),
      status: (url.searchParams.get('status') as any) || 'any',
      tag: url.searchParams.get('tag') || undefined,
      listId: isUuid(url.searchParams.get('list') || '') ? String(url.searchParams.get('list')) : undefined,
      segment,
    };
    // One row past the cap, so a filter matching exactly CAP contacts is not reported as cut short.
    const read = await exportRows(filter, CAP + 1);
    const truncated = read.length > CAP;
    const rows = read.slice(0, CAP);

    // The cut is DECLARED IN THE FILE as well as in the headers, as the other exports declare theirs:
    // a file that stopped at the cap and looks whole is the one somebody reconciles and cannot explain.
    const csv = toCsv(rows, exportColumns(rows)) + (truncated
      ? '# This export stopped at ' + CAP.toLocaleString('en-IN') + ' contacts and is INCOMPLETE. Narrow the filter and export again.\r\n'
      : '');
    // A bulk download of personal data is recorded as an administrative action, after the gate.
    // logAudit swallows its own failure, so it cannot turn a permitted export into an error.
    // It records what left, in the same figures the response headers carry: the row count, whether
    // the cap cut it short, and the filter that chose those rows.
    await (await import('@/lib/audit')).logAudit({
      userId: (locals as any)?.user?.id ?? null, action: 'export.mail_contacts', entity: 'mail_contacts',
      diff: { rows: rows.length, truncated, filter },
    });
    return new Response(csv, {
      status: 200,
      headers: {
        ...csvHeaders(),
        // Named so a truncated export is never mistaken for a complete one.
        'X-Export-Rows': String(rows.length),
        'X-Export-Truncated': truncated ? 'yes' : 'no',
      },
    });
  } catch (e: any) {
    console.error('[api/mail/contacts-export]', dbReason(e));
    return json({ ok: false, error: 'The export did not run: ' + dbReason(e) }, 500);
  }
};
