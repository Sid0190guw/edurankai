// Employee flagging system per Recruitment & Work Policy v2.1.
// Three severity levels. Three-strike rule on Level 1 auto-escalates to L2.
// All flags written are immutable (no edits, no deletes) — only superseded.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { ensureBatch } from '@/lib/ensure-once';

function rows(r: any): any[] { return Array.isArray(r) ? r : (r?.rows || []); }

/** The real Postgres reason is on `e.cause`; `e.message` is only the SQL that failed. */
const logFail = (tag: string, e: any) =>
  console.error('[hr-flags] ' + tag, e?.cause?.message || e?.message);

/**
 * WHETHER A PERSON RAISED A FLAG, AS ONE SQL CONDITION EVERY COUNT SHARES.
 *
 * A strike is a flag a person raised; the attendance monitors' warnings and the automatic escalation
 * row are advisory and never count. That was tested as `flagged_by_user_id IS NOT NULL`, but the
 * column is REFERENCES users(id) ON DELETE SET NULL, so deleting the account of whoever raised flags
 * silently turned all of them into monitor flags and dropped them out of the three-strike count. The
 * raiser's name survives the deletion, so it decides when the id is gone: every automated writer
 * names itself ("Attendance monitor", "... (attendance monitor)", "System (auto-escalation)"), and
 * raiseFlag() adds "(monitor)" to the name of any flag raised without an account.
 * A flag with neither an id nor a name is not counted, which is the direction that cannot escalate
 * anybody on a record nobody can attribute.
 *
 * `alias` is a table alias from this module's own queries, never user input.
 */
export function personRaised(alias = '') {
  if (alias && !/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('personRaised: bad alias');
  const a = alias ? alias + '.' : '';
  return sql.raw('(' + a + 'flagged_by_user_id IS NOT NULL OR (COALESCE(' + a + 'is_escalation, false) = false'
    + ' AND ' + a + "flagged_by_name IS NOT NULL AND " + a + "flagged_by_name !~* 'monitor'"
    + ' AND ' + a + "flagged_by_name <> 'System (auto-escalation)'))");
}

/** The strikes that stand behind an escalation row `f`: level-1 flags on the same person, raised by a
    person, not overturned, and no later than the escalation itself. */
function strikesBehind(alias: string) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('strikesBehind: bad alias');
  const f = sql.raw(alias);
  return sql`(SELECT COUNT(*)::int FROM hr_employee_flags s
     WHERE s.employee_id = ${f}.employee_id AND s.level = 1 AND s.id <> ${f}.id AND s.created_at <= ${f}.created_at
       AND COALESCE(s.appeal_status, '') <> 'overturned' AND ${personRaised('s')})`;
}

/**
 * Create the flag table if it is absent. Idempotent, safe on every call.
 *
 * WAS a hand-rolled `let ready` memo with `catch (_) {}` inside it. That combination is worse than
 * either half: the failure was never logged, AND the resolved promise was cached for the lifetime of
 * the process, so one transient DDL error meant every flag screen showed an empty list and every
 * raiseFlag() failed for as long as the server ran, with nothing anywhere saying why. ensureOnce()
 * drops a failed run from its cache so the next request retries; the catch below names the reason
 * and re-throws so that drop actually happens.
 */
export const FLAGS_DDL = `
CREATE TABLE IF NOT EXISTS hr_employee_flags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
  level SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 3),
  breach_type VARCHAR(80) NOT NULL,
  description TEXT NOT NULL,
  action_taken TEXT,
  flagged_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  flagged_by_name VARCHAR(200),
  is_escalation BOOLEAN NOT NULL DEFAULT false,
  escalated_from_count INT,
  appeal_status VARCHAR(20),
  appeal_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_flags_emp_idx ON hr_employee_flags (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hr_flags_level_idx ON hr_employee_flags (level, created_at DESC);
`;

export function ensureFlagsSchema(): Promise<void> {
  return ensureBatch('hr_flags_v2', FLAGS_DDL);
}

