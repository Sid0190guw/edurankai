// src/lib/horizon/governance/ledger.ts — THE HUMAN DECISION LOG, THE VERSION REGISTRY, AND THE
// AUDIT ANSWER.
//
// =================================================================================================
// WHAT THIS FILE OWNS, AND WHAT IT ONLY READS
// =================================================================================================
//
// OWNS (writes):  hgov_decision_log, hgov_engine_version.
// READS ONLY:     hzn_access_log, hzn_computation, hzn_intelligence_result,
//                 hzn_feedback_contribution, hzn_recompute_request.
//
// The hzn_* tables belong to src/lib/horizon/schema.ts and the patches that write them. This module
// SELECTs from them to assemble the audit answer and writes to none of them. That distinction is the
// whole reason this layer can exist alongside the rest of HORIZON rather than on top of it.
//
// An earlier draft of this file declared its own generation log, recommendation log, feedback
// revision history and recompute log. All four already existed under other names. They were removed:
// a second generation log means "what produced this output" has two answers, and the screen that
// reads the wrong one is honestly reporting nothing.
//
// =================================================================================================
// THE TWO REFUSALS IN THIS FILE
// =================================================================================================
//
//  1. recordHumanDecision() REFUSES anything but a real, active, named user (brief rule 14). There is
//     no service account, no scheduled writer and no system actor. An automated decision is not
//     forbidden by policy here — it is unreachable, because no code path exists that would write the
//     row without a person.
//
//  2. registerEngineVersion() REFUSES to redefine a version that already exists with different
//     parameters. Two runs claiming one version and producing different answers is exactly what a
//     version registry exists to make impossible; ship a new version instead.
import { DECISION_REGISTRY_COLUMNS, ensureDecisionRegistrySchema, ensureGovernanceSchema } from './schema';
import { impactOfPurpose } from './matrix';
import {
  ANONYMISED_SUBJECT, DECISION_REGISTRY_SWITCH, DECISION_STATE_LABELS, GENESIS_HASH, checkDecisionEvent,
  decisionCategory, decisionContentHash, isDecisionState, newDecisionKey, verifyDecisionRows,
  type DecisionEventInput, type DecisionRowContent, type DecisionTail, type RegistryVerdict, type StoredDecisionRow,
} from '@/lib/decisions/registry-rule';
import type { SubjectRef } from '@/lib/horizon/ids';
import type {
  AuditAnswer, AuditAnswerEntry, DecisionKind, EngineVersion, GovernanceActor, GovernanceResult,
  HumanDecisionRecord, ImpactLevel,
} from './types';

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reason = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const fail = (message: string): GovernanceResult<never> => ({ ok: false, error: message });
/** 42703: the registry's columns are not on this database yet. */
const missingColumn = (e: any): boolean => String(e?.cause?.code || e?.code || '') === '42703'
  || /column "?[a-z_]+"? (of relation "[^"]+" )?does not exist/i.test(reason(e));
/** 23505 on one of the registry's unique indexes: another request appended first. */
const raceLost = (e: any): boolean => /hgov_decision_(chain_seq|chain_prev|step)_uidx|duplicate key/i.test(reason(e))
  || String(e?.cause?.code || e?.code || '') === '23505';

let _db: any = null;
async function database(): Promise<any> {
  if (!_db) _db = (await import('@/lib/db')).db;
  return _db;
}
async function sqlTag(): Promise<any> {
  return (await import('drizzle-orm')).sql;
}

// ---------------------------------------------------------------------------------------------
// 1. THE VERSION REGISTRY  --  what a version string resolves against
// ---------------------------------------------------------------------------------------------

const mapVersion = (r: any): EngineVersion => ({
  version: String(r.version), engineId: String(r.engine_id), engineClass: String(r.engine_class),
  method: String(r.method), paramsDigest: r.params_digest ? String(r.params_digest) : null,
  notes: r.notes ? String(r.notes) : null,
  activatedAt: String(r.activated_at), retiredAt: r.retired_at ? String(r.retired_at) : null,
});

export async function registerEngineVersion(input: {
  version: string;
  engineId: string;
  engineClass: string;
  method: string;
  paramsDigest?: string | null;
  notes?: string | null;
  actor: GovernanceActor;
}): Promise<GovernanceResult<EngineVersion>> {
  const version = String(input?.version || '').trim();
  const engineId = String(input?.engineId || '').trim();
  const engineClass = String(input?.engineClass || '').trim();
  const method = String(input?.method || '').trim();
  if (!version || !engineId || !engineClass || !method) {
    return fail('A version needs a version string, an engine id, an engine class and a method.');
  }
  if (!input?.actor?.id) return fail('A signed-in person must be recorded as registering the version.');

  try {
    await ensureGovernanceSchema();
    const db = await database();
    const sql = await sqlTag();
    const existing = rows(await db.execute(sql`SELECT * FROM hgov_engine_version WHERE version = ${version} LIMIT 1`));
    if (existing.length > 0) {
      const e = existing[0];
      const same = String(e.engine_id) === engineId && String(e.method) === method
        && String(e.params_digest || '') === String(input.paramsDigest || '');
      if (!same) {
        return fail('Version "' + version + '" is already registered for ' + e.engine_id
          + ' with different parameters. Register a new version rather than redefining this one.');
      }
      return { ok: true, data: mapVersion(e) };
    }
    const r = rows(await db.execute(sql`
      INSERT INTO hgov_engine_version (version, engine_id, engine_class, method, params_digest, notes, registered_by)
      VALUES (${version}, ${engineId}, ${engineClass}, ${method}, ${input.paramsDigest || null},
              ${input.notes || null}, ${input.actor.id}::uuid)
      RETURNING *`));
    const { logAudit } = await import('@/lib/audit');
    await logAudit({
      userId: input.actor.id, action: 'horizon.version.registered',
      entity: 'hgov_engine_version', entityId: version,
      diff: { engineId, engineClass, method }, ipAddress: input.actor.ip || undefined,
    });
    return { ok: true, data: mapVersion(r[0]) };
  } catch (e: any) { return fail(reason(e)); }
}

export async function listEngineVersions(engineId?: string): Promise<EngineVersion[]> {
  try {
    await ensureGovernanceSchema();
    const db = await database();
    const sql = await sqlTag();
    const r = engineId
      ? rows(await db.execute(sql`SELECT * FROM hgov_engine_version WHERE engine_id = ${engineId} ORDER BY activated_at DESC`))
      : rows(await db.execute(sql`SELECT * FROM hgov_engine_version ORDER BY engine_id ASC, activated_at DESC`));
    return r.map(mapVersion);
  } catch { return []; }
}

