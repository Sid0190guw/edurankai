// src/lib/recruitment/coverage.ts — WHAT EACH ROLE RECORDS ABOUT ITS WORK, AND WHICH ROLES REPEAT.
//
// The specification asks for every role to record its owner, collaborators, outcomes, skills, tools,
// licences, assessment, training, supervisor, access and progression, for the gaps to be reported, and
// for duplicate roles to be avoided. This file reads the role register and says, field by field, which
// roles lack what, and which titles in one department describe the same work.
//
// It reports. It never fills a field in, merges two roles or retires one: each of those is a decision
// for the person who owns the role.

export interface RoleForCoverage {
  id: string;
  slug: string;
  title: string;
  departmentId: string;
  level: string;
  isOpen: boolean;
  responsibilities: string[];
  skills: string[];
  tools: string[];
  deliverables: string[];
  evaluationCriteria: string[];
  learningOutcomes: string[];
  reportingTo: string | null;
  collaboratesWith: string[];
  /** Not columns on the role register today; passed when some other record holds them. */
  licences?: string[] | null;
  training?: string[] | null;
  access?: string[] | null;
  progression?: string | null;
}

export const COVERAGE_FIELDS = [
  { key: 'supervisor', label: 'Owner or supervisor' },
  { key: 'collaborators', label: 'Collaborators' },
  { key: 'outcomes', label: 'Outcomes' },
  { key: 'skills', label: 'Skills' },
  { key: 'tools', label: 'Tools' },
  { key: 'licences', label: 'Licences' },
  { key: 'assessment', label: 'Assessment' },
  { key: 'training', label: 'Training' },
  { key: 'access', label: 'Access' },
  { key: 'progression', label: 'Progression' },
] as const;
export type CoverageField = typeof COVERAGE_FIELDS[number]['key'];

const some = (a: unknown) => Array.isArray(a) && a.some((x) => String(x ?? '').trim());

function has(r: RoleForCoverage, f: CoverageField): boolean | null {
  switch (f) {
    case 'supervisor': return !!String(r.reportingTo || '').trim();
    case 'collaborators': return some(r.collaboratesWith);
    case 'outcomes': return some(r.deliverables) || some(r.learningOutcomes);
    case 'skills': return some(r.skills);
    case 'tools': return some(r.tools);
    case 'assessment': return some(r.evaluationCriteria);
    // Not held anywhere for a role today: unknown rather than missing, so the report says where the
    // gap is (the register has no place for it) instead of blaming every role.
    case 'licences': return r.licences == null ? null : some(r.licences);
    case 'training': return r.training == null ? null : some(r.training);
    case 'access': return r.access == null ? null : some(r.access);
    case 'progression': return r.progression == null ? null : !!r.progression.trim();
  }
}

const LEVEL_WORDS = /\b(intern|internship|apprentice|trainee|junior|jr|associate|assistant|senior|sr|lead|principal|staff|head|chief|director|manager|specialist|executive|officer|i{1,3}|iv)\b/g;

