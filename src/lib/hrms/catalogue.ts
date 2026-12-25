// src/lib/hrms/catalogue.ts — the role / skill / duty / feature catalogue, as PROPOSED templates.
//
// WHAT THIS IS. Four registers with stable external keys (R01, S01, D01, F01 ...) and many-to-many
// links between them, built from the seed in catalogue-seed.ts. A role points at skills and duties; a
// duty points at the features it needs. Every entry carries a version, a status, synonyms and a
// deprecation marker so the catalogue can grow without renumbering.
//
// WHAT THIS IS NOT. It is not an entitlement table. A role title in this register grants nothing, a
// duty grants nothing and a matched feature is at most "Request access". Access is decided by
// accessDiff() below from a CURRENT assignment, verified evidence and an approval that resolves to a
// named, authorised person, and it is checked again on every operation by the server.
//
// "NEVER INFER COMPETENCE FROM JOB TITLE." A skill here is a definition of what to observe. Whether a
// given person has it is a separate, dated record with evidence and a verifier (SkillEvidence).
import { SEED_ROWS, type SeedRow } from './catalogue-seed';

export type EntryStatus = 'proposed' | 'approved' | 'deprecated';
/** How a role title has been checked against the organisation's authorised records. */
export type TitleCheck = 'unverified' | 'verified';

interface Versioned {
  key: string;
  version: number;
  status: EntryStatus;
  synonyms: string[];
  /** The key that replaces this one, when status is 'deprecated'. */
  replacedBy: string | null;
}

export interface RoleTemplate extends Versioned {
  title: string;
  titleCheck: TitleCheck;
  skillKeys: string[];
  dutyKeys: string[];
}
export interface SkillDefinition extends Versioned {
  name: string;
  /** The observable test that shows the skill. Required: a skill nobody can observe is a label. */
  evidenceTest: string;
  /** Who may verify it. A role or office, never the person themselves. */
  verifier: string;
}
export interface DutyDefinition extends Versioned {
  fixed: string;
  trigger: string;
  response: string;
  /** The deliverable that proves the duty was done. */
  deliverable: string;
  reviewer: string;
  fallback: string;
  featureKeys: string[];
}
export interface FeatureDefinition extends Versioned {
  name: string;
  /** The one action the starter catalogue names for it. */
  action: string;
  /** Always 'request_only' for a seeded feature. */
  defaultAccess: 'request_only';
}

export interface Catalogue {
  roles: Map<string, RoleTemplate>;
  skills: Map<string, SkillDefinition>;
  duties: Map<string, DutyDefinition>;
  features: Map<string, FeatureDefinition>;
}

/**
 * Role titles the directive names as needing validation against authorised records before use:
 * Employee Relations, Performance Management, Compensation & Benefits, Workforce Planning and
 * Organizational Development. Every seeded title starts 'unverified'. These five also may not be
 * marked verified by the seed loader under any circumstance.
 */
export const TITLES_REQUIRING_VALIDATION: readonly string[] = Object.freeze(['R13', 'R14', 'R15', 'R16', 'R17']);

const base = (key: string): Versioned => ({ key, version: 1, status: 'proposed', synonyms: [], replacedBy: null });

export function buildCatalogue(rows: readonly SeedRow[] = SEED_ROWS): Catalogue {
  const cat: Catalogue = { roles: new Map(), skills: new Map(), duties: new Map(), features: new Map() };
  for (const r of rows) {
    const role = cat.roles.get(r.role_id) || { ...base(r.role_id), title: r.role, titleCheck: 'unverified' as TitleCheck, skillKeys: [], dutyKeys: [] };
    if (!role.skillKeys.includes(r.skill_id)) role.skillKeys.push(r.skill_id);
    if (!role.dutyKeys.includes(r.duty_id)) role.dutyKeys.push(r.duty_id);
    cat.roles.set(r.role_id, role);
    if (!cat.skills.has(r.skill_id)) {
      cat.skills.set(r.skill_id, { ...base(r.skill_id), name: r.skill, evidenceTest: r.evidence_test, verifier: r.reviewer });
    }
    const duty = cat.duties.get(r.duty_id) || {
      ...base(r.duty_id), fixed: r.fixed_duty, trigger: r.dynamic_trigger, response: r.response,
      deliverable: r.proof, reviewer: r.reviewer, fallback: r.fallback, featureKeys: [],
    };
    if (!duty.featureKeys.includes(r.feature_id)) duty.featureKeys.push(r.feature_id);
    cat.duties.set(r.duty_id, duty);
    if (!cat.features.has(r.feature_id)) {
      cat.features.set(r.feature_id, { ...base(r.feature_id), name: r.feature, action: r.action, defaultAccess: r.default_access });
    }
  }
  return cat;
}