/** Retire a version. Retired versions stay readable — computation rows written under them name them. */
export async function retireEngineVersion(version: string, actor: GovernanceActor): Promise<GovernanceResult> {
  if (!version || !actor?.id) return fail('A version and a signed-in person are required.');
  try {
    await ensureGovernanceSchema();
    const db = await database();
    const sql = await sqlTag();
    await db.execute(sql`UPDATE hgov_engine_version SET retired_at = NOW() WHERE version = ${version} AND retired_at IS NULL`);
    const { logAudit } = await import('@/lib/audit');
    await logAudit({ userId: actor.id, action: 'horizon.version.retired', entity: 'hgov_engine_version', entityId: version, ipAddress: actor.ip || undefined });
    return { ok: true };
  } catch (e: any) { return fail(reason(e)); }
}

/**
 * Which engine versions have produced computations but were never registered.
 *
 * THE HONEST VERSION OF "IS VERSIONING WORKING". hzn_computation stores engine_version as free text,
 * so a producing patch can write anything there. This is the list of strings that resolve to nothing
 * — the answer to "which version was used" that a reader cannot look up. An empty list is the goal;
 * a non-empty one is a list of engines whose output cannot be fully explained.
 */
export async function unregisteredVersions(): Promise<{ version: string; engineId: string; runs: number }[]> {
  try {
    await ensureGovernanceSchema();
    const db = await database();
    const sql = await sqlTag();
    const r = rows(await db.execute(sql`
      SELECT c.engine_version AS version, c.engine_id, COUNT(*)::int AS runs
        FROM hzn_computation c
        LEFT JOIN hgov_engine_version v ON v.version = c.engine_version
       WHERE v.version IS NULL AND c.engine_version IS NOT NULL AND c.engine_version <> ''
       GROUP BY c.engine_version, c.engine_id
       ORDER BY runs DESC LIMIT 100`));
    return r.map((x: any) => ({ version: String(x.version), engineId: String(x.engine_id), runs: Number(x.runs || 0) }));
  } catch { return []; }
}

// ---------------------------------------------------------------------------------------------
// 2. THE HUMAN DECISION LOG  --  "what human action followed"
// ---------------------------------------------------------------------------------------------

/** The shortest rationale that counts as one. "ok", "yes" and "agreed" are not reasons. */
export const MIN_RATIONALE = 15;

const DECISIONS: DecisionKind[] = ['accepted', 'rejected', 'modified', 'deferred'];

const mapDecision = (r: any): HumanDecisionRecord => ({
  id: String(r.id),
  subject: {
    kind: r.subject_kind, id: String(r.subject_id),
    idScheme: r.subject_scheme, organisationId: r.organisation_id,
  } as SubjectRef,
  recommendationRef: r.recommendation_ref ? String(r.recommendation_ref) : null,
  resultId: r.result_id ? String(r.result_id) : null,
  decidedBy: String(r.decided_by),
  decidedByName: r.decided_by_name ? String(r.decided_by_name) : null,
  decision: r.decision,
  rationale: String(r.rationale),
  agreedWithSystem: r.agreed_with_system === true,
  impact: r.impact,
  actionTaken: r.action_taken ? String(r.action_taken) : null,
  engineVersion: r.engine_version ? String(r.engine_version) : null,
  decidedAt: String(r.decided_at),
});

/**
 * Record what a named human decided.
 *
 * THE PERSON IS CHECKED AGAINST `users`, not merely shape-checked as a uuid. That is the difference
 * between a rule and a comment: a uuid-shaped string can be typed by anybody, and the whole point of
 * brief rule 14 is that a real, active person put their name to this.
 */
export async function recordHumanDecision(input: {
  subject: SubjectRef;
  recommendationRef?: string | null;
  resultId?: string | null;
  decidedBy: string;
  decision: DecisionKind;
  rationale: string;
  agreedWithSystem: boolean;
  /** Where the decision follows a purpose-bound read, pass the purpose and the impact is derived. */
  purpose?: string | null;
  impact?: ImpactLevel;
  actionTaken?: string | null;
  engineVersion?: string | null;
  actor: GovernanceActor;
}): Promise<GovernanceResult<{ id: string }>> {
  if (!input?.subject?.id) return fail('A decision needs a subject.');
  if (!input.decidedBy) return fail('A decision must name the person who made it.');
  const rationale = String(input.rationale || '').trim();
  if (rationale.length < MIN_RATIONALE) {
    return fail('Record why. A decision about somebody\'s standing needs a reason of at least '
      + MIN_RATIONALE + ' characters, written at the time rather than reconstructed afterwards.');
  }
  if (!DECISIONS.includes(input.decision)) {
    return fail('"' + String(input.decision) + '" is not a decision this system records.');
  }

  const impact: ImpactLevel = input.impact
    || (input.purpose ? impactOfPurpose(String(input.purpose)) : 'advisory');

  try {
    await ensureGovernanceSchema();
    const db = await database();
    const sql = await sqlTag();

    const who = rows(await db.execute(sql`SELECT id, name, is_active FROM users WHERE id = ${input.decidedBy}::uuid LIMIT 1`));
    if (who.length === 0) return fail('The decision-maker is not a person on this system.');
    if (who[0].is_active === false) return fail('The decision-maker\'s account is deactivated.');

    const r = rows(await db.execute(sql`
      INSERT INTO hgov_decision_log (organisation_id, subject_kind, subject_id, subject_scheme,
                                     recommendation_ref, result_id, decided_by, decided_by_name,
                                     decision, rationale, agreed_with_system, impact, action_taken,
                                     engine_version, ip_address)
      VALUES (${input.subject.organisationId}, ${input.subject.kind}, ${input.subject.id},
              ${input.subject.idScheme}, ${input.recommendationRef || null},
              ${input.resultId ? sql`${input.resultId}::uuid` : sql`NULL`},
              ${input.decidedBy}::uuid, ${who[0].name ? String(who[0].name) : null},
              ${input.decision}, ${rationale}, ${input.agreedWithSystem === true}, ${impact},
              ${input.actionTaken || null}, ${input.engineVersion || null}, ${input.actor?.ip || null})
      RETURNING id`));
    const id = String(r[0].id);

    const { logAudit } = await import('@/lib/audit');
    await logAudit({
      userId: input.actor?.id || input.decidedBy,
      action: 'horizon.decision.' + input.decision,
      entity: 'hgov_decision_log', entityId: id,
      diff: {
        subject: input.subject.kind + ':' + input.subject.id,
        recommendationRef: input.recommendationRef || null,
        impact, agreed: input.agreedWithSystem === true,
      },
      ipAddress: input.actor?.ip || undefined,
    });

    return { ok: true, data: { id } };
  } catch (e: any) { return fail(reason(e)); }
}

/**
 * The decisions the older writer above recorded about one subject: a person deciding on one machine
 * reading. Registry rows (those with a decision_key) are left out, because their `decision` is a
 * lifecycle state, not one of the four kinds this returns; decisionHistory() reads those.
 */
