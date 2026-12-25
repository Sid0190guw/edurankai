// GET /api/aquintutor/my-data — a student exports ONLY their own learning data as CSV (Prompt 13).
import type { APIRoute } from 'astro';
import { studentExportRows, toCsv } from '@/lib/analytics';

export const GET: APIRoute = async ({ locals }) => {
  const user = (locals as any)?.user;
  if (!user?.id) return new Response('sign in required', { status: 401 });
  // A failed read is a refusal, never a file. An empty file would tell the learner they have no
  // lessons and no assessments; a file missing one of the two would look complete.
  let out: { headers: string[]; records: (string | number)[][] };
  try {
    out = await studentExportRows(user.id);
  } catch (e: any) {
    console.error('[aquintutor/my-data]', e?.cause?.message || e?.message);
    return new Response('Your learning data could not be read just now, so no file was made. Please try again later.', {
      status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  const csv = toCsv(out.headers, out.records);
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="my-learning-data.csv"', 'Cache-Control': 'private, no-store' } });
};