/** A title with level words, brackets and punctuation removed, for comparing what the work is. */
export function workTitle(t: string): string {
  return String(t || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/&/g, ' and ').replace(LEVEL_WORDS, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

export interface CoverageReport {
  roles: number;
  /** Per field: roles missing it, or null when the register has nowhere to record it. */
  fields: { key: CoverageField; label: string; missing: number | null; note: string | null }[];
  /** Roles with the most gaps first. */
  perRole: { id: string; slug: string; title: string; departmentId: string; missing: string[] }[];
  /** Roles in one department whose titles describe the same work at the same level. */
  duplicates: { departmentId: string; level: string; work: string; roles: { id: string; slug: string; title: string; isOpen: boolean }[] }[];
}

export function coverageReport(roles: RoleForCoverage[]): CoverageReport {
  const fields = COVERAGE_FIELDS.map((f) => {
    const answers = roles.map((r) => has(r, f.key));
    const unknown = answers.every((a) => a === null);
    return {
      key: f.key, label: f.label,
      missing: unknown ? null : answers.filter((a) => a === false).length,
      note: unknown ? 'The role register has no place to record this for any role.' : null,
    };
  });
  const perRole = roles.map((r) => ({
    id: r.id, slug: r.slug, title: r.title, departmentId: r.departmentId,
    missing: COVERAGE_FIELDS.filter((f) => has(r, f.key) === false).map((f) => f.label),
  })).filter((r) => r.missing.length).sort((a, b) => b.missing.length - a.missing.length || a.title.localeCompare(b.title));
  const groups = new Map<string, RoleForCoverage[]>();
  for (const r of roles) {
    const k = [r.departmentId, r.level, workTitle(r.title)].join('|');
    groups.set(k, [...(groups.get(k) || []), r]);
  }
  const duplicates = [...groups.entries()].filter(([, rs]) => rs.length > 1).map(([k, rs]) => {
    const [departmentId, level, work] = k.split('|');
    return { departmentId, level, work, roles: rs.map((r) => ({ id: r.id, slug: r.slug, title: r.title, isOpen: r.isOpen })) };
  }).sort((a, b) => b.roles.length - a.roles.length);
  return { roles: roles.length, fields, perRole, duplicates };
}

// ── products ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The products the recruitment specification names, and how each one is known to this codebase.
 * `slug` is the venture's key in src/lib/product-domains.ts, or null where the codebase has no venture
 * by that name; `platform` marks EduRankAI itself, which every department not mapped to a venture
 * builds. A name the codebase does not know is reported, never mapped by guesswork.
 */
export const SPEC_PRODUCTS: readonly { name: string; slug: string | null; platform?: boolean; note: string }[] = Object.freeze([
  { name: 'EduRankAI', slug: null, platform: true, note: 'The platform. Every department not mapped to a venture builds it.' },
  { name: 'AquinTutor', slug: 'aquintutor', note: 'Mapped in src/lib/product-domains.ts.' },
  { name: 'Sancharan', slug: 'sancharan', note: 'Listed as a venture with no department staffed against it.' },
  { name: 'Sambandh', slug: 'sambandh', note: 'Listed as a venture with no department staffed against it.' },
  { name: 'Vrittih', slug: null, note: 'The company\'s own jobs board. It mirrors /api/jobs-feed once a day; its marketplace, and the isolation of its employers from one another, live outside this repository.' },
  { name: 'GIRIVON', slug: null, note: 'Not in the product register or anywhere in the code. Its departments and roles need to be named by its owner.' },
  { name: 'Everything.support', slug: null, note: 'Not in the product register or anywhere in the code. Its departments and roles need to be named by its owner.' },
]);

export interface ProductLine { name: string; slug: string | null; departments: string[]; roles: number; open: number; note: string; gap: boolean }

/**
 * Which departments and roles build each product. A venture's departments come from `domains` (the
 * reviewed mapping); the platform gets every department that no venture claims. A product with no
 * department is a gap to report, not something to fill in.
 */
export function productCoverage(
  spec: readonly { name: string; slug: string | null; platform?: boolean; note: string }[],
  domains: readonly { slug: string; departments: string[] }[],
  roles: readonly { departmentId: string; isOpen: boolean }[],
): ProductLine[] {
  const claimed = new Set(domains.flatMap((d) => d.departments));
  const allDepartments = [...new Set(roles.map((r) => r.departmentId))].sort();
  return spec.map((p) => {
    const departments = p.platform ? allDepartments.filter((d) => !claimed.has(d))
      : p.slug ? (domains.find((d) => d.slug === p.slug)?.departments || []) : [];
    const inScope = roles.filter((r) => departments.includes(r.departmentId));
    return {
      name: p.name, slug: p.slug, departments, roles: inScope.length, open: inScope.filter((r) => r.isOpen).length,
      note: p.note, gap: departments.length === 0,
    };
  });
}