export async function decisionsFor(subject: SubjectRef, limit = 100): Promise<HumanDecisionRecord[]> {
  try {
    await ensureGovernanceSchema();
    const db = await database();
    const sql = await sqlTag();
    const n = Math.min(500, Math.max(1, limit));
    try {
      return rows(await db.execute(sql`
        SELECT * FROM hgov_decision_log
         WHERE organisation_id = ${subject.organisationId} AND subject_kind = ${subject.kind}
           AND subject_id = ${subject.id} AND decision_key IS NULL
         ORDER BY decided_at DESC LIMIT ${n}`)).map(mapDecision);
    } catch (e: any) {
      // A database the registry has not reached has no decision_key, and every row is the older kind.
      if (!missingColumn(e)) throw e;
      return rows(await db.execute(sql`
        SELECT * FROM hgov_decision_log
         WHERE organisation_id = ${subject.organisationId} AND subject_kind = ${subject.kind}
           AND subject_id = ${subject.id}
         ORDER BY decided_at DESC LIMIT ${n}`)).map(mapDecision);
    }
  } catch { return []; }
}

/**
 * Is the human-in-the-loop requirement actually being met?
 *
 * hzn_intelligence_result carries `human_review_status`, and rows sitting in `pending` past a
 * deadline are the measure of whether the guarantee is real. A system where results wait months for
 * a review that never comes is one where the machine's output IS the decision in practice, whatever
 * the policy says. The governance console shows this number on its front page for that reason.
 *
 * READS hzn_intelligence_result and writes nothing. The status column belongs to the patch that owns
 * that table; this only counts.
 */
export async function awaitingHumanReview(days = 14): Promise<{ count: number; oldest: string | null; readable: boolean }> {
  try {
    const db = await database();
    const sql = await sqlTag();
    const cutoff = new Date(Date.now() - Math.max(0, days) * 86400000).toISOString();
    const r = rows(await db.execute(sql`
      SELECT COUNT(*)::int AS n, MIN(computed_at) AS oldest
        FROM hzn_intelligence_result
       WHERE human_review_status IN ('pending', 'in_review') AND computed_at < ${cutoff}::timestamptz`));
    return {
      count: Number(r[0]?.n || 0),
      oldest: r[0]?.oldest ? String(r[0].oldest) : null,
      readable: true,
    };
  } catch {
    // Reported as unknown rather than as zero. "Nothing is waiting" and "I could not check" are
    // different answers and only one of them is reassuring.
    return { count: 0, oldest: null, readable: false };
  }
}

/**
 * How often the humans depart from the machine.
 *
 * Counted over the decisions a recommendation preceded. Since the registry (slice B1) most rows of
 * the table follow none, and carry no answer to "agreed with the system"; counting them would make
 * the departure rate look smaller than it is.
 *
 * The only honest measure of whether the intelligence layer is worth anything, and the number that
 * makes brief rule 25 visible: if nobody ever disagrees, either the machine is perfect or nobody is
 * really reviewing, and the second is far more likely.
 */
export async function agreementRate(days = 90): Promise<{ decisions: number; departed: number; readable: boolean }> {
  try {
    await ensureGovernanceSchema();
    const db = await database();
    const sql = await sqlTag();
    const cutoff = new Date(Date.now() - Math.max(1, days) * 86400000).toISOString();
    const r = rows(await db.execute(sql`
      SELECT COUNT(*)::int AS decisions,
             COUNT(*) FILTER (WHERE agreed_with_system = FALSE)::int AS departed
        FROM hgov_decision_log
       WHERE decided_at >= ${cutoff}::timestamptz AND agreed_with_system IS NOT NULL`));
    return { decisions: Number(r[0]?.decisions || 0), departed: Number(r[0]?.departed || 0), readable: true };
  } catch { return { decisions: 0, departed: 0, readable: false }; }
}

// ---------------------------------------------------------------------------------------------
// 3. THE AUDIT ANSWER
// ---------------------------------------------------------------------------------------------

/** How many rows each log contributes before the answer says it has stopped short. */
const PER_LOG_CEILING = 500;

/**
 * Assemble the required answer for one subject over one window, by reading every log that records
 * something about them.
 *
 * SIX QUERIES RATHER THAN ONE UNION, because the six logs have genuinely different shapes and a
 * union that flattened them would need every column nullable — at which point a missing link looks
 * identical to an empty string. They are merged in code, where "no human action has followed" can be
 * stated in words instead of rendered as a blank cell.
 *
 * EVERY QUERY IS TOLERANT OF ITS TABLE BEING ABSENT. Five of the six tables belong to other patches
 * and may not have been created on this database; a missing one is reported in `omitted` rather than
 * taking the whole answer down. A partial answer that says which part is missing is useful. A 500 is
 * not.
 *
 * IT DOES NOT CHECK A PERMISSION. This is the reporting engine; its callers gate on
 * horizon.audit.view and log their own access through authorizeGovernedRead() first. A reporting
 * function that also enforced would be one a future caller could bypass by calling the inner query.
 */