// Breach catalogue — exact strings from policy v2.1.
export const BREACH_TYPES = {
  // Level 1
  late_deliverable: { level: 1, label: 'Late deliverable (unreported)', action: 'Written warning · Noted in record' },
  hours_breach: { level: 1, label: 'Hours breach (over or under)', action: 'Counselling session · Written warning' },
  communication_failure: { level: 1, label: 'Communication failure', action: 'Warning · Performance review triggered' },
  // Level 2
  misrepresentation: { level: 2, label: 'Misrepresentation', action: 'Immediate review · Likely termination · No certificate' },
  plagiarism_ai_abuse: { level: 2, label: 'Plagiarism / AI abuse', action: 'Immediate review · Score voided · Possible termination' },
  unprofessional_conduct: { level: 2, label: 'Unprofessional conduct', action: 'Formal investigation · Suspension pending review' },
  publicised_letter: { level: 2, label: 'Published an offer letter or its terms', action: 'Written warning · Removal required · Formal review' },
  // Level 3
  controlled_disclosure: { level: 3, label: 'Controlled-work disclosure', action: 'Immediate termination · No certificate · Referral to the authorities' },
  confidentiality_breach: { level: 3, label: 'Confidentiality breach', action: 'Immediate termination · No certificate · Legal action possible' },
  ip_theft: { level: 3, label: 'IP theft', action: 'Immediate termination · Legal proceedings' },
  undisclosed_coi: { level: 3, label: 'Conflict of interest (undisclosed)', action: 'Immediate termination · No reference provided' },
  harassment: { level: 3, label: 'Harassment or abuse', action: 'Immediate termination · Formal report · Possible legal referral' },
} as const;
export type BreachType = keyof typeof BREACH_TYPES;

export async function raiseFlag(opts: {
  employeeId: string;
  breachType: BreachType;
  description: string;
  actionTaken?: string;
  flaggedByUserId?: string;
  flaggedByName?: string;
}): Promise<{ ok: boolean; flagId?: string; autoEscalated?: boolean; error?: string }> {
  await ensureFlagsSchema();
  const spec = BREACH_TYPES[opts.breachType];
  if (!spec) return { ok: false, error: 'unknown breach type' };
  // What was actually done, as the person raising it wrote it. When they wrote nothing, nothing has
  // been done yet: the catalogue's outcome for this breach type (spec.action) is what policy allows
  // after an investigation and the employee's reply, and storing it here recorded a decision nobody
  // had taken, such as a termination, as the action taken.
  const actionTaken = String(opts.actionTaken || '').trim() || 'None yet. Pending review; the employee is heard before anything is decided.';
  // A FLAG RAISED WITH NO PERSON'S ACCOUNT IS A MONITOR'S, AND ITS NAME SAYS SO. personRaised() tells a
  // deleted raiser's flags from a monitor's by the name, so an automated caller that passed a
  // person's name (whoever started a run) would otherwise turn its advisory warning into a strike.
  const givenName = String(opts.flaggedByName || '').trim();
  const byName = opts.flaggedByUserId ? (givenName || null)
    : /monitor/i.test(givenName) ? givenName
    : givenName ? givenName + ' (monitor)' : 'Monitor';

  try {
    const ins = rows(await db.execute(sql`
      INSERT INTO hr_employee_flags (employee_id, level, breach_type, description, action_taken, flagged_by_user_id, flagged_by_name)
      VALUES (${opts.employeeId}, ${spec.level}, ${opts.breachType}, ${opts.description}, ${actionTaken}, ${opts.flaggedByUserId || null}, ${byName ? byName.slice(0, 200) : null})
      RETURNING id
    `));
    const flagId = ins[0]?.id;

    // Three-strike rule — three Level 1 breaches within the engagement
    // auto-escalate to a Level 2 review (a separate flag row marking it).
    //
    // A WARNING THAT WAS OVERTURNED ON APPEAL IS NOT A STRIKE. The count used to include them, so a
    // person who won an appeal still moved towards a formal review for the thing they were cleared
    // of. The escalation opens a review by people; it decides nothing on its own.
    //
    // NOR IS A FLAG NO PERSON RAISED. The attendance monitors raise hours_breach warnings on their
    // own; automated detection is advisory, so those warnings are recorded and shown but never count
    // towards an escalation, and raising one never triggers it. A strike is a flag a person raised
    // (personRaised(), which survives the raiser's account being deleted).
    let autoEscalated = false;
    if (spec.level === 1 && opts.flaggedByUserId) {
      const l1count = rows(await db.execute(sql`
        SELECT COUNT(*)::int AS n FROM hr_employee_flags
        WHERE employee_id = ${opts.employeeId} AND level = 1
          AND COALESCE(appeal_status, '') <> 'overturned'
          AND ${personRaised()}
      `))[0]?.n || 0;
      if (l1count >= 3 && l1count % 3 === 0) {
        await db.execute(sql`
          INSERT INTO hr_employee_flags (employee_id, level, breach_type, description, action_taken, flagged_by_name, is_escalation, escalated_from_count)
          VALUES (${opts.employeeId}, 2, 'three_strike_escalation', 'Automatic escalation — 3 Level 1 breaches accumulated within engagement period (Recruitment & Work Policy §05 three-strike rule).', 'Formal Level 2 review triggered. HR + line manager to convene.', 'System (auto-escalation)', true, ${l1count})
        `);
        autoEscalated = true;
      }
    }

    return { ok: true, flagId, autoEscalated };
  } catch (e: any) {
    // e.message for a drizzle/postgres-js failure is only the SQL that was attempted; the actual
    // reason ("null value in column ... violates not-null constraint") lives on e.cause. Returning
    // the SQL told whoever raised the flag nothing at all about why it did not save.
    logFail('raiseFlag', e);
    return { ok: false, error: String(e?.cause?.message || e?.message || 'db error').slice(0, 400) };
  }
}

