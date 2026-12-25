// src/lib/recruitment/desk-post.ts — ONE VACANCY DESK, TWO DOORS.
//
// The recruitment desk for one vacancy used to live entirely inside /admin/recruitment/seats/[id]. The
// HR desk in the portal (/portal/hr/postings/[id]) now offers the same desk to people who work in HR
// without the admin console. Both pages call the two functions here, so the two doors cannot drift:
//
//   runVacancyDeskPost()  turns one submitted form into one action: a confirmation recorded or
//                         withdrawn with the person's name, or a lifecycle change (publish, pause,
//                         resume, close, reopen, hold, seats, cohort) planned by desk.ts and committed
//                         with its logged reason by applyVacancyChange(). It writes the audit row too.
//   vacancyDeskView()     the view model both pages render. Every comparison is here, never in markup.
//
// WHO MAY CHANGE A VACANCY is decided by the CALLER and passed in as `canEdit` (roles.edit through
// can(), on both pages). This module refuses without it and reads no authorization engine itself.
//
// Moved here from /admin/recruitment/seats/[id] unchanged in behaviour: the same refusals, the same
// sentences, the same audit actions.
import { logAudit } from '@/lib/audit';
import { STATUS_LABEL } from './seats';
import type { OneVacancy } from './vacancy-register';
import {
  CONFIRMATION_KINDS, isConfirmationKind, confirmationsForGate, recordConfirmation, revokeConfirmation,
  recordVacancyEvent, statusBeforeHold, applyVacancyChange, type Actor, type StoreRead, type StoredEvent,
} from './store';
import { availableIntents, isDeskIntent, parseDeskAction, planDeskChange, deskState, eventLabel, INTENT_LABEL, INTENT_FIELDS } from './desk';

const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || e);

export interface DeskPostInput {
  roleId: string;
  fd: FormData;
  vacancy: OneVacancy;
  events: StoreRead<StoredEvent>;
  actor: Actor;
  /** can(user, 'roles.edit'), asked by the page. */
  canEdit: boolean;
  /** The site switch recruitmentPublicationGate. */
  gateEnforced: boolean;
  auditUserId: string;
  ipAddress?: string;
  /** For the server log only. */
  surface: string;
}

export interface DeskPostResult { okMsg: string; errorMsg: string }