export async function auditAnswer(
  subject: SubjectRef,
  from: Date,
  to: Date = new Date(),
): Promise<AuditAnswer> {
  const answer: AuditAnswer = {
    subject,
    window: { from: from.toISOString(), to: to.toISOString() },
    entries: [],
    omitted: [],
  };
  if (!subject?.id) {
    answer.omitted.push({ what: 'everything', why: 'no subject was named' });
    return answer;
  }

  const f = from.toISOString();
  const t = to.toISOString();
  const org = subject.organisationId;
  const k = subject.kind;
  const i = subject.id;

  let db: any;
  let sql: any;
  try {
    await ensureGovernanceSchema();
    db = await database();
    sql = await sqlTag();
  } catch (e: any) {
    answer.omitted.push({ what: 'the whole trail', why: 'the database could not be reached: ' + reason(e) });
    return answer;
  }

  // One helper so a missing table becomes a line in `omitted` rather than an exception that loses
  // the five logs that WERE readable.
  const read = async (what: string, run: () => Promise<any>): Promise<any[]> => {
    try {
      const r = rows(await run());
      if (r.length >= PER_LOG_CEILING) {
        answer.omitted.push({ what: 'older ' + what + ' entries', why: 'the window returned the ' + PER_LOG_CEILING + '-row ceiling; narrow the dates to see the rest' });
      }
      return r;
    } catch (e: any) {
      answer.omitted.push({ what, why: 'could not be read: ' + reason(e) });
      return [];
    }
  };

  const [access, computations, results, decisions, feedback, recomputes] = await Promise.all([
    read('access', () => db.execute(sql`
      SELECT id, actor_kind, actor_id, actor_name, audience, visibility_served, purpose,
             succeeded, refusal_reason, created_at
        FROM hzn_access_log
       WHERE organisation_id = ${org} AND subject_kind = ${k} AND subject_id = ${i}
         AND created_at BETWEEN ${f}::timestamptz AND ${t}::timestamptz
       ORDER BY created_at DESC LIMIT ${PER_LOG_CEILING}`)),
    read('computation', () => db.execute(sql`
      SELECT id, engine_id, engine_class, engine_version, status, outcome, trigger_reason,
             inputs_digest, started_at
        FROM hzn_computation
       WHERE organisation_id = ${org} AND subject_kind = ${k} AND subject_id = ${i}
         AND started_at BETWEEN ${f}::timestamptz AND ${t}::timestamptz
       ORDER BY started_at DESC LIMIT ${PER_LOG_CEILING}`)),
    read('intelligence result', () => db.execute(sql`
      SELECT id, dimension_family, dimension_key, dimension_label, confidence_band, status,
             summary, engine_id, computed_at, human_review_status
        FROM hzn_intelligence_result
       WHERE organisation_id = ${org} AND subject_kind = ${k} AND subject_id = ${i}
         AND computed_at BETWEEN ${f}::timestamptz AND ${t}::timestamptz
       ORDER BY computed_at DESC LIMIT ${PER_LOG_CEILING}`)),
    read('human decision', () => db.execute(sql`
      SELECT * FROM hgov_decision_log
       WHERE organisation_id = ${org} AND subject_kind = ${k} AND subject_id = ${i}
         AND decided_at BETWEEN ${f}::timestamptz AND ${t}::timestamptz
       ORDER BY decided_at DESC LIMIT ${PER_LOG_CEILING}`)),
    read('feedback', () => db.execute(sql`
      SELECT id, created_at FROM hzn_feedback_contribution
       WHERE organisation_id = ${org} AND subject_kind = ${k} AND subject_id = ${i}
         AND created_at BETWEEN ${f}::timestamptz AND ${t}::timestamptz
       ORDER BY created_at DESC LIMIT ${PER_LOG_CEILING}`)),
    read('recomputation', () => db.execute(sql`
      SELECT id, reason, requested_at FROM hzn_recompute_request
       WHERE organisation_id = ${org} AND subject_kind = ${k} AND subject_id = ${i}
         AND requested_at BETWEEN ${f}::timestamptz AND ${t}::timestamptz
       ORDER BY requested_at DESC LIMIT ${PER_LOG_CEILING}`)),
  ]);

  // WHAT HUMAN ACTION FOLLOWED, per result. One pass over the decisions already read rather than a
  // correlated subquery per row. It is what turns "a result exists" into "and here is what somebody
  // did about it" — or, just as importantly, "and nobody has".
  const byResult = new Map<string, any>();
  const byRef = new Map<string, any>();
  for (const d of decisions) {
    if (d.result_id) byResult.set(String(d.result_id), d);
    if (d.recommendation_ref) byRef.set(String(d.recommendation_ref), d);
  }
  const decidedLabel = (d: any): string =>
    String(d.decided_by_name || 'a named person') + ' ' + String(d.decision) + ' it on '
    + String(d.decided_at) + ' — ' + String(d.rationale);

  for (const r of access) {
    const refused = r.succeeded === false;
    answer.entries.push({
      at: String(r.created_at),
      actorId: r.actor_id ? String(r.actor_id) : null,
      actorLabel: String(r.actor_name || r.actor_id || 'unknown'),
      what: 'read the record as ' + String(r.audience) + ' (' + String(r.visibility_served) + ')',
      why: String(r.purpose || 'no purpose recorded'),
      permission: String(r.audience),
      changed: '',
      engineVersion: null,
      humanAction: refused ? 'Refused: ' + String(r.refusal_reason || 'no reason recorded') : null,
      source: 'access',
      sourceId: String(r.id),
    });
  }

  for (const r of computations) {
    answer.entries.push({
      at: String(r.started_at),
      actorId: null,
      actorLabel: String(r.engine_id) + ' (system)',
      what: 'ran ' + String(r.engine_class) + ' engine ' + String(r.engine_id),
      why: String(r.trigger_reason || 'no trigger recorded'),
      permission: null,
      changed: String(r.status) + (r.outcome ? ' — ' + String(r.outcome) : '')
        + (r.inputs_digest ? ' (inputs digest ' + String(r.inputs_digest).slice(0, 12) + ')' : ''),
      engineVersion: String(r.engine_version),
      humanAction: null,
      source: 'computation',
      sourceId: String(r.id),
    });
  }

  for (const r of results) {
    const d = byResult.get(String(r.id));
    const review = String(r.human_review_status || '');
    answer.entries.push({
      at: String(r.computed_at),
      actorId: null,
      actorLabel: String(r.engine_id) + ' (system)',
      what: 'result: ' + String(r.dimension_label || r.dimension_key),
      why: String(r.dimension_family) + ', confidence ' + String(r.confidence_band),
      permission: null,
      changed: String(r.summary || ''),
      engineVersion: null,
      humanAction: d
        ? decidedLabel(d)
        : (review === 'pending' || review === 'in_review'
          ? 'No human action has followed. This is still awaiting review and has not been acted on.'
          : (review ? 'Marked ' + review + ', with no decision recorded against it.' : null)),
      source: 'result',
      sourceId: String(r.id),
    });
  }

  for (const r of decisions) {
    // A registry row (slice B1) is one step in the life of a decision, with its own title, category
    // and authority. An older row is a person deciding on one machine reading.
    const registry = !!r.decision_key;
    const label = (st: unknown): string => (isDecisionState(st) ? DECISION_STATE_LABELS[st].toLowerCase() : String(st || ''));
    answer.entries.push({
      at: String(r.decided_at),
      actorId: String(r.decided_by),
      actorLabel: String(r.decided_by_name || 'a named person')
        + (registry && r.acted_via === 'automation' ? ' (accountable for the automation that acted)' : ''),
      what: registry
        ? String(r.title || 'decision') + ' (' + String(decisionCategory(r.category)?.label || r.category || 'decision') + ')'
        : 'human decision' + (r.recommendation_ref ? ' on ' + String(r.recommendation_ref) : ''),
      why: String(r.rationale || '') || 'no reason recorded',
      permission: registry
        ? 'acted ' + String(r.acted_via || 'without a stated authority') + (r.authority_ref ? ' (' + String(r.authority_ref) + ')' : '')
        : 'horizon.recommendation.decide',
      changed: registry
        ? (r.from_state ? 'moved from ' + label(r.from_state) + ' to ' + label(r.state) : 'recorded as ' + label(r.state))
        : String(r.decision) + (r.action_taken ? ' — ' + String(r.action_taken) : ''),
      engineVersion: r.engine_version ? String(r.engine_version) : null,
      humanAction: r.agreed_with_system === true
        ? 'Agreed with the system.'
        : r.agreed_with_system === false
          ? 'Departed from the system.'
          : 'No recommendation preceded it.',
      source: 'decision',
      sourceId: String(r.id),
    });
  }

  for (const r of feedback) {
    answer.entries.push({
      at: String(r.created_at),
      actorId: null,
      actorLabel: 'a contributor',
      what: 'feedback contribution recorded',
      why: 'the attribution is held by the feedback patch and is not shown here',
      permission: 'horizon.feedback.view.attributed',
      changed: 'recorded',
      engineVersion: null,
      humanAction: null,
      source: 'feedback',
      sourceId: String(r.id),
    });
  }

  for (const r of recomputes) {
    answer.entries.push({
      at: String(r.requested_at),
      actorId: null,
      actorLabel: 'system',
      what: 'profile recomputation requested',
      why: String(r.reason || 'no reason recorded'),
      permission: null,
      changed: '',
      engineVersion: null,
      humanAction: null,
      source: 'recompute',
      sourceId: String(r.id),
    });
  }

  answer.entries.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return answer;
}

