// src/lib/workforce/portal-page.ts — what a track portal page (/portal/intern, /portal/contract, ...)
// needs before it renders, decided in one place so the five pages stay five lines each.
//
// THREE OUTCOMES. A redirect (not signed in, or this is somebody else's portal: they are sent to their
// own), a refusal in words (no employee record, a closed record), or the page. An administrator who
// may manage employee records can open any portal with ?preview=1 to see what that group is shown;
// a preview renders the sections only and reads nobody's record.
import { can } from '@/lib/auth/permissions';
import { resolvePortalIdentity, type PortalIdentity } from '@/lib/workforce/portal-identity';
import { portalFor, LEVEL_LABELS, type Track, type PortalDef } from '@/lib/workforce/portals';

export interface PortalFact { label: string; value: string }

/** The door to the HR workbench, for somebody hired into the HR department. */
export interface PortalWorkbenchDoor {
  /** 'waiting' until HR marks onboarding complete; the door says so instead of disappearing. */
  state: 'open' | 'waiting';
  /** "R02 Talent Acquisition", when the listing they were hired into maps to a specialisation. */
  specialisation: string | null;
}

export interface PortalPageData {
  preview: boolean;
  portal: PortalDef;
  identity: PortalIdentity | null;
  facts: PortalFact[];
  /** Open and in-progress tasks on their own list. Null when it could not be read. */
  openTasks: number | null;
  /** Null for everybody outside HR, in a preview, and when the read did not answer (a hidden door claims nothing). */
  workbench: PortalWorkbenchDoor | null;
}

export type PortalPageResult =
  | { kind: 'redirect'; to: string }
  | { kind: 'denied'; title: string; reason: string }
  | { kind: 'page'; data: PortalPageData };

const fmt = (iso: string | null | undefined): string => {
  if (!iso) return '';
  const d = new Date(String(iso).slice(0, 10) + 'T00:00:00Z');
  return isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

const TRACK_WORDS: Readonly<Record<Track, string>> = {
  employee: 'Employee', intern: 'Internship', contract: 'Contract', freelance: 'Freelance',
  consultant: 'Consultancy', volunteer: 'Volunteering',
};

export async function loadTrackPortal(user: any, url: URL, track: Track): Promise<PortalPageResult> {
  const portal = portalFor(track);
  if (!user) return { kind: 'redirect', to: '/portal/login?next=' + encodeURIComponent(portal.path) };

  if (url.searchParams.get('preview') === '1' && can(user, 'employee.manage')) {
    return { kind: 'page', data: { preview: true, portal, identity: null, facts: [], openTasks: null, workbench: null } };
  }

  const gate = await resolvePortalIdentity(user, portal.path);
  if (!gate.ok) {
    if (gate.redirect) return { kind: 'redirect', to: gate.redirect };
    return { kind: 'denied', title: gate.title, reason: gate.reason };
  }
  const id = gate.identity;
  // Somebody else's portal: their own is one hop away, and the pages behind it are the same.
  if (id.track.track !== track) return { kind: 'redirect', to: id.portal.path };

  const ws = id.workspace;
  const facts: PortalFact[] = [];
  facts.push({ label: 'Engagement', value: TRACK_WORDS[track] + (ws.employmentType ? ' (' + ws.employmentType + ')' : '') });
  facts.push({ label: 'Level', value: LEVEL_LABELS[id.level.band] });
  if (ws.joiningDate) facts.push({ label: 'Started', value: fmt(ws.joiningDate) });

  // The end of a fixed-term engagement, from the same engine that issues the certificate: the offer's
  // duration, moved forward for an intern's leave, or a date HR set by hand.
  if (track !== 'employee') {
    try {
      const { listEngagements } = await import('@/lib/hr/completion-engine');
      const e = await listEngagements({ employeeId: ws.employeeId });
      const one = e.ready ? e.value[0] : undefined;
      if (one && one.endDate) {
        facts.push({ label: 'Ends', value: fmt(one.endDate) + (one.leaveDaysAdded > 0 ? ' (moved ' + one.leaveDaysAdded + ' day' + (one.leaveDaysAdded === 1 ? '' : 's') + ' for leave)' : '') });
        if (one.daysLeft !== null && one.daysLeft >= 0) facts.push({ label: 'Days left', value: String(one.daysLeft) });
      }
      if (one && one.outcome === 'certificate_issued') facts.push({ label: 'Completion', value: 'Certificate issued' + (one.certificateSerial ? ' (' + one.certificateSerial + ')' : '') });
    } catch (err: any) {
      console.error('[portal-page] engagement', err?.cause?.message || err?.message);
    }
  }

  // THE HR WORKBENCH, opened by the position rather than by anybody. The same decision the page itself
  // makes (decideWorkbench), from the role this record was hired into, so the door and the page agree.
  // One self-scoped read. A failure hides the door and is logged; it never says "you are not in HR".
  let workbench: PortalWorkbenchDoor | null = null;
  try {
    const { hiredRoleFor } = await import('@/lib/workforce/hr-workbench-gate');
    const { decideWorkbench } = await import('@/lib/workforce/position-access');
    const { holdsCapability } = await import('@/lib/auth/capability');
    const hired = await hiredRoleFor(ws.employeeId);
    const d = decideWorkbench({
      holdsEmployeeManage: holdsCapability(user, 'employee.manage'),
      // The portal gate already refuses a closed record; asked again so this door can never outlive one.
      record: ws.isActive === false ? 'inactive' : 'ok',
      isIntern: ws.isIntern,
      onboardingStatus: ws.onboardingStatus,
      recordDepartmentId: ws.department ? ws.department.id : null,
      designation: ws.designation,
      hiredRole: hired.role,
      hiredRoleRead: hired.read,
    }, '/portal/employee/workbench');
    const spec = d.ok ? d.specialisation : (d.kind === 'waiting' ? d.specialisation : null);
    const specWords = spec ? spec.key + ' ' + spec.name : null;
    if (d.ok) workbench = { state: 'open', specialisation: specWords };
    else if (d.kind === 'waiting') workbench = { state: 'waiting', specialisation: specWords };
    if (specWords) facts.push({ label: 'Specialisation', value: specWords });
  } catch (err: any) {
    console.error('[portal-page] workbench', err?.cause?.message || err?.message);
  }

  // THEIR HR PARTNER (Directive XXIII slice J1), from the HR partner register: named for them, for their
  // team, or for their department. Information only; it routes nothing. Shown once the register is set
  // up; a register that is not set up, or a read that did not answer, adds no line (never "none named"),
  // and the failure is logged.
  try {
    const { partnersForPerson } = await import('@/lib/hr/partner-register');
    const { civilToday } = await import('@/lib/page-safety');
    const p = await partnersForPerson(ws.employeeId, civilToday(), { forSelf: true });
    if (p.state === 'ok') {
      facts.push({ label: 'HR partner', value: p.primary ? p.primary.name + (p.primary.designation ? ', ' + p.primary.designation : '') : 'Not named yet' });
    } else if (p.state === 'failed') {
      console.error('[portal-page] hr partner', p.reason);
    }
  } catch (err: any) {
    console.error('[portal-page] hr partner', err?.cause?.message || err?.message);
  }

  let openTasks: number | null = null;
  try {
    const { taskCounts } = await import('@/lib/employee-tasks');
    const c = await taskCounts(ws.employeeId);
    openTasks = Number(c.open || 0) + Number(c.inProgress || 0);
  } catch (err: any) {
    console.error('[portal-page] tasks', err?.cause?.message || err?.message);
  }

  return { kind: 'page', data: { preview: false, portal, identity: id, facts, openTasks, workbench } };
}