export async function runVacancyDeskPost(i: DeskPostInput): Promise<DeskPostResult> {
  let okMsg = '';
  let errorMsg = '';
  const id = i.roleId;
  const actor = i.actor;
  try {
    const fd = i.fd;
    const intent = String(fd.get('_intent') || '');
    const a = i.vacancy.assessment;
    if (!i.canEdit) {
      errorMsg = 'Changing a vacancy needs the roles.edit permission. Nothing was changed.';
    } else if (!i.vacancy.readable || !a) {
      errorMsg = 'The vacancy could not be read, so nothing was changed.';
    } else if (intent === 'confirm') {
      const kind = String(fd.get('kind') || '');
      const note = String(fd.get('note') || '');
      if (!isConfirmationKind(kind)) {
        errorMsg = 'That is not something that can be confirmed. Nothing was saved.';
      } else if (kind === 'lawful-basis' && !a.needsLawfulBasis) {
        errorMsg = 'Only an unpaid internship needs a lawful basis recorded. Nothing was saved.';
      } else {
        const r = await recordConfirmation({ roleId: id, kind, note, actor });
        if (!r.ok) {
          errorMsg = r.error || 'The confirmation was not saved.';
        } else {
          const label = (CONFIRMATION_KINDS.find((k) => k.kind === kind) || { label: kind }).label;
          const ev = await recordVacancyEvent({ roleId: id, kind: 'confirmed:' + kind, reason: note.trim().slice(0, 1000), actor, from: a.status, to: a.status, headcountFrom: a.seats.total, headcountTo: a.seats.total });
          const au = await logAudit({ userId: i.auditUserId, action: 'recruitment.confirm', entity: 'role', entityId: id, diff: { kind, confirmationId: r.id, surface: i.surface }, ipAddress: i.ipAddress });
          okMsg = 'Recorded with your name: ' + label.toLowerCase() + '.'
            + (ev.ok ? '' : ' Its line in the vacancy history was not written (' + String(ev.error || '').slice(0, 120) + '); the confirmation itself is kept.')
            + (au.ok ? '' : ' The audit entry was not written.');
        }
      }
    } else if (intent === 'revoke') {
      const cid = String(fd.get('confirmation') || '');
      const reason = String(fd.get('reason') || '');
      const r = await revokeConfirmation({ id: cid, roleId: id, reason, actor });
      if (!r.ok) {
        errorMsg = r.error || 'The confirmation was not withdrawn.';
      } else {
        const ev = await recordVacancyEvent({ roleId: id, kind: 'revoked:' + r.kind, reason: reason.trim().slice(0, 1000), actor, from: a.status, to: a.status, headcountFrom: a.seats.total, headcountTo: a.seats.total });
        const au = await logAudit({ userId: i.auditUserId, action: 'recruitment.confirmation_revoke', entity: 'role', entityId: id, diff: { kind: r.kind, confirmationId: cid, surface: i.surface }, ipAddress: i.ipAddress });
        okMsg = 'Withdrawn, with your reason. A live vacancy stays live: withdrawing a confirmation blocks the next publication, it does not unpublish.'
          + (ev.ok ? '' : ' Its line in the vacancy history was not written.')
          + (au.ok ? '' : ' The audit entry was not written.');
      }
    } else if (isDeskIntent(intent)) {
      const parsed = parseDeskAction(intent, {
        reason: fd.get('reason'), seats: fd.get('seats'), approvedBy: fd.get('approvedBy'), startsOn: fd.get('startsOn'),
      });
      if (!parsed.ok) {
        errorMsg = parsed.error + ' Nothing was changed.';
      } else {
        const state = deskState(a, { beforeHold: statusBeforeHold(i.events.rows), cohorts: i.events.rows.filter((e) => e.kind === 'new-cohort').length });
        const planned = planDeskChange({ assessment: a, state, action: parsed.action, actor: { id: actor.userId, name: actor.name, authorised: i.canEdit }, gateEnforced: i.gateEnforced });
        if (!planned.ok) {
          errorMsg = planned.reason;
        } else {
          const p = planned.plan;
          const w = await applyVacancyChange({
            roleId: id,
            expect: { jobStatus: a.role.jobStatus, isOpen: a.role.isOpen, openings: a.role.openings },
            set: p.set,
            event: { roleId: id, kind: p.event.kind, reason: p.event.reason, actor, from: p.event.from, to: p.event.to, headcountFrom: p.event.headcountFrom, headcountTo: p.event.headcountTo },
          });
          if (!w.ok) {
            errorMsg = w.error;
          } else {
            const au = await logAudit({
              userId: i.auditUserId, action: 'recruitment.vacancy.' + p.event.kind, entity: 'role', entityId: id,
              diff: { from: p.event.from, to: p.event.to, headcountFrom: p.event.headcountFrom, headcountTo: p.event.headcountTo, jobStatus: p.set.jobStatus ?? null, reason: p.event.reason, gateEnforced: i.gateEnforced, blockersOutstanding: p.unenforcedBlockers.length, surface: i.surface },
              ipAddress: i.ipAddress,
            });
            const moved = p.next.status !== state.status;
            okMsg = INTENT_LABEL[intent] + ': done.'
              + (moved ? ' It is now ' + STATUS_LABEL[p.next.status].toLowerCase() + '.' : '')
              + (p.next.headcount !== state.headcount ? ' Approved seats: ' + p.next.headcount + '.' : '')
              + (p.unenforcedBlockers.length ? ' It went live with ' + p.unenforcedBlockers.length + ' publication blocker(s) outstanding, because the gate is not switched on; they are written into the history.' : '')
              + (au.ok ? '' : ' The audit entry was not written; the vacancy history has the change.');
          }
        }
      }
    } else {
      errorMsg = 'That is not an action this desk takes. Nothing was changed.';
    }
  } catch (e: any) {
    console.error('[' + i.surface + '] action failed:', reasonOf(e));
    errorMsg = 'The action failed, and nothing is reported as done: ' + reasonOf(e).slice(0, 200);
  }
  return { okMsg, errorMsg };
}