// ---------------------------------------------------------------------------------------------
// 4. THE DECISION REGISTRY  --  Directive XXII, sections 21 to 29 (slice B1)
// ---------------------------------------------------------------------------------------------
//
// THE RULES ARE IN src/lib/decisions/registry-rule.ts AND ARE PURE. This part only reads the
// decision's latest row, asks those rules, and appends. It never updates a row: the trigger in
// ./schema.ts would refuse it, and no statement here asks.
//
// NOTHING WRITES UNTIL THE SWITCH IS ON. recordDecisionEvent() asks featureSwitchState() for
// DECISION_REGISTRY_SWITCH before anything else, and refuses when the answer is not a plain yes, an
// unreadable switch included. The switch joins /admin/feature-flags with the first slice that calls
// the writer (B2 or B3), so it is never shown before it does something.

/** How many times an append that lost a race is tried again, as the mail audit does. */
const MAX_DECISION_ATTEMPTS = 5;

export interface DecisionEventResult {
  id: string;
  decisionKey: string;
  step: number;
  chainSeq: number;
  chainHash: string;
  correlationId: string;
  /** False when the decision was recorded and its audit_log row was not; the error is beside it. */
  auditRecorded: boolean;
  auditError?: string;
}

/** One stored row, as a screen reads it. */
export interface DecisionEventRecord {
  id: string;
  decisionKey: string;
  step: number;
  fromState: string | null;
  state: string;
  category: string;
  title: string;
  description: string | null;
  subject: { kind: string; id: string; idScheme: string; organisationId: string };
  decidedBy: string;
  decidedByName: string | null;
  actedVia: string | null;
  authorityRef: string | null;
  rationale: string;
  recommendationRef: string | null;
  agreedWithSystem: boolean | null;
  overrideOf: string | null;
  correlationId: string | null;
  recordRef: string | null;
  workflowInstanceId: string | null;
  evidence: unknown;
  details: unknown;
  effectiveAt: string | null;
  reviewDueAt: string | null;
  decidedAt: string;
  chainSeq: number | null;
}

const str = (v: any): string | null => (v === null || v === undefined ? null : String(v));

/**
 * The columns every registry read selects. Timestamps are read as ISO text in UTC, so the content
 * hash is recomputed from exactly the string it was computed over, whatever the driver does with
 * dates. The writer stores milliseconds, which is all this format keeps.
 */
function registrySelect(sql: any): any {
  return sql`id, organisation_id, decision_key, step, from_state, state, decision, category, title, description,
    subject_kind, subject_id, subject_scheme, decided_by, decided_by_name, acted_via, authority_ref, rationale,
    recommendation_ref, result_id, agreed_with_system, override_of, engine_version, policy_version, impact,
    action_taken, correlation_id, record_ref, workflow_instance_id, previous_state_ref, proposed_state_ref,
    final_state_ref, evidence_refs, details, ip_address, content_hash, prev_hash, chain_hash, chain_seq,
    to_char(decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS decided_at_iso,
    to_char(effective_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS effective_at_iso,
    to_char(review_due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS review_due_at_iso`;
}

/** A stored row as the content hash sees it. */
export function storedDecisionRow(r: any): StoredDecisionRow {
  const content: DecisionRowContent = {
    id: String(r.id), organisationId: String(r.organisation_id), decisionKey: String(r.decision_key),
    step: Number(r.step), fromState: str(r.from_state), state: String(r.state), decision: String(r.decision),
    category: String(r.category), title: String(r.title), description: str(r.description),
    subjectKind: String(r.subject_kind), subjectId: String(r.subject_id), subjectScheme: String(r.subject_scheme),
    decidedBy: String(r.decided_by), decidedByName: str(r.decided_by_name), actedVia: String(r.acted_via),
    authorityRef: str(r.authority_ref), rationale: String(r.rationale ?? ''), recommendationRef: str(r.recommendation_ref),
    resultId: str(r.result_id),
    agreedWithSystem: r.agreed_with_system === true ? true : r.agreed_with_system === false ? false : null,
    overrideOf: str(r.override_of), engineVersion: str(r.engine_version), policyVersion: str(r.policy_version),
    impact: String(r.impact), actionTaken: str(r.action_taken), correlationId: String(r.correlation_id),
    recordRef: str(r.record_ref), workflowInstanceId: str(r.workflow_instance_id),
    previousStateRef: str(r.previous_state_ref), proposedStateRef: str(r.proposed_state_ref),
    finalStateRef: str(r.final_state_ref),
    evidenceRefs: typeof r.evidence_refs === 'string' ? JSON.parse(r.evidence_refs) : (r.evidence_refs ?? []),
    details: typeof r.details === 'string' ? JSON.parse(r.details) : (r.details ?? {}),
    effectiveAt: str(r.effective_at_iso), reviewDueAt: str(r.review_due_at_iso), decidedAt: String(r.decided_at_iso),
    ipAddress: str(r.ip_address),
  };
  return {
    ...content,
    chainSeq: Number(r.chain_seq), contentHash: String(r.content_hash || ''),
    prevHash: String(r.prev_hash || ''), chainHash: String(r.chain_hash || ''),
  };
}

function eventRecord(r: any): DecisionEventRecord {
  return {
    id: String(r.id), decisionKey: String(r.decision_key), step: Number(r.step), fromState: str(r.from_state),
    state: String(r.state), category: String(r.category), title: String(r.title), description: str(r.description),
    subject: { kind: String(r.subject_kind), id: String(r.subject_id), idScheme: String(r.subject_scheme), organisationId: String(r.organisation_id) },
    decidedBy: String(r.decided_by), decidedByName: str(r.decided_by_name), actedVia: str(r.acted_via),
    authorityRef: str(r.authority_ref), rationale: String(r.rationale ?? ''), recommendationRef: str(r.recommendation_ref),
    agreedWithSystem: r.agreed_with_system === true ? true : r.agreed_with_system === false ? false : null,
    overrideOf: str(r.override_of), correlationId: str(r.correlation_id), recordRef: str(r.record_ref),
    workflowInstanceId: str(r.workflow_instance_id), evidence: r.evidence_refs ?? [], details: r.details ?? {},
    effectiveAt: str(r.effective_at_iso), reviewDueAt: str(r.review_due_at_iso), decidedAt: String(r.decided_at_iso),
    chainSeq: r.chain_seq === null || r.chain_seq === undefined ? null : Number(r.chain_seq),
  };
}

