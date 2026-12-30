// GET /portal/hr/documents/print/<id> — an issued document alone on an A4 page, from the HR desk, for
// the browser's "Print" or "Save as PDF". The stored HTML, never a re-render, so the PDF matches the
// record. The desk's twin of /admin/hr/documents/print/<id>, which desk accounts cannot reach: asked
// through requireHrDesk(), and refused for a document about the viewer (src/lib/hr/letters-desk.ts).
import type { APIRoute } from 'astro';
import { requireHrDesk } from '@/lib/workforce/hr-desk';
import { getDocument } from '@/lib/hr/hr-documents-store';
import { hrDocType } from '@/lib/hr/hr-documents';
import { esc } from '@/lib/hr/brand-doc';
import { documentIsViewers } from '@/lib/hr/letters-desk';

export const prerender = false;

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async ({ params, locals }) => {
  const user = (locals as any)?.user;
  const id = String(params.id || '').trim().toLowerCase();
  const gate = await requireHrDesk(user, '/portal/hr/documents/print/' + id);
  if (!gate.ok) {
    if (gate.redirect) return new Response(null, { status: 302, headers: { Location: gate.redirect } });
    return text(gate.title + '. ' + gate.reason, 403);
  }
  const res = await getDocument(id);
  if (!res.ok) return text(res.error, 503);
  const doc = res.value;
  if (!doc) return text('Not found', 404);
  const owner = await documentIsViewers(doc, {
    userId: user?.id ?? null, email: user?.email ?? null, employeeId: gate.workspace ? gate.workspace.employeeId : null,
  });
  if (!owner.ok) return text(owner.error, 503);
  if (owner.own) return text('This document is about you. Somebody else on the people team handles your own documents on the desk.', 403);
  const label = hrDocType(doc.docType)?.label || 'Document';
  const revoked = doc.status === 'revoked'
    ? '<div class="revoked">REVOKED ' + esc((doc.revokedAt || '').slice(0, 10)) + ': ' + esc(doc.revokedReason) + '. Do not use this copy.</div>'
    : '';
  const html = '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<meta name="robots" content="noindex,nofollow">'
    + '<title>' + esc(label + ' - ' + doc.employeeName + ' - ' + doc.serial) + '</title>'
    + '<style>@page{size:A4;margin:14mm}body{margin:0;background:#eee;font-family:Arial,sans-serif}.wrap{max-width:760px;margin:0 auto;padding:16px}'
    + '.bar{text-align:right;margin-bottom:10px}.bar button{font:inherit;font-weight:700;background:#111;color:#fff;border:0;border-radius:8px;padding:9px 16px;cursor:pointer}'
    + '.revoked{background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;padding:10px 12px;border-radius:8px;margin-bottom:10px;font-weight:700}'
    + '@media print{body{background:#fff}.wrap{padding:0;max-width:none}.bar{display:none}}</style></head><body><div class="wrap">'
    + '<div class="bar"><button type="button" onclick="window.print()">Print / Save as PDF</button></div>'
    + revoked + doc.html + '</div></body></html>';
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
};
