// src/lib/hr/letters-desk.ts — THE ONE READ THE DESK'S DOCUMENT PAGES ADD: whose document is this?
//
// An issued document names the record it was issued for (employee_id) when it was issued from a
// record, and always the address it was prepared for. The desk never opens, emails, revokes or prints
// a document about the viewer (src/lib/hr/letters-desk-rule.ts), so before it does any of those it
// reads that record again and asks isOwnPerson() over everything that ties it to a person: the record,
// its sign-in, its addresses and the document's own address. A record that cannot be read refuses.
import { employeeForDocument } from '@/lib/hr/hr-documents-store';
import { isOwnPerson, type DeskPerson, type DeskViewer } from '@/lib/hr/letters-desk-rule';

export type DocumentOwnership = { ok: true; own: boolean } | { ok: false; error: string };

export async function documentIsViewers(
  doc: { employeeId: string | null; recipientEmail: string | null | undefined },
  viewer: DeskViewer,
): Promise<DocumentOwnership> {
  let person: DeskPerson = { id: String(doc.employeeId || ''), emails: [doc.recipientEmail] };
  if (doc.employeeId) {
    const r = await employeeForDocument(doc.employeeId);
    if (!r.ok) return { ok: false, error: r.error };
    if (r.value) person = { id: r.value.id, userId: r.value.userId, emails: [...r.value.emails, doc.recipientEmail] };
  }
  return { ok: true, own: isOwnPerson(person, viewer) };
}

/**
 * The cheap version for a list: the record id and the document's address only, no read. A line it
 * marks is listed without a link; the document's own page asks documentIsViewers() before showing it.
 */
export function listedAsViewers(doc: { employeeId: string | null; recipientEmail: string | null | undefined }, viewer: DeskViewer): boolean {
  return isOwnPerson({ id: String(doc.employeeId || ''), emails: [doc.recipientEmail] }, viewer);
}