/** One person's flags, newest first. `person_raised` says whether the row can be a strike, and
    `strikes_behind`, on an escalation row, how many strikes still stand behind it. */
export async function listFlags(employeeId: string) {
  await ensureFlagsSchema();
  return rows(await db.execute(sql`
    SELECT f.id, f.level, f.breach_type, f.description, f.action_taken, f.flagged_by_name,
      f.is_escalation, f.escalated_from_count, f.appeal_status, f.appeal_notes, f.created_at,
      ${personRaised('f')} AS person_raised,
      CASE WHEN f.is_escalation THEN ${strikesBehind('f')} END AS strikes_behind
    FROM hr_employee_flags f WHERE f.employee_id = ${employeeId}
    ORDER BY f.created_at DESC
  `));
}

/** The strikes on a list of flag rows (from listFlags): level 1, raised by a person, not overturned.
    The one count every screen shows, so a profile badge cannot disagree with the escalation rule. */
export function standingStrikes(flags: any[]): number {
  return flags.filter((f) => Number(f.level) === 1 && !f.is_escalation && !!f.person_raised
    && String(f.appeal_status || '') !== 'overturned').length;
}

/** An escalation row that no longer has three standing strikes behind it: raised automatically from
    monitor warnings before they stopped counting, or left behind when a strike was overturned. */
export function escalationUnsupported(f: { is_escalation?: any; isEscalation?: any; strikes_behind?: any; strikesBehind?: any; appeal_status?: any; appealStatus?: any }): boolean {
  const esc = !!(f.is_escalation ?? f.isEscalation);
  const behind = f.strikes_behind ?? f.strikesBehind;
  const appeal = String((f.appeal_status ?? f.appealStatus) || '');
  return esc && appeal !== 'overturned' && behind !== null && behind !== undefined && Number(behind) < 3;
}

export const APPEAL_STATUSES = ['pending', 'upheld', 'modified', 'overturned'] as const;
export type AppealStatus = (typeof APPEAL_STATUSES)[number];

export const APPEAL_LABELS: Record<AppealStatus, string> = {
  pending: 'Appeal lodged, awaiting decision',
  upheld: 'Appeal rejected — the flag stands',
  modified: 'Appeal partly accepted — the flag was modified',
  overturned: 'Appeal accepted — the flag is overturned',
};

