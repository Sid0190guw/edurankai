// POST /api/admin/hr/offer-preview — the offer letter for the fields on a form, before it is saved.
//
// The admin builder used to draw its own letter in the browser, which is how the preview, the PDF and
// the letter the candidate opened came to be three different documents. This returns the real one,
// built by src/lib/hr/offer-letter-doc.ts, so what HR sees while typing is what will be sent.
//
// READ ONLY. Nothing is stored and nobody is notified.
import type { APIRoute } from 'astro';
import { denyAdminApi } from '@/lib/auth/api-guard';
import { buildOfferDoc, offerLetterHtml, OFFER_TERMS_VERSION } from '@/lib/hr/offer-letter-doc';
import { qrSvg } from '@/lib/qr';
import { publicUrl } from '@/lib/public-origin';

export const prerender = false;

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

const FIELDS = ['candidateName', 'candidateEmail', 'candidatePhone', 'candidateCity', 'roleTitle', 'department',
  'employmentType', 'workMode', 'duration', 'hoursCommitment', 'compensation', 'reportingTo', 'offerDate',
  'joiningDate', 'expiryDate', 'responseDeadline', 'signatoryName', 'signatoryTitle', 'customNote', 'level', 'templateType'];

export const POST: APIRoute = async ({ request, locals }) => {
  // Two desks draw this letter: the Custom Offer builder (its own section) and the offer page on an
  // application (offers.view). Either is enough; both are asked of the server, not the page.
  const bySection = await denyAdminApi(locals, { section: 'custom_offer', label: 'hr.offer.preview' });
  if (bySection) {
    const byKey = await denyAdminApi(locals, { permission: 'offers.view', label: 'hr.offer.preview' });
    if (byKey) return byKey;
  }

  let body: any;
  try { body = await request.json(); } catch { return json({ ok: false, message: 'The form could not be read.' }, 400); }

  const content: Record<string, any> = { termsVersion: OFFER_TERMS_VERSION };
  for (const k of FIELDS) content[k] = String(body?.[k] ?? '').slice(0, k === 'customNote' ? 4000 : 300);
  content.includeFounderRemark = body?.includeFounderRemark === true;

  const token = String(body?.token || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 64);
  const verifyUrl = token ? publicUrl('/offer/verify/' + token) : '';
  const brand = body?.brand && typeof body.brand === 'object'
    ? { name: String(body.brand.name || '').slice(0, 80), tagline: String(body.brand.tagline || '').slice(0, 120), lines: Array.isArray(body.brand.lines) ? body.brand.lines.slice(0, 3).map((x: any) => String(x || '').slice(0, 160)) : [] }
    : null;

  const built = buildOfferDoc({
    content, templateType: content.templateType, org: brand?.name || null,
    refNumber: String(body?.refNumber || '').slice(0, 64), integrityHash: String(body?.integrityHash || '').slice(0, 16),
  });
  return json({
    ok: true,
    html: offerLetterHtml(built.doc, {
      brand, verifyUrl: verifyUrl || undefined, qrSvg: verifyUrl ? await qrSvg(verifyUrl, { size: 128 }) : null,
      mark: 'Preview. This letter has not been issued.',
    }),
    template: built.letter.templateLabel,
    notes: built.decision.notes,
  });
};