const NOT_INSTALLED = 'The decision registry is not set up on this database yet. "Create module tables" on /admin/setup '
  + 'adds it (or db/decision-registry.sql, pasted into the SQL editor). Nothing was recorded.';

/**
 * Append one event to one decision.
 *
 * Opens a decision when `decisionKey` is absent or names none yet, and moves it on otherwise. Every
 * refusal changes nothing and says why. A race is not a refusal: when another request appended to
 * the same decision, or to the chain, between this one's read and its insert, the unique indexes
 * refuse the insert and this tries again from the read, so the transition is checked against the
 * row that won.
 *
 * WHAT IT DOES NOT DO: decide whether the person may take this decision. It records who acted and
 * the authority they acted under. The screen or engine that performs the act checks the permission,
 * as it does today.
 */
export async function recordDecisionEvent(
  input: DecisionEventInput & { actor: GovernanceActor },
): Promise<GovernanceResult<DecisionEventResult>> {
  // 1. The switch. A switch that cannot be read is not a yes.
  let on: boolean | null = null;
  try {
    const { featureSwitchState } = await import('@/lib/feature-flags');
    on = await featureSwitchState(DECISION_REGISTRY_SWITCH);
  } catch { on = null; }
  if (on === null) return fail('The decision registry switch could not be read, so nothing was recorded.');
  if (on !== true) return fail('The decision registry is switched off, so nothing was recorded.');

  // 2. Nothing sensitive in the parts a caller shapes freely. The same refusal the AI boundary makes.
  try {
    const { refuseProtectedAttributes } = await import('@/lib/ai-boundary');
    const refused = refuseProtectedAttributes({ details: input?.details ?? {}, evidence: input?.evidence ?? [] }, 'This decision');
    if (refused) return fail(refused);
  } catch (e: any) {
    return fail('The decision could not be checked for sensitive fields, so nothing was recorded: ' + reason(e));
  }

  // 3. Everything that needs no database, so a malformed call costs no round trip. A decision being
  //    moved on is checked again below against its latest row.
  const shape = checkDecisionEvent(input, null);
  const continuing = !!input?.decisionKey;
  if (!shape.ok && !continuing) return fail(shape.refusals.join(' '));

  try {
    await ensureDecisionRegistrySchema();
    const db = await database();
    const sql = await sqlTag();

    // 4. A real, active person, as recordHumanDecision() requires.
    const decidedBy = String(input.decidedBy || '').trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(decidedBy)) {
      return fail('A decision must name the person who took it, or who is accountable for the automation that did.');
    }
    const who = rows(await db.execute(sql`SELECT id, name, is_active FROM users WHERE id = ${decidedBy}::uuid LIMIT 1`));
    if (who.length === 0) return fail('The person named as deciding is not a person on this system. Nothing was recorded.');
    if (who[0].is_active === false) return fail('The account named as deciding is deactivated, so it cannot decide anything. Nothing was recorded.');
    const decidedByName = who[0].name ? String(who[0].name) : null;

    const decisionKey = continuing ? String(input.decisionKey).trim() : newDecisionKey();
    let lastError = '';
    for (let attempt = 0; attempt < MAX_DECISION_ATTEMPTS; attempt++) {
      // 5. Where the decision stands now.
      let tail: DecisionTail | null = null;
      try {
        const t = rows(await db.execute(sql`
          SELECT step, state, category, subject_kind, subject_id, organisation_id
            FROM hgov_decision_log WHERE decision_key = ${decisionKey}
           ORDER BY step DESC LIMIT 1`))[0];
        if (t) {
          tail = {
            step: Number(t.step), state: String(t.state), category: String(t.category),
            subjectKind: String(t.subject_kind), subjectId: String(t.subject_id), organisationId: String(t.organisation_id),
          };
        }
      } catch (e: any) {
        return fail(missingColumn(e) ? NOT_INSTALLED : 'The decision could not be read, so nothing was recorded: ' + reason(e));
      }

      // 6. The rules, against that.
      const check = checkDecisionEvent({ ...input, decisionKey }, tail);
      if (!check.ok) return fail(check.refusals.join(' '));
      const ev = check.event;

      // 7. The row, hashed over exactly what is inserted.
      const { randomUUID } = await import('node:crypto');
      const content: DecisionRowContent = {
        id: randomUUID(), organisationId: ev.organisationId, decisionKey, step: tail ? tail.step + 1 : 1,
        fromState: tail ? tail.state : null, state: ev.state, decision: ev.state, category: ev.category,
        title: ev.title, description: ev.description, subjectKind: ev.subjectKind, subjectId: ev.subjectId,
        subjectScheme: ev.subjectScheme, decidedBy, decidedByName, actedVia: ev.actedVia,
        authorityRef: ev.authorityRef, rationale: ev.rationale, recommendationRef: ev.recommendationRef,
        resultId: ev.resultId, agreedWithSystem: ev.agreedWithSystem, overrideOf: ev.overrideOf,
        engineVersion: ev.engineVersion, policyVersion: ev.policyVersion, impact: ev.impact, actionTaken: null,
        correlationId: ev.correlationId || randomUUID(), recordRef: ev.recordRef,
        workflowInstanceId: ev.workflowInstanceId, previousStateRef: ev.previousStateRef,
        proposedStateRef: ev.proposedStateRef, finalStateRef: ev.finalStateRef, evidenceRefs: ev.evidence,
        details: ev.details, effectiveAt: ev.effectiveAt, reviewDueAt: ev.reviewDueAt,
        decidedAt: new Date().toISOString(), ipAddress: input.actor?.ip ? String(input.actor.ip).slice(0, 80) : null,
      };
      const ch = decisionContentHash(content);

      // 8. One statement: the chain's tail is read inside the insert, so two writers cannot both
      //    link to it; the unique indexes refuse the second, and it tries again.
      try {
        const r = rows(await db.execute(sql`
          WITH tail AS (
            SELECT chain_seq, chain_hash FROM hgov_decision_log
             WHERE chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1
          )
          INSERT INTO hgov_decision_log (
            id, organisation_id, decision_key, step, from_state, state, decision, category, title, description,
            subject_kind, subject_id, subject_scheme, decided_by, decided_by_name, acted_via, authority_ref,
            rationale, recommendation_ref, result_id, agreed_with_system, override_of, engine_version,
            policy_version, impact, action_taken, correlation_id, record_ref, workflow_instance_id,
            previous_state_ref, proposed_state_ref, final_state_ref, evidence_refs, details, effective_at,
            review_due_at, decided_at, ip_address, content_hash, prev_hash, chain_hash, chain_seq)
          SELECT
            ${content.id}::uuid, ${content.organisationId}, ${content.decisionKey}, ${content.step}::int,
            ${content.fromState}::text, ${content.state}, ${content.decision}, ${content.category}, ${content.title},
            ${content.description}::text, ${content.subjectKind}, ${content.subjectId}, ${content.subjectScheme},
            ${content.decidedBy}::uuid, ${content.decidedByName}::text, ${content.actedVia}, ${content.authorityRef}::text,
            ${content.rationale}, ${content.recommendationRef}::text,
            ${content.resultId ? sql`${content.resultId}::uuid` : sql`NULL`},
            ${content.agreedWithSystem === null ? sql`NULL` : sql`${content.agreedWithSystem}::boolean`},
            ${content.overrideOf}::text, ${content.engineVersion}::text, ${content.policyVersion}::text,
            ${content.impact}, NULL, ${content.correlationId}, ${content.recordRef}::text,
            ${content.workflowInstanceId}::text, ${content.previousStateRef}::text, ${content.proposedStateRef}::text,
            ${content.finalStateRef}::text, ${JSON.stringify(content.evidenceRefs)}::jsonb,
            ${JSON.stringify(content.details)}::jsonb,
            ${content.effectiveAt ? sql`${content.effectiveAt}::timestamptz` : sql`NULL`},
            ${content.reviewDueAt ? sql`${content.reviewDueAt}::timestamptz` : sql`NULL`},
            ${content.decidedAt}::timestamptz, ${content.ipAddress}::text, ${ch}::text,
            COALESCE((SELECT chain_hash FROM tail), ${GENESIS_HASH}::text),
            encode(sha256(convert_to(COALESCE((SELECT chain_hash FROM tail), ${GENESIS_HASH}::text) || ${ch}::text, 'UTF8')), 'hex'),
            COALESCE((SELECT chain_seq FROM tail), 0) + 1
          RETURNING id, chain_seq, chain_hash`))[0];
        if (!r?.id) { lastError = 'The insert returned no row.'; continue; }

        // 9. The action log row carries the same correlation id (XXII-25), and names whoever's request
        //    wrote the row, as recordHumanDecision() does; the decider is in its diff. A failure is
        //    reported beside the result, never swallowed, and never read as the decision failing: the
        //    decision is recorded by now and stays.
        let audit: { ok?: boolean; error?: string } | null = null;
        try {
          const { logAudit } = await import('@/lib/audit');
          audit = await logAudit({
            userId: input.actor?.id || decidedBy, action: 'decision.' + content.state, entity: 'hgov_decision_log',
            entityId: content.id,
            diff: {
              decisionKey, step: content.step, category: content.category, fromState: content.fromState,
              state: content.state, correlationId: content.correlationId, recordRef: content.recordRef,
              actedVia: content.actedVia, decidedBy,
            },
            ipAddress: content.ipAddress || undefined,
          });
        } catch (e: any) {
          audit = { ok: false, error: reason(e) };
        }
        return {
          ok: true,
          data: {
            id: String(r.id), decisionKey, step: content.step, chainSeq: Number(r.chain_seq),
            chainHash: String(r.chain_hash), correlationId: content.correlationId,
            auditRecorded: audit?.ok === true,
            ...(audit?.ok === true ? {} : { auditError: String(audit?.error || 'the audit row was not written') }),
          },
        };
      } catch (e: any) {
        lastError = reason(e);
        if (missingColumn(e)) return fail(NOT_INSTALLED);
        if (raceLost(e)) continue;
        return fail('The decision was not recorded: ' + lastError);
      }
    }
    return fail('The decision registry was busy and the decision could not be placed after '
      + MAX_DECISION_ATTEMPTS + ' tries. Nothing was recorded. ' + lastError);
  } catch (e: any) {
    return fail(missingColumn(e) ? NOT_INSTALLED : 'The decision was not recorded: ' + reason(e));
  }
}