/**
 * Decide an appeal against a flag.
 *
 * THIS WAS THE ONLY WRITER OF AN APPEAL OUTCOME AND NOTHING CALLED IT. The module's single consumer
 * was /admin/hr/employees/[id].astro, which imports raiseFlag and listFlags and neither of the two
 * functions below. So a Level 3 breach flag — the kind whose recorded action is "immediate
 * termination, no certificate, legal action possible" — could be raised against a named employee and
 * its appeal could never be decided by any screen in the product. appeal_status and appeal_notes
 * were columns that could only ever hold NULL.
 *
 * /admin/hr/flags now calls this. A decision needs a written reason: an appeal outcome recorded with
 * no rationale is exactly the record that cannot be defended to the person it is about.
 */
export async function setAppealStatus(
  flagId: string,
  status: AppealStatus,
  notes: string,
  /** Who is deciding. An appeal is decided by someone other than the person who raised the flag and
      the person it is about; the decision is written to the audit log under their name. */
  decider?: { id: string; name?: string | null },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!flagId) return { ok: false, error: 'No flag was identified.' };
  if (!(APPEAL_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, error: 'Unknown appeal outcome.' };
  }
  const note = String(notes || '').trim();
  const deciderId = String(decider?.id || '');
  const deciderOk = /^[0-9a-f-]{36}$/i.test(deciderId);
  try {
    await ensureFlagsSchema();
    // The row first: its current outcome decides which rules apply, and its people decide who may
    // apply them.
    const f = rows(await db.execute(sql`
      SELECT f.flagged_by_user_id::text AS raised_by, e.user_id::text AS subject_user,
             COALESCE(f.appeal_status, '') AS current_status, f.is_escalation,
             ${deciderOk ? sql`EXISTS (SELECT 1 FROM hr_employee_flags s
                 WHERE s.employee_id = f.employee_id AND s.level = 1 AND s.id <> f.id AND s.created_at <= f.created_at
                   AND COALESCE(s.appeal_status, '') <> 'overturned' AND s.flagged_by_user_id = ${deciderId}::uuid)` : sql`false`} AS raised_a_strike
        FROM hr_employee_flags f LEFT JOIN hr_employees e ON e.id = f.employee_id
       WHERE f.id = ${flagId}::uuid LIMIT 1`))[0];
    if (!f) return { ok: false, error: 'That flag no longer exists, so nothing was decided.' };
    const current = String(f.current_status || '');

    // LODGING AN APPEAL IS OPEN; CHANGING A DECISION IS A DECISION. Marking an undecided flag as
    // "appeal lodged" needs nobody's independence. But setting a DECIDED appeal back to pending used
    // to skip every check below, so the person who raised a flag could undo an independent
    // "overturned" with no reason, and the flag counted as a strike again. Reopening is now held to
    // the same rules as deciding.
    const isDecision = status !== 'pending' || (current !== '' && current !== 'pending');
    if (isDecision) {
      if (note.length < 15) {
        return { ok: false, error: 'Give the reason for this decision, in at least 15 characters. An appeal outcome with no rationale on the record cannot be defended to the person it is about.' };
      }
      if (!deciderOk) return { ok: false, error: 'We could not confirm who is deciding, so nothing was decided.' };
      // Independence: the person who raised the flag cannot judge the appeal against it, nobody
      // decides an appeal about themselves, and for an escalation (which no person raised) nobody
      // who raised one of the strikes behind it decides the appeal against it.
      if (f.raised_by && f.raised_by === deciderId) return { ok: false, error: 'You raised this flag, so someone else has to decide the appeal against it.' };
      if (f.subject_user && f.subject_user === deciderId) return { ok: false, error: 'This flag is about you, so someone else has to decide the appeal.' };
      if (f.is_escalation && f.raised_a_strike) return { ok: false, error: 'You raised one of the strikes behind this escalation, so someone else has to decide the appeal against it.' };
    }
    if (status === current && !note) return { ok: false, error: 'That is already the recorded outcome, so nothing changed.' };
    // Only if nobody changed it meanwhile; an empty note never wipes the reason already on record.
    const r = rows(await db.execute(sql`
      UPDATE hr_employee_flags SET appeal_status = ${status}, appeal_notes = COALESCE(${note.slice(0, 4000) || null}, appeal_notes)
      WHERE id = ${flagId}::uuid AND COALESCE(appeal_status, '') = ${current}
      RETURNING id`));
    if (r.length === 0) return { ok: false, error: 'That flag changed while this page was open, so nothing was decided. Reload it.' };
    // The decision and its reason, under the decider's name. The flag row keeps only the latest
    // outcome; the audit log keeps each one.
    const { logAudit } = await import('@/lib/audit');
    await logAudit({ userId: deciderOk ? deciderId : null, action: 'hr.flag.appeal_decided', entity: 'hr_employee_flag', entityId: flagId,
      diff: { status, previous: current || null, notes: note.slice(0, 1000), decidedBy: decider?.name || null } });
    return { ok: true };
  } catch (e: any) {
    logFail('setAppealStatus', e);
    return { ok: false, error: String(e?.cause?.message || e?.message || 'The decision was not recorded.') };
  }
}

