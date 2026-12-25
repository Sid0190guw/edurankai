// src/lib/recruitment/competency.ts — WHAT THE ROLE NEEDS, WHAT THE CANDIDATE HAS SHOWN, AND WHAT TO
// ASK ABOUT THE GAP.
//
// Each competency a role needs is matched against the candidate's evidence (their resume facts,
// their answers, their portfolio, a work sample). A competency with verified evidence is VERIFIED; with
// evidence nobody has checked, CLAIMED; with none, MISSING, and a missing competency produces a targeted
// question instead of a rejection. A missing keyword is a question to ask, never a reason to stop
// reading.
//
// Scenarios test how a person prepares, what alternatives they keep, what they do when a plan fails
// and when they escalate. Procurement gets the specification's own scenario (compare quotes, verify the
// supplier, plan for a failed delivery); every other role gets the same four lenses applied to its own
// responsibilities, with a rubric written before anybody is scored.
//
// Matching is advisory: it sorts evidence for a reviewer. It never ranks people and never rejects.

export interface Competency { key: string; label: string; keywords: string[] }

export interface EvidenceItem {
  id: string;
  text: string;
  source: 'resume' | 'answer' | 'portfolio' | 'work-sample' | 'reference';
  verified: boolean;
}

export interface CompetencyMatch {
  key: string;
  label: string;
  status: 'verified' | 'claimed' | 'missing';
  evidence: { id: string; source: EvidenceItem['source']; verified: boolean }[];
  /** A targeted question when the evidence is missing, or a verification step when it is only claimed. */
  followUp: string | null;
}

const STOP = new Set(['and', 'or', 'the', 'a', 'an', 'of', 'in', 'on', 'for', 'to', 'with', 'using', 'basic', 'strong', 'good', 'skills', 'skill', 'knowledge', 'ability', 'experience', 'understanding', 'familiarity', 'working', 'excellent', 'proficiency', 'proficient', 'tools', 'etc']);

const words = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9+#.\s/-]/g, ' ').split(/[\s/]+/).map((w) => w.replace(/^[.-]+|[.-]+$/g, '')).filter(Boolean);

/** A role's skill lines as competencies, each with the words that would show it. */
export function competenciesFromSkills(skills: string[]): Competency[] {
  const seen = new Set<string>();
  const out: Competency[] = [];
  for (const raw of skills) {
    const label = String(raw || '').trim();
    if (!label) continue;
    const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const kw = words(label).filter((w) => w.length > 1 && !STOP.has(w));
    out.push({ key, label, keywords: kw.length ? kw : [label.toLowerCase()] });
  }
  return out;
}

/** True when the evidence mentions the competency: every keyword of a two-word skill, or one of a longer list's. */
function mentions(text: string, c: Competency): boolean {
  const have = new Set(words(text));
  const hits = c.keywords.filter((k) => have.has(k)).length;
  return c.keywords.length <= 2 ? hits === c.keywords.length : hits >= Math.ceil(c.keywords.length / 2);
}

export function matchCompetencies(required: Competency[], evidence: EvidenceItem[]): CompetencyMatch[] {
  return required.map((c) => {
    const ev = evidence.filter((e) => mentions(e.text, c)).map((e) => ({ id: e.id, source: e.source, verified: e.verified }));
    const status: CompetencyMatch['status'] = ev.some((e) => e.verified) ? 'verified' : ev.length ? 'claimed' : 'missing';
    const followUp = status === 'missing'
      ? 'Tell us about a time you used ' + c.label.toLowerCase() + ': what the situation was, what you did, and what came of it. Coursework, projects and unpaid work all count.'
      : status === 'claimed'
        ? 'Point to something we can look at that shows ' + c.label.toLowerCase() + ', such as a link, a sample or a short demonstration.'
        : null;
    return { key: c.key, label: c.label, status, evidence: ev, followUp };
  });
}

// ── scenarios ────────────────────────────────────────────────────────────────────────────────────

export interface Scenario {
  lens: 'preparation' | 'alternatives' | 'contingency' | 'escalation';
  prompt: string;
  /** Four anchors, written before anyone is scored. */
  rubric: { score: 1 | 2 | 3 | 4; anchor: string }[];
  followUps: string[];
}

