// POST /api/portal/hr/letter-send — email a letter written on the HR desk to the person it is about.
//
// The desk's door to the same sender the console uses (src/lib/hr/letter-mail.ts sendLetterEmail), for
// the page at /portal/hr/letters/write. A fetch and not a form post for the console's reason: the letter
// is composed in the browser, and a reload would lose everything typed if the send failed.
//
// ASKED HERE, IN THIS ORDER, because a disabled button is a courtesy and this is the lock:
//   1. not sent from another site (Sec-Fetch-Site, src/lib/workforce/form-origin.ts);
//   2. requireHrDesk(): signed in, employee.manage in the compiled matrix, and the viewer's own record
//      open and not an internship (the HR lead excepted);
//   3. the letter is one of the desk's three, about a person on the register who is not the viewer, and
//      it is not addressed to the viewer (src/lib/hr/letters-desk-rule.ts deskLetterRefusal). The
//      person is read again here, by id, rather than trusted from the form, and the name the email
//      uses is the register's.
//
// Every refusal is a sentence with ok:false, so the page shows it beside the button. sendLetterEmail
// never throws; the audit line it writes names the desk and the record.
import type { APIRoute } from 'astro';
import { requireHrDesk } from '@/lib/workforce/hr-desk';
import { crossSitePost } from '@/lib/workforce/form-origin';
import { employeeForDocument } from '@/lib/hr/hr-documents-store';
import { deskLetterRefusal } from '@/lib/hr/letters-desk-rule';
import { sendLetterEmail, MAX_LETTER_HTML, MAX_NOTE_HTML } from '@/lib/hr/letter-mail';

export const prerender = false;

// Declared before the handler that uses them. `const` is not hoisted.
const SURFACE = '/portal/hr/letters/write';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function str(v: unknown, cap = 300): string {
  return String(v ?? '').trim().slice(0, cap);
}

export const POST: APIRoute = async ({ request, locals }) => {
  if (crossSitePost(request)) {
    return json({ ok: false, message: 'That request came from another site, so nothing was sent.' }, 403);
  }
  const user = (locals as any)?.user;
  const gate = await requireHrDesk(user, SURFACE);
  if (!gate.ok) {
    return json({ ok: false, message: gate.title + '. ' + gate.reason }, user?.id ? 403 : 401);
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, message: 'That request was not readable, so nothing was sent.' }, 400);
  }

  const letterHtml = String(body?.letterHtml ?? '');
  const noteHtml = String(body?.noteHtml ?? '');
  if (letterHtml.length > MAX_LETTER_HTML) {
    return json({ ok: false, message: 'That letter is larger than a letter should be, so nothing was sent.' }, 413);
  }
  if (noteHtml.length > MAX_NOTE_HTML) {
    return json({ ok: false, message: 'That covering message is too long to send. Shorten it and try again.' }, 413);
  }
  if (!letterHtml.trim()) {
    return json({ ok: false, message: 'The letter did not reach the server, so nothing was sent. Reload the page and try again.' }, 400);
  }

  const typeKey = str(body?.typeKey, 60);
  const recipientEmail = str(body?.recipientEmail, 254);
  const read = await employeeForDocument(str(body?.employeeId, 64));
  if (!read.ok) return json({ ok: false, message: read.error });
  const person = read.value;
  const refusal = deskLetterRefusal({
    typeKey,
    person: person ? { id: person.id, userId: person.userId, emails: person.emails } : null,
    recipientEmail,
    viewer: { userId: user?.id ?? null, email: user?.email ?? null, employeeId: gate.workspace?.employeeId ?? null },
  });
  if (refusal || !person) return json({ ok: false, message: refusal || 'Choose the person from the register. Nothing was sent.' });

  const out = await sendLetterEmail({
    actorUserId: user?.id ? String(user.id) : null,
    surface: 'desk',
    employeeId: person.id,
    typeKey,
    noteHtml,
    letterHtml,
    ctx: {
      recipientName: person.name,
      recipientEmail,
      roleTitle: str(body?.roleTitle),
      department: str(body?.department),
      refNumber: str(body?.refNumber, 64),
      issueDate: str(body?.issueDate, 40),
      signatoryName: str(body?.signatoryName),
      signatoryTitle: str(body?.signatoryTitle),
    },
  });
  return json({ ok: out.sent, message: out.message, removed: out.removed });
};