/** Every row of one decision, in order. `readable: false` is "could not be read", never "no history". */
export async function decisionHistory(decisionKey: string): Promise<{ readable: true; events: DecisionEventRecord[] } | { readable: false; reason: string }> {
  const key = String(decisionKey || '').trim();
  if (!key) return { readable: false, reason: 'No decision was named.' };
  try {
    await ensureDecisionRegistrySchema();
    const db = await database();
    const sql = await sqlTag();
    const cols = registrySelect(sql);
    const r = rows(await db.execute(sql`SELECT ${cols} FROM hgov_decision_log WHERE decision_key = ${key} ORDER BY step ASC LIMIT 500`));
    return { readable: true, events: r.map(eventRecord) };
  } catch (e: any) {
    return { readable: false, reason: missingColumn(e) ? 'The decision registry is not set up on this database yet.' : reason(e) };
  }
}

/** The states that settle a decision, in the order a reader looks for them. */
const SETTLING_STATES = ['approved', 'conditionally_approved', 'rejected', 'deferred'];

/** One settled decision as registryDecisionsAbout() reads it: the row that settled it, and where it stands now. */
export interface SettledDecision extends DecisionEventRecord {
  /** The state of the decision's latest row: 'implemented', 'reversed', or the settling state itself. */
  currentState: string;
}

/**
 * Settled decisions in these categories, newest first: for each decision the latest row in one of
 * `states` (by default the four that settle one), with the state the decision stands in now. For the
 * AI boundary's readers (src/lib/ai-boundary.ts, slice B2).
 *
 * `subjectIds` matches the row's own subject_id, the one subject a registry row names; null reads
 * every subject (the boundary's list of overrides), and an empty list reads nothing. `agreedWithSystem`
 * false keeps only the decisions whose settling row departed from a recommendation.
 *
 * `readable: false` is "could not be read", never "none". A database the registry has not reached
 * holds no registry decision, and says so with `installed: false`.
 */