/** The view model of one vacancy desk. Pure. */
export function vacancyDeskView(v: OneVacancy, events: StoreRead<StoredEvent>, canEdit: boolean) {
  const a = v.assessment;
  const notFound = v.readable && !a;
  const archived = !!a && String(a.role.jobStatus || '').toUpperCase() === 'ARCHIVED';
  const fromRequisition = !!a && a.seats.source === 'requisition';
  const stored = confirmationsForGate(v.confirmations.rows);
  const confirmRows = !a ? [] : CONFIRMATION_KINDS.filter((k) => k.kind !== 'lawful-basis' || a.needsLawfulBasis).map((k) => {
    const current = k.kind === 'lawful-basis' ? a.lawfulBasis : a.confirmations[k.kind];
    const source = k.kind === 'lawful-basis' ? (a.lawfulBasis ? 'recorded' : 'none') : a.confirmationSource[k.kind];
    const mine = stored[k.kind];
    const inForce = v.confirmations.rows.filter((c) => c.kind === k.kind).length;
    return {
      kind: k.kind, label: k.label, asks: k.asks,
      has: !!current,
      by: current ? current.by : '',
      at: current ? String(current.at).slice(0, 10) : '',
      note: current ? current.note : '',
      sourceLabel: source === 'recorded' ? 'Recorded on this desk' : source === 'requisition' ? 'From the approved requisition' : '',
      storedId: mine ? mine.id : '',
      olderNote: inForce > 1 ? ' (' + (inForce - 1) + ' earlier confirmation(s) still in force)' : '',
    };
  });
  const intents = !a || !canEdit ? [] : availableIntents(a.status, archived)
    .filter((it) => !(fromRequisition && (it === 'resize' || it === 'new-cohort')))
    .map((it) => ({
      intent: it, label: INTENT_LABEL[it],
      reason: INTENT_FIELDS[it].includes('reason'),
      seats: INTENT_FIELDS[it].includes('seats'),
      approvedBy: INTENT_FIELDS[it].includes('approvedBy'),
      startsOn: INTENT_FIELDS[it].includes('startsOn'),
      makesLive: it === 'publish' || it === 'resume' || it === 'reopen',
      stops: it === 'pause' || it === 'close' || it === 'hold',
    }));
  const blockers = a ? a.gate.blockers : [];
  const passes = !!a && a.gate.publishable;
  const attention = a ? [...a.disagreements, ...a.distribution.attention] : [];
  const history = events.rows.map((e) => ({
    at: e.at.slice(0, 16).replace('T', ' '),
    what: eventLabel(e.kind),
    change: e.from && e.to && e.from !== e.to ? 'from ' + e.from + ' to ' + e.to : '',
    seats: e.headcountFrom !== e.headcountTo ? 'seats from ' + (e.headcountFrom ?? 'none') + ' to ' + (e.headcountTo ?? 'none') : '',
    by: e.actorName || 'Unnamed account',
    reason: e.reason || '',
  }));
  const nums = !a ? [] : [
    { k: 'Approved seats', v: a.counts.total == null ? 'None recorded' : String(a.counts.total), src: a.seats.source === 'requisition' ? 'approved requisition' : a.seats.source === 'role' ? 'set on the role' : '' },
    { k: 'Joined', v: String(a.counts.joined), src: '' },
    { k: 'Reserved by an offer', v: String(a.counts.reserved), src: '' },
    { k: 'Available', v: a.counts.available == null ? '-' : String(a.counts.available), src: '' },
    { k: 'Still to fill', v: a.counts.toFill == null ? '-' : String(a.counts.toFill), src: '' },
    { k: 'Released offers', v: String(a.counts.released.expired + a.counts.released.withdrawn + a.counts.released.declined), src: '' },
    { k: 'Apply takes', v: a.distribution.accepting === 'applications' ? 'Applications' : a.distribution.accepting === 'waitlist' ? 'Waitlist' : 'Nothing', src: '' },
  ];
  return {
    a, notFound, archived, fromRequisition, confirmRows, intents, blockers, passes, attention, history, nums,
    hasHistory: history.length > 0,
    hasAttention: attention.length > 0,
    hasBlockers: blockers.length > 0,
    hasIntents: intents.length > 0,
    wouldMoveText: a && a.wouldMove ? 'On its own the lifecycle would move this to: ' + STATUS_LABEL[a.wouldMove].toLowerCase() + '. Nothing moves it automatically yet.' : '',
    statusText: a ? STATUS_LABEL[a.status] : '',
    title: a ? a.role.title : 'Vacancy',
    noOfInternsNote: a && a.role.noOfInterns != null && a.counts.total == null
      ? 'The AICTE form says ' + a.role.noOfInterns + ' intern(s). That figure is not an approval, so it is not read as seats.' : '',
    confirmTableMissing: v.confirmations.tableMissing || events.tableMissing,
    confirmUnreadable: !v.confirmations.readable && !v.confirmations.tableMissing && !!a,
  };
}