/** Everything wrong with a catalogue, as sentences. Empty means it is internally consistent. */
export function catalogueErrors(cat: Catalogue): string[] {
  const errs: string[] = [];
  const keyRe = { R: /^R\d{2,}$/, S: /^S\d{2,}$/, D: /^D\d{2,}$/, F: /^F\d{2,}$/ };
  for (const r of cat.roles.values()) {
    if (!keyRe.R.test(r.key)) errs.push(`Role key ${r.key} is not a stable R-number.`);
    if (!r.title.trim()) errs.push(`Role ${r.key} has no title.`);
    if (TITLES_REQUIRING_VALIDATION.includes(r.key) && r.titleCheck === 'verified' && r.status === 'proposed') {
      errs.push(`Role ${r.key} is marked verified while still proposed; its title needs an authorised record first.`);
    }
    for (const s of r.skillKeys) if (!cat.skills.has(s)) errs.push(`Role ${r.key} links missing skill ${s}.`);
    for (const d of r.dutyKeys) if (!cat.duties.has(d)) errs.push(`Role ${r.key} links missing duty ${d}.`);
    if (r.status === 'deprecated' && !r.replacedBy) errs.push(`Role ${r.key} is deprecated with no replacement named.`);
  }
  for (const s of cat.skills.values()) {
    if (!keyRe.S.test(s.key)) errs.push(`Skill key ${s.key} is not a stable S-number.`);
    if (!s.evidenceTest.trim()) errs.push(`Skill ${s.key} has no observable evidence test.`);
    if (!s.verifier.trim()) errs.push(`Skill ${s.key} has no verifier.`);
  }
  for (const d of cat.duties.values()) {
    if (!keyRe.D.test(d.key)) errs.push(`Duty key ${d.key} is not a stable D-number.`);
    for (const [field, label] of [['trigger', 'trigger'], ['deliverable', 'deliverable'], ['reviewer', 'reviewer'], ['fallback', 'fallback']] as const) {
      if (!String(d[field] || '').trim()) errs.push(`Duty ${d.key} has no ${label}.`);
    }
    for (const f of d.featureKeys) if (!cat.features.has(f)) errs.push(`Duty ${d.key} links missing feature ${f}.`);
  }
  for (const f of cat.features.values()) {
    if (!keyRe.F.test(f.key)) errs.push(`Feature key ${f.key} is not a stable F-number.`);
    if (f.defaultAccess !== 'request_only') errs.push(`Feature ${f.key} defaults to ${f.defaultAccess}; a seeded feature is request-only.`);
  }
  return errs;
}

/** Look a role up by key, title or synonym, case-insensitively. Deprecated entries resolve to their replacement. */
export function findRole(cat: Catalogue, q: string): RoleTemplate | null {
  const needle = String(q || '').trim().toLowerCase();
  if (!needle) return null;
  for (const r of cat.roles.values()) {
    if (r.key.toLowerCase() === needle || r.title.toLowerCase() === needle || r.synonyms.some((s) => s.toLowerCase() === needle)) {
      if (r.status === 'deprecated' && r.replacedBy) return cat.roles.get(r.replacedBy) || null;
      return r;
    }
  }
  return null;
}

// ── access diff ──────────────────────────────────────────────────────────────────────────────────

/** What a person may see against a feature their responsibilities point at. */
export type AccessState = 'Request access' | 'Pending approval' | 'Available' | 'Expiring' | 'Missing';

/** A grant as recorded by the access system: who approved it, for what, until when. */
export interface AccessGrant {
  featureKey: string;
  /** A named person. A grant with no approver is not a grant. */
  approvedBy: string | null;
  purpose: string;
  validFrom: string;
  validUntil: string | null;
  revokedAt: string | null;
}
export interface AccessRequest { featureKey: string; requestedAt: string; decidedAt: string | null }

export interface AccessDiffLine {
  featureKey: string;
  featureName: string;
  state: AccessState;
  /** Why, in a sentence the person can act on. */
  reason: string;
  /** The duties that point at the feature. A duty is the reason to ask, never the grant. */
  becauseOf: string[];
}

/**
 * The access diff for a set of assigned duties at a moment.
 *
 * A DUTY ALONE NEVER GRANTS ACCESS. A feature a duty needs is 'Request access' until a grant exists
 * that is approved by a named person, has a purpose, has started, has not ended and has not been
 * revoked. 'Missing' is a feature the duty names that the catalogue does not hold, which is a
 * development requirement, not a permission problem. 'Expiring' is a valid grant ending within
 * `expiringWithinDays`.
 */
export function accessDiff(
  cat: Catalogue,
  dutyKeys: string[],
  grants: AccessGrant[],
  requests: AccessRequest[],
  nowIso: string,
  expiringWithinDays = 7,
): AccessDiffLine[] {
  const now = Date.parse(nowIso);
  const needed = new Map<string, string[]>();
  for (const dk of dutyKeys) {
    const duty = cat.duties.get(dk);
    if (!duty) continue;
    for (const fk of duty.featureKeys) needed.set(fk, [...(needed.get(fk) || []), dk]);
  }
  const lines: AccessDiffLine[] = [];
  for (const [fk, because] of needed) {
    const feature = cat.features.get(fk);
    if (!feature || feature.status === 'deprecated') {
      lines.push({ featureKey: fk, featureName: feature?.name || fk, state: 'Missing', becauseOf: because,
        reason: 'The duty needs this feature and the catalogue does not provide it. It needs a development proposal, not an access request.' });
      continue;
    }
    const live = grants.filter((g) => g.featureKey === fk && g.approvedBy && g.purpose.trim()
      && !g.revokedAt && Date.parse(g.validFrom) <= now && (!g.validUntil || Date.parse(g.validUntil) > now));
    if (live.length) {
      const soonest = live.map((g) => (g.validUntil ? Date.parse(g.validUntil) : Infinity)).reduce((a, b) => Math.min(a, b));
      const expiring = Number.isFinite(soonest) && soonest - now <= expiringWithinDays * 86400000;
      lines.push({ featureKey: fk, featureName: feature.name, state: expiring ? 'Expiring' : 'Available', becauseOf: because,
        reason: expiring ? 'Approved, and the approval ends within ' + expiringWithinDays + ' days.' : 'Approved by a named person for a stated purpose and currently valid.' });
      continue;
    }
    const open = requests.some((r) => r.featureKey === fk && !r.decidedAt);
    lines.push({ featureKey: fk, featureName: feature.name, state: open ? 'Pending approval' : 'Request access', becauseOf: because,
      reason: open ? 'A request is waiting for an authorised approver.' : 'A duty points at this feature. Having the duty does not grant it; ask for access with a purpose.' });
  }
  return lines.sort((a, b) => a.featureKey.localeCompare(b.featureKey));
}