export async function registryDecisionsAbout(q: {
  subjectIds: string[] | null;
  categories: string[];
  states?: string[];
  agreedWithSystem?: boolean | null;
  organisationId?: string;
  limit?: number;
}): Promise<{ readable: true; installed: boolean; decisions: SettledDecision[] } | { readable: false; reason: string }> {
  const clean = (xs: unknown[]): string[] =>
    Array.from(new Set(xs.map((x) => String(x ?? '').trim()).filter(Boolean))).slice(0, 50);
  const ids = q?.subjectIds === null ? null : clean(Array.isArray(q?.subjectIds) ? q.subjectIds : []);
  const categories = clean(Array.isArray(q?.categories) ? q.categories : []);
  const states = clean(Array.isArray(q?.states) && q.states.length ? q.states : SETTLING_STATES);
  if ((ids !== null && ids.length === 0) || categories.length === 0) return { readable: true, installed: true, decisions: [] };
  const n = Math.min(500, Math.max(1, Math.round(Number(q?.limit) || 50)));
  const org = String(q?.organisationId || 'org_edurankai');
  try {
    await ensureDecisionRegistrySchema();
    const db = await database();
    const sql = await sqlTag();
    const cols = registrySelect(sql);
    const list = (xs: string[]) => sql.join(xs.map((x) => sql`${x}`), sql`, `);
    const about = ids === null ? sql`TRUE` : sql`subject_id IN (${list(ids)})`;
    // On the row that settled the decision last, not on any earlier one: a decision deferred against
    // a recommendation and later approved with it is listed by how it was settled in the end.
    const agreed = q?.agreedWithSystem === false ? sql`d.agreed_with_system = FALSE`
      : q?.agreedWithSystem === true ? sql`d.agreed_with_system = TRUE` : sql`TRUE`;
    const r = rows(await db.execute(sql`
      SELECT d.*,
             (SELECT l.state FROM hgov_decision_log l
               WHERE l.decision_key = d.decision_key ORDER BY l.step DESC LIMIT 1) AS current_state
        FROM (SELECT DISTINCT ON (decision_key) ${cols}, decided_at AS settled_at
                FROM hgov_decision_log
               WHERE decision_key IS NOT NULL AND organisation_id = ${org}
                 AND category IN (${list(categories)}) AND state IN (${list(states)})
                 AND ${about}
               ORDER BY decision_key, step DESC) d
       WHERE ${agreed}
       ORDER BY d.settled_at DESC
       LIMIT ${n}`));
    return {
      readable: true, installed: true,
      decisions: r.map((x: any) => ({ ...eventRecord(x), currentState: String(x.current_state ?? x.state) })),
    };
  } catch (e: any) {
    // The registry's columns missing, or the log itself: a database the registry has not reached.
    const noTable = String(e?.cause?.code || e?.code || '') === '42P01' || /relation "?hgov_decision_log"? does not exist/i.test(reason(e));
    if (missingColumn(e) || noTable) return { readable: true, installed: false, decisions: [] };
    return { readable: false, reason: reason(e) };
  }
}

/** How many chained rows one verification reads before it says it stopped short. */
export const VERIFY_CEILING = 20000;
/** Rows read per round trip, so a long chain is checked without holding all of it in memory. */
export const VERIFY_PAGE = 1000;

export type RegistryCheck =
  | {
    readable: true;
    verdict: RegistryVerdict;
    /** True when the chain holds more than VERIFY_CEILING rows and only the first were checked. */
    stoppedShort: boolean;
    /** Registry rows with no chain position: none should exist, and any that do are not covered. */
    unchained: number;
    /** Rows the older writer made (no decision_key). Outside the chain by design. */
    olderRows: number;
  }
  | { readable: false; reason: string };

/**
 * Check the whole chain from its first row (XXII-29, "independent audit verification").
 *
 * From the first row ever written, against GENESIS_HASH, which is the only strong form, read
 * VERIFY_PAGE rows at a time. A chain longer than VERIFY_CEILING is checked up to it and the answer
 * says so; the rows after it are not called intact.
 */
export async function verifyDecisionRegistry(): Promise<RegistryCheck> {
  try {
    await ensureDecisionRegistrySchema();
    const db = await database();
    const sql = await sqlTag();
    const cols = registrySelect(sql);
    const counts = rows(await db.execute(sql`
      SELECT COUNT(*) FILTER (WHERE decision_key IS NOT NULL AND chain_seq IS NULL)::int AS unchained,
             COUNT(*) FILTER (WHERE decision_key IS NULL)::int AS older
        FROM hgov_decision_log`))[0] || {};
    const unchained = Number(counts.unchained || 0);
    const olderRows = Number(counts.older || 0);

    // Page by page, each page linked to the last hash of the one before, so the check is the same
    // as one over every row: a row removed at a page boundary breaks that link.
    const total: RegistryVerdict = {
      ok: true, checked: 0, brokenAtSeq: null, reason: null, gaps: [], headHash: null,
      contentChecked: 0, anonymised: 0, contentMismatchAtSeq: null,
    };
    let after = 0;
    let prevHash = GENESIS_HASH;
    let prevSeq: number | null = null;
    let stoppedShort = false;
    for (;;) {
      if (total.checked >= VERIFY_CEILING) {
        const more = rows(await db.execute(sql`
          SELECT 1 AS more FROM hgov_decision_log WHERE chain_seq > ${after}::bigint LIMIT 1`));
        stoppedShort = more.length > 0;
        break;
      }
      const take = Math.min(VERIFY_PAGE, VERIFY_CEILING - total.checked);
      const page = rows(await db.execute(sql`
        SELECT ${cols} FROM hgov_decision_log WHERE chain_seq > ${after}::bigint
         ORDER BY chain_seq ASC LIMIT ${take}`)).map(storedDecisionRow);
      if (page.length === 0) break;
      if (prevSeq !== null && page[0].chainSeq > prevSeq + 1) total.gaps.push({ afterSeq: prevSeq, beforeSeq: page[0].chainSeq });
      const v = verifyDecisionRows(page, prevHash);
      total.gaps.push(...v.gaps);
      total.contentChecked += v.contentChecked;
      total.anonymised += v.anonymised;
      if (!v.ok) {
        return {
          readable: true, stoppedShort: false, unchained, olderRows,
          verdict: {
            ...v, checked: total.checked + v.checked, gaps: total.gaps,
            contentChecked: total.contentChecked, anonymised: total.anonymised,
          },
        };
      }
      total.checked += v.checked;
      total.headHash = v.headHash;
      const last = page[page.length - 1];
      prevHash = last.chainHash;
      prevSeq = last.chainSeq;
      after = last.chainSeq;
      if (page.length < take) break;
    }
    return { readable: true, verdict: total, stoppedShort, unchained, olderRows };
  } catch (e: any) {
    return { readable: false, reason: missingColumn(e) ? 'The decision registry is not set up on this database yet.' : reason(e) };
  }
}

/** Whether the registry's columns are on this database. `known: false` when the catalogue could not be read. */
export async function decisionRegistryInstalled(): Promise<{ known: boolean; missing: string[] }> {
  try {
    const db = await database();
    const sql = await sqlTag();
    const r = rows(await db.execute(sql`
      SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'hgov_decision_log'`));
    const have = new Set(r.map((x: any) => String(x.column_name)));
    return { known: true, missing: DECISION_REGISTRY_COLUMNS.filter((c) => !have.has(c)) };
  } catch {
    return { known: false, missing: [] };
  }
}

/** The value retention writes over an anonymised subject. Re-exported for readers of the registry. */
export { ANONYMISED_SUBJECT };

/** Re-exported so a consuming patch classifies impact the same way the gate does. */
export { impactOfPurpose };
export type { AuditAnswerEntry };