export interface FlagRow {
  id: string;
  employeeId: string;
  employeeName: string | null;
  employeeEmail: string | null;
  level: number;
  breachType: string;
  breachLabel: string;
  description: string;
  actionTaken: string | null;
  flaggedByName: string | null;
  /** A person raised it, so it can be a strike. Monitor warnings and the escalation row cannot. */
  personRaised: boolean;
  isEscalation: boolean;
  /** On an escalation row, the strikes that still stand behind it; null on every other row. */
  strikesBehind: number | null;
  appealStatus: AppealStatus | null;
  appealNotes: string | null;
  createdAt: string;
}

export type FlagsResult = { ok: true; rows: FlagRow[] } | { ok: false; reason: string };

/**
 * Every flag across the organisation, newest first — the appeals desk's read.
 *
 * Discriminated: an empty disciplinary register that actually means "the query failed" is a
 * particularly bad lie, because the screen reading it is the one deciding whether anybody has an
 * appeal outstanding.
 */
export async function recentFlags(limit = 100): Promise<FlagsResult> {
  try {
    await ensureFlagsSchema();
    const r = rows(await db.execute(sql`
      SELECT f.id, f.employee_id, f.level, f.breach_type, f.description, f.action_taken,
        f.flagged_by_name, f.is_escalation, f.appeal_status, f.appeal_notes, f.created_at,
        ${personRaised('f')} AS person_raised,
        CASE WHEN f.is_escalation THEN ${strikesBehind('f')} END AS strikes_behind,
        e.full_name AS employee_name, e.email AS employee_email
      FROM hr_employee_flags f
      LEFT JOIN hr_employees e ON e.id = f.employee_id
      ORDER BY f.created_at DESC LIMIT ${Math.min(500, Math.max(1, limit))}
    `));
    return {
      ok: true,
      rows: r.map((x: any) => {
        const bt = String(x.breach_type || '');
        const spec = (BREACH_TYPES as Record<string, { label: string }>)[bt];
        const appeal = String(x.appeal_status || '');
        return {
          id: String(x.id),
          employeeId: String(x.employee_id),
          employeeName: x.employee_name || null,
          employeeEmail: x.employee_email || null,
          level: Number(x.level || 1),
          breachType: bt,
          // An auto-escalation row carries a breach_type that is not in the catalogue; show it
          // readably rather than blank.
          breachLabel: spec ? spec.label : bt.replace(/_/g, ' '),
          description: String(x.description || ''),
          actionTaken: x.action_taken || null,
          flaggedByName: x.flagged_by_name || null,
          personRaised: !!x.person_raised,
          isEscalation: !!x.is_escalation,
          strikesBehind: x.strikes_behind === null || x.strikes_behind === undefined ? null : Number(x.strikes_behind),
          appealStatus: (APPEAL_STATUSES as readonly string[]).includes(appeal) ? (appeal as AppealStatus) : null,
          appealNotes: x.appeal_notes || null,
          createdAt: String(x.created_at),
        };
      }),
    };
  } catch (e: any) {
    const reason = String(e?.cause?.message || e?.message || 'unknown error');
    logFail('recentFlags', e);
    return { ok: false, reason };
  }
}