const RUBRIC = (what: string): Scenario['rubric'] => [
  { score: 1, anchor: 'Describes doing the task with no check, alternative or fallback.' },
  { score: 2, anchor: 'Names one sensible check or option for ' + what + ', without saying when it would be used.' },
  { score: 3, anchor: 'Gives specific checks, a real alternative and the point at which they would switch to it.' },
  { score: 4, anchor: 'As 3, and names who must know, by when, and what they would record so the next person can continue.' },
];

const PROCUREMENT = /procure|purchas|sourcing|supply chain|vendor|supplier|buyer/i;

export function scenariosFor(role: { title: string; department?: string | null; responsibilities: string[] }): Scenario[] {
  if (PROCUREMENT.test(role.title) || PROCUREMENT.test(String(role.department || ''))) {
    return [
      { lens: 'preparation', prompt: 'You have three quotes for the same item at different prices and delivery dates. How do you compare them before recommending one?',
        rubric: RUBRIC('comparing quotes'), followUps: ['What would make you reject the cheapest quote?', 'Which costs do the quotes not show?'] },
      { lens: 'alternatives', prompt: 'How do you check that a new supplier is genuine and able to deliver before any money is committed?',
        rubric: RUBRIC('verifying a supplier'), followUps: ['Which document would you ask for first, and why?', 'What would you do if a reference could not be reached?'] },
      { lens: 'contingency', prompt: 'A confirmed delivery fails to arrive on the day it is needed. Walk us through your next two hours.',
        rubric: RUBRIC('a failed delivery'), followUps: ['When do you tell the person who needed it?', 'What do you change for the next order?'] },
      { lens: 'escalation', prompt: 'A supplier asks for full payment in advance, outside the normal terms. What do you do?',
        rubric: RUBRIC('an unusual payment request'), followUps: ['Who must approve an exception?', 'What would you record?'] },
    ];
  }
  const duty = (i: number) => String(role.responsibilities[i] || role.responsibilities[0] || ('the main work of the ' + role.title + ' role')).replace(/[.\s]+$/, '');
  const d0 = duty(0), d1 = duty(1), d2 = duty(2);
  return [
    { lens: 'preparation', prompt: 'Before you start on this, what do you check and who do you ask? "' + d0 + '".',
      rubric: RUBRIC('preparing'), followUps: ['What would make you stop before starting?', 'How long would the checks take?'] },
    { lens: 'alternatives', prompt: 'Give two different ways to do this and say when you would choose each: "' + d1 + '".',
      rubric: RUBRIC('choosing an approach'), followUps: ['What does the second way cost that the first does not?'] },
    { lens: 'contingency', prompt: 'You are halfway through this when the tool or person you rely on becomes unavailable: "' + d2 + '". What happens next?',
      rubric: RUBRIC('a dependency failing'), followUps: ['What do you tell the person waiting for the result, and when?'] },
    { lens: 'escalation', prompt: 'At what point would you stop and ask for a decision while doing this: "' + d0 + '"? Who decides?',
      rubric: RUBRIC('escalating'), followUps: ['What would you bring to that conversation?'] },
  ];
}

// ── other vacancies ──────────────────────────────────────────────────────────────────────────────

export interface AlternativeRole { id: string; title: string; skills: string[]; open: boolean }

export interface Alternative { id: string; title: string; why: string; reusable: string[]; optedIn: false }

/**
 * Other open roles the candidate's evidence fits, each with the reason and the answers that carry
 * over. Offered, never applied: `optedIn` is always false here, and the original application is left
 * exactly as it was whatever the candidate chooses.
 */
export function alternativeVacancies(evidence: EvidenceItem[], roles: AlternativeRole[], originalId: string, limit = 3): Alternative[] {
  const out: (Alternative & { n: number })[] = [];
  for (const r of roles) {
    if (!r.open || r.id === originalId) continue;
    const m = matchCompetencies(competenciesFromSkills(r.skills), evidence).filter((x) => x.status !== 'missing');
    if (!m.length) continue;
    out.push({ id: r.id, title: r.title, n: m.length, optedIn: false, reusable: m.map((x) => x.label),
      why: 'Your evidence already shows ' + m.length + ' of the ' + r.skills.length + ' skills this role lists: ' + m.map((x) => x.label).join(', ') + '.' });
  }
  return out.sort((a, b) => b.n - a.n || a.title.localeCompare(b.title)).slice(0, limit).map(({ n: _n, ...a }) => a);
}
