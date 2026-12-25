// src/lib/recruitment/workbench.ts — the recruitment engines as forms a recruiter fills in.
//
// /admin/recruitment/tools renders each tool here and shows what runTool() returns for the one that
// was submitted: counting a candidate's relevant experience, checking a candidate's availability,
// checking a pay package or an independent contract before it is shown, working out variable pay
// under a plan, matching skills to evidence with the follow-up question for each gap, writing
// scenarios with their rubric, checking a portfolio request before it is sent and where one stands,
// and the acknowledgement texts a candidate sees.
//
// IT COMPUTES AND WRITES NOTHING, like the HRMS tools it shares its form shape with. Nothing here
// decides anything about a candidate: eligibility is a recommendation to a reviewer, a portfolio item
// is rejected only by a named person, and the pay tools check what somebody proposes.
import type { ToolSpec, ToolResult, ToolLine, ToolInput } from '@/lib/hrms/workbench';
import { summariseExperience, eligibilityFor, LEVEL_FROM_ROLE, type ExperienceItem, type ExperienceKind, type Level } from './experience';
import { checkAvailability, DAYS, type Day, type TimeBlock } from './availability';
import { packageProblems, payHeadline, planProblems, incentivePayout, contractProblems, type PayPackage, type PayPeriod, type IncentiveTask, type Delivery, type Milestone } from './compensation';
import { competenciesFromSkills, matchCompetencies, scenariosFor, type EvidenceItem } from './competency';
import { requestProblems, portfolioStatus, ACCESS_MODES, type PortfolioEvent } from './portfolio';
import { ACK_TEXTS, requiredTopics } from './acknowledgements';
import { rupees } from '@/lib/hrms/pay';

class InputError extends Error {}

const YES = /^(y|yes|true|1|verified|accepted)$/i;
const rows = (input: ToolInput, name: string) => input.get(name).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split('|').map((c) => c.trim()));
const list = (input: ToolInput, name: string) => input.get(name).split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);
const lines = (input: ToolInput, name: string) => input.get(name).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
function money(v: string, label: string): number {
  const s = v.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new InputError(label + ' must be an amount such as 4500 or 4500.50.');
  const [w, f = ''] = s.split('.');
  return Number(w) * 100 + Number((f + '00').slice(0, 2));
}
function num(v: string, label: string, optional = false): number | null {
  const s = v.trim().replace(/,/g, '');
  if (!s) { if (optional) return null; throw new InputError(label + ' is needed.'); }
  if (!/^\d+(\.\d+)?$/.test(s)) throw new InputError(label + ' must be a number.');
  return Number(s);
}
const thisMonth = () => new Date().toISOString().slice(0, 7);
const today = () => new Date().toISOString().slice(0, 10);

const LEVELS: { value: string; label: string }[] = Object.entries(LEVEL_FROM_ROLE).map(([k, v]) => ({ value: v, label: k + ' (' + v + ')' }));
const KINDS: ExperienceKind[] = ['employment', 'internship', 'project', 'research', 'freelance', 'business', 'volunteer', 'other'];

interface Tool extends ToolSpec { run(input: ToolInput): { lines: ToolLine[]; notes: string[] } }

const TOOL_LIST: Tool[] = [
  {
    key: 'experience', title: 'Relevant experience', source: 'Recruitment specification: seniority',
    purpose: 'Counts relevant months once, merging overlaps, keeps hours separate, sends anything uncertain to review, and says what the count qualifies for at a level. Paid or unpaid, internships, projects, research, freelance and business work all count when evidenced.',
    fields: [
      { name: 'items', label: 'Experience, one per line: kind | title | start YYYY-MM | end YYYY-MM or ongoing | relevant yes, no or unsure | verified yes or no | hours a week | evidence link', kind: 'textarea',
        placeholder: 'internship | HR analytics intern | 2025-01 | 2025-06 | yes | yes | 40 | https://example.org/certificate\nproject | Funnel dashboard | 2025-04 | ongoing | yes | no | 8 | https://example.org/repo' },
      { name: 'level', label: 'Level of the role', kind: 'select', options: LEVELS },
      { name: 'criteria', label: 'The role\'s approved criteria', kind: 'select', options: [{ value: '', label: 'Not assessed yet' }, { value: 'met', label: 'Met' }, { value: 'not', label: 'Not met' }] },
      { name: 'required', label: 'Licences the role requires (comma separated)', kind: 'text' },
      { name: 'held', label: 'Licences the candidate holds (comma separated)', kind: 'text' },
      { name: 'asof', label: 'Counted up to (YYYY-MM)', kind: 'text', placeholder: '2026-12' },
    ],
    run(input) {
      const items: ExperienceItem[] = rows(input, 'items').map((c, i) => {
        if (c.length < 6) throw new InputError('Line ' + (i + 1) + ' needs at least kind | title | start | end | relevant | verified.');
        const kind = c[0].toLowerCase() as ExperienceKind;
        if (!KINDS.includes(kind)) throw new InputError('Line ' + (i + 1) + ': the kind is one of ' + KINDS.join(', ') + '.');
        const rel = c[4].toLowerCase();
        return {
          id: String(i + 1), kind, title: c[1] || 'Item ' + (i + 1), start: c[2] || null, end: /^ongoing$/i.test(c[3]) || !c[3] ? null : c[3], paid: null,
          relevant: /^(y|yes)$/.test(rel) ? true : /^(n|no)$/.test(rel) ? false : null, verified: YES.test(c[5]),
          hoursPerWeek: c[6] ? num(c[6], 'Line ' + (i + 1) + ' hours', true) : null, evidence: c[7] || null,
        };
      });
      if (!items.length) throw new InputError('Add at least one line of experience.');
      const asOf = input.get('asof').trim() || thisMonth();
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(asOf)) throw new InputError('Counted up to must be a month such as 2026-12.');
      const s = summariseExperience(items, asOf);
      const level = (Object.values(LEVEL_FROM_ROLE) as string[]).includes(input.get('level')) ? input.get('level') as Level : 'assistant';
      const crit = input.get('criteria');
      const e = eligibilityFor(level, s, { approvedCriteriaMet: crit === 'met' ? true : crit === 'not' ? false : null, requiredLicences: list(input, 'required'), heldLicences: list(input, 'held') });
      const out: ToolLine[] = [
        { label: 'Verified relevant months', value: String(s.verifiedRelevantMonths) },
        { label: 'Relevant months including unverified', value: String(s.claimedRelevantMonths) },
        { label: 'For a reviewer at this level', value: e.outcome === 'eligible' ? 'Meets the requirement' : e.outcome === 'review' ? 'Needs review' : 'Not yet', tone: e.outcome === 'eligible' ? 'good' : 'warn' },
        ...s.items.map((x) => ({ label: x.title, value: (x.months == null ? 'not counted' : x.months + ' month(s)') + (x.hoursPerWeek != null ? ', ' + x.hoursPerWeek + ' h a week' : '') + ', ' + x.counted })),
      ];
      return { lines: out, notes: [...e.reasons, ...s.review.map((r) => r.title + ': ' + r.reason), 'A recommendation for a reviewer. The decision, and any exception, is theirs.'] };
    },
  },
  {
    key: 'availability', title: 'A candidate\'s availability', source: 'Recruitment specification: adaptive application, item 5',
    purpose: 'Adds up weekly slots after breaks and checks them against what the candidate said and what the engagement needs. Commitments and contribution are in the candidate\'s own words.',
    fields: [
      { name: 'joining', label: 'Joining date', kind: 'date' },
      { name: 'tz', label: 'Time zone', kind: 'text', placeholder: 'Asia/Kolkata' },
      { name: 'slots', label: 'Weekly slots, one per line: day | start | end', kind: 'textarea', placeholder: 'Mon | 09:00 | 17:00\nTue | 09:00 | 17:00' },
      { name: 'breaks', label: 'Breaks, one per line: day | start | end', kind: 'textarea', placeholder: 'Mon | 13:00 | 13:30' },
      { name: 'commitments', label: 'Other commitments, in their words', kind: 'textarea' },
      { name: 'contribution', label: 'What they can realistically contribute, in their words', kind: 'textarea' },
      { name: 'declared', label: 'Hours a week they said they can give', kind: 'text' },
      { name: 'exact', label: 'Hours a week the engagement requires exactly (optional)', kind: 'text' },
    ],
    run(input) {
      const block = (c: string[], i: number, what: string): TimeBlock => {
        const d = (c[0] || '').slice(0, 3);
        const day = (d[0] || '').toUpperCase() + d.slice(1).toLowerCase();
        if (c.length !== 3 || !(DAYS as readonly string[]).includes(day)) throw new InputError(what + ' line ' + (i + 1) + ' needs day | start | end, with the day as Mon to Sun.');
        return { day: day as Day, start: c[1], end: c[2] };
      };
      const r = checkAvailability({
        joiningDate: input.get('joining'), timezone: input.get('tz'),
        slots: rows(input, 'slots').map((c, i) => block(c, i, 'Slot')), breaks: rows(input, 'breaks').map((c, i) => block(c, i, 'Break')),
        commitments: input.get('commitments'), contribution: input.get('contribution'), declaredHoursPerWeek: num(input.get('declared'), 'Declared hours', true),
      }, { todayIso: today(), exactHoursPerWeek: num(input.get('exact'), 'Required hours', true) });
      const h = (m: number) => Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
      return {
        lines: [
          { label: 'Each week, after breaks', value: h(r.netMinutesPerWeek), tone: r.ok ? 'good' : 'warn' },
          { label: 'Breaks each week', value: h(r.breakMinutesPerWeek) },
          ...r.perDay.filter((d) => d.minutes > 0).map((d) => ({ label: d.day, value: h(d.minutes) })),
        ],
        notes: r.problems.length ? r.problems : ['Everything the candidate gave adds up.'],
      };
    },
  },
  {
    key: 'package', title: 'A pay package before it is shown', source: 'Recruitment specification: compensation',
    purpose: 'Shows pay in its parts and checks that a paid range is approved, current and supported by at least three linked sources in one currency and period. Unpaid is shown as a word.',
    fields: [
      { name: 'unpaid', label: 'This role is unpaid', kind: 'check' },
      { name: 'currency', label: 'Currency', kind: 'text', placeholder: 'INR' },
      { name: 'period', label: 'Pay period', kind: 'select', options: [{ value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }, { value: 'day', label: 'Day' }, { value: 'hour', label: 'Hour' }] },
      { name: 'fmin', label: 'Fixed pay from', kind: 'text' }, { name: 'fmax', label: 'Fixed pay to', kind: 'text' },
      { name: 'vmin', label: 'Variable pay from (0 if it can be zero)', kind: 'text' }, { name: 'vmax', label: 'Variable pay to', kind: 'text' },
      { name: 'commission', label: 'Commission, in words (optional)', kind: 'text' },
      { name: 'benefits', label: 'Benefits (comma separated)', kind: 'text' },
      { name: 'target', label: 'Total at target', kind: 'text' }, { name: 'max', label: 'Attainable maximum (blank for no cap)', kind: 'text' },
      { name: 'approver', label: 'Approved by', kind: 'text' }, { name: 'approved', label: 'Approved on', kind: 'date' }, { name: 'review', label: 'Review by', kind: 'date' },
      { name: 'sources', label: 'Sources, one per line: link | observed on YYYY-MM-DD | currency | period | value | confidence (low, medium or high)', kind: 'textarea' },
    ],
    run(input) {
      const period = (['hour', 'day', 'month', 'year'].includes(input.get('period')) ? input.get('period') : 'month') as PayPeriod;
      const range = (a: string, b: string, label: string) => {
        const lo = num(input.get(a), label + ' from', true), hi = num(input.get(b), label + ' to', true);
        if (lo == null && hi == null) return null;
        if (lo == null || hi == null) throw new InputError('Give both ends of the ' + label.toLowerCase() + ' range.');
        return { min: lo, max: hi };
      };
      const p: PayPackage = {
        unpaid: input.has('unpaid'), currency: (input.get('currency').trim() || 'INR').toUpperCase(), period,
        fixed: range('fmin', 'fmax', 'Fixed pay'), variable: range('vmin', 'vmax', 'Variable pay'),
        commission: input.get('commission').trim() || null, benefits: list(input, 'benefits'),
        target: num(input.get('target'), 'Target', true), attainableMax: num(input.get('max'), 'Attainable maximum', true),
        approvedBy: input.get('approver').trim() || null, approvedOn: input.get('approved') || null, reviewBy: input.get('review') || null,
        sources: rows(input, 'sources').map((c, i) => {
          // The confidence is the researcher's, stated per source. It is never assumed.
          if (c.length !== 6) throw new InputError('Source line ' + (i + 1) + ' needs link | date | currency | period | value | confidence.');
          const confidence = c[5].toLowerCase();
          if (confidence !== 'low' && confidence !== 'medium' && confidence !== 'high') throw new InputError('Source line ' + (i + 1) + ': confidence is low, medium or high.');
          return { url: c[0], observedOn: c[1], currency: c[2].toUpperCase(), period: c[3].toLowerCase() as PayPeriod, sampleSize: null, confidence: confidence as 'low' | 'medium' | 'high', value: num(c[4], 'Source line ' + (i + 1) + ' value')! };
        }),
      };
      const problems = packageProblems(p, today());
      const lowConfidence = p.sources.filter((x) => x.confidence === 'low').length;
      if (!p.unpaid && lowConfidence > 0) problems.push(lowConfidence + ' source(s) are low confidence. Say what the band rests on before it is approved.');
      return {
        lines: [
          { label: 'Shown first', value: payHeadline(p) },
          { label: 'Ready to show', value: problems.length ? 'Not yet' : 'Yes', tone: problems.length ? 'warn' : 'good' },
          ...(p.sources.length ? [{ label: 'Sources', value: p.sources.length + ': ' + (['high', 'medium', 'low'] as const).map((k) => p.sources.filter((x) => x.confidence === k).length + ' ' + k).join(', ') + ' confidence' }] : []),
          ...(p.reviewBy ? [{ label: 'Review by', value: p.reviewBy }] : []),
          ...(p.benefits.length ? [{ label: 'Benefits', value: p.benefits.join(', ') }] : []),
          ...(p.commission ? [{ label: 'Commission', value: p.commission }] : []),
        ],
        notes: problems.length ? problems : ['Every part is stated and the range is supported. A benchmark informs a decision; it does not set anybody\'s pay.'],
      };
    },
  },
  {
    key: 'incentive', title: 'Variable pay under a plan', source: 'Recruitment specification: compensation and accountability',
    purpose: 'Checks that a plan was written in advance with weights, evidence, deadlines, a reviewer and rules, then works out the variable pay. Zero qualifying delivery can mean zero. External delays move deadlines; replies outside a slot are never penalised. Fixed pay is never touched.',
    fields: [
      { name: 'defined', label: 'Plan written on', kind: 'date' }, { name: 'start', label: 'Period starts', kind: 'date' },
      { name: 'pool', label: 'Variable pool, in rupees', kind: 'text', placeholder: '10000' },
      { name: 'rule', label: 'When and how it is paid', kind: 'text', placeholder: 'With the next pay run after review' },
      { name: 'tasks', label: 'Tasks, one per line: key | title | weight % | evidence | deadline YYYY-MM-DD | reviewer | none or proportional | quality rule', kind: 'textarea',
        placeholder: 't1 | Monthly report | 60 | Report accepted | 2027-01-15 | HR lead | none | Meets the rubric\nt2 | Outreach | 40 | Logged contacts | 2027-01-20 | HR lead | proportional | Each contact verified' },
      { name: 'deliveries', label: 'Deliveries, one per line: key | delivered % | quality met yes/no | delivered on | external delay days | outside slot yes/no | accepted yes/no/pending', kind: 'textarea',
        placeholder: 't1 | 100 | yes | 2027-01-17 | 3 | no | yes' },
    ],
    run(input) {
      const tasks: IncentiveTask[] = rows(input, 'tasks').map((c, i) => {
        if (c.length !== 8) throw new InputError('Task line ' + (i + 1) + ' needs all eight parts.');
        return { key: c[0], title: c[1], weight: num(c[2], 'Task line ' + (i + 1) + ' weight')!, evidence: c[3], deadline: c[4], reviewer: c[5],
          partialCredit: /^prop/i.test(c[6]) ? 'proportional' : 'none', qualityRule: c[7] };
      });
      const plan = { definedOn: input.get('defined'), periodStart: input.get('start'), poolPaise: money(input.get('pool') || '0', 'The pool'), payoutRule: input.get('rule'), tasks };
      const problems = planProblems(plan);
      if (problems.length) return { lines: [{ label: 'The plan', value: 'Not complete', tone: 'warn' }], notes: problems };
      const deliveries: Delivery[] = rows(input, 'deliveries').map((c, i) => {
        if (c.length !== 7) throw new InputError('Delivery line ' + (i + 1) + ' needs all seven parts.');
        return { taskKey: c[0], deliveredPercent: num(c[1], 'Delivery line ' + (i + 1) + ' percent')!, qualityMet: YES.test(c[2]), deliveredOn: c[3] || null,
          externalDelayDays: num(c[4] || '0', 'Delivery line ' + (i + 1) + ' delay')!, offSlotResponse: YES.test(c[5]), reviewerAccepted: /^pend/i.test(c[6]) ? null : YES.test(c[6]) };
      });
      const p = incentivePayout(plan, deliveries);
      return {
        lines: [...p.perTask.map((t) => ({ label: t.key + ' (' + t.status + ')', value: rupees(t.paise), tone: (t.paise > 0 ? 'good' : undefined) as ToolLine['tone'] })), { label: 'Variable pay', value: rupees(p.totalPaise), tone: 'good' }],
        notes: [...p.perTask.map((t) => t.key + ': ' + t.reason), ...(p.remainderNote ? [p.remainderNote] : []), 'Fixed pay and pay for time worked are outside this calculation and are never reduced by it.'],
      };
    },
  },
  {
    key: 'contract', title: 'An independent contract', source: 'Recruitment specification: compensation',
    purpose: 'Checks that a genuine independent contract discloses each milestone\'s fee, how it is accepted, the revisions included and when it is settled.',
    fields: [
      { name: 'milestones', label: 'Milestones, one per line: name | fee in rupees | how it is accepted | revisions included | due YYYY-MM-DD', kind: 'textarea' },
      { name: 'settle', label: 'Paid within how many days of acceptance', kind: 'text' },
      { name: 'currency', label: 'Currency', kind: 'text', placeholder: 'INR' },
      { name: 'independent', label: 'The contractor controls their own hours and tools', kind: 'check' },
    ],
    run(input) {
      const ms: Milestone[] = rows(input, 'milestones').map((c, i) => {
        if (c.length !== 5) throw new InputError('Milestone line ' + (i + 1) + ' needs all five parts.');
        return { name: c[0], feePaise: money(c[1], 'Milestone line ' + (i + 1) + ' fee'), acceptanceCriteria: c[2], revisionsIncluded: num(c[3], 'Milestone line ' + (i + 1) + ' revisions', true), dueOn: c[4] || null };
      });
      const problems = contractProblems({ milestones: ms, settlementDays: num(input.get('settle'), 'Settlement days', true), currency: input.get('currency') || 'INR', controlsOwnHoursAndTools: input.has('independent') });
      return {
        lines: [...ms.map((m) => ({ label: m.name, value: rupees(m.feePaise) })), { label: 'Ready to offer', value: problems.length ? 'Not yet' : 'Yes', tone: problems.length ? 'warn' : 'good' }],
        notes: problems.length ? problems : ['Every milestone states its fee, acceptance, revisions and due date, and settlement is stated.'],
      };
    },
  },
  {
    key: 'competency', title: 'Skills against evidence', source: 'Recruitment specification: adaptive application, item 3',
    purpose: 'Matches each skill the role lists against what the candidate has shown. A missing skill produces a targeted question, never a rejection; an unverified one, a request for something to look at.',
    fields: [
      { name: 'skills', label: 'Skills the role lists, one per line', kind: 'textarea', placeholder: 'SQL\nData visualisation\nStakeholder communication' },
      { name: 'evidence', label: 'Evidence, one per line: resume, answer, portfolio, work-sample or reference | verified yes or no | what it says', kind: 'textarea',
        placeholder: 'resume | yes | Built SQL reports for a college fest\nanswer | no | Made data visualisation dashboards in a project' },
    ],
    run(input) {
      const sources = ['resume', 'answer', 'portfolio', 'work-sample', 'reference'];
      const ev: EvidenceItem[] = rows(input, 'evidence').map((c, i) => {
        if (c.length < 3 || !sources.includes(c[0].toLowerCase())) throw new InputError('Evidence line ' + (i + 1) + ' needs source | verified | text, with the source one of ' + sources.join(', ') + '.');
        return { id: String(i + 1), source: c[0].toLowerCase() as EvidenceItem['source'], verified: YES.test(c[1]), text: c.slice(2).join(' | ') };
      });
      const comps = competenciesFromSkills(lines(input, 'skills'));
      if (!comps.length) throw new InputError('List at least one skill.');
      const m = matchCompetencies(comps, ev);
      return {
        lines: m.map((x) => ({ label: x.label, value: x.status === 'verified' ? 'Verified' : x.status === 'claimed' ? 'Claimed, not yet verified' : 'No evidence yet', tone: x.status === 'verified' ? 'good' : 'warn' })),
        notes: [...m.filter((x) => x.followUp).map((x) => x.label + ': ' + x.followUp), 'Sorts evidence for a reviewer. It never ranks or rejects anybody.'],
      };
    },
  },
  {
    key: 'scenarios', title: 'Scenarios and rubrics for a role', source: 'Recruitment specification: adaptive application, item 3',
    purpose: 'Four questions on preparation, alternatives, a failed dependency and escalation, built from the role\'s own responsibilities, each with a four-point rubric written before anybody is scored. Procurement gets quotes, supplier checks and a failed delivery.',
    fields: [
      { name: 'title', label: 'Role title', kind: 'text', placeholder: 'HR Analytics Intern' },
      { name: 'dept', label: 'Department', kind: 'text', placeholder: 'People & Talent' },
      { name: 'resp', label: 'Responsibilities, one per line', kind: 'textarea' },
    ],
    run(input) {
      if (!input.get('title').trim()) throw new InputError('Give the role title.');
      const sc = scenariosFor({ title: input.get('title'), department: input.get('dept'), responsibilities: lines(input, 'resp') });
      return {
        lines: sc.map((s) => ({ label: s.lens[0].toUpperCase() + s.lens.slice(1), value: s.prompt })),
        notes: sc.flatMap((s) => [s.lens + ' rubric: ' + s.rubric.map((r) => r.score + ' ' + r.anchor).join(' '), s.lens + ' follow-ups: ' + s.followUps.join(' ')]),
      };
    },
  },
  {
    key: 'portfolio-request', title: 'A portfolio request before it is sent', source: 'Recruitment specification: adaptive application, item 4',
    purpose: 'Checks a request to see a candidate\'s work. A request for a password or any other credential is refused.',
    fields: [
      { name: 'item', label: 'The specific item', kind: 'text' },
      { name: 'reason', label: 'Why you need to see it', kind: 'text' },
      { name: 'mode', label: 'How it can be shared', kind: 'select', options: Object.entries(ACCESS_MODES).map(([value, label]) => ({ value, label })) },
      { name: 'deadline', label: 'Deadline', kind: 'date' },
      { name: 'message', label: 'The message to the candidate', kind: 'textarea' },
    ],
    run(input) {
      const p = requestProblems({ item: input.get('item'), reason: input.get('reason'), mode: input.get('mode'), deadline: input.get('deadline'), message: input.get('message') }, today());
      return { lines: [{ label: 'Ready to send', value: p.length ? 'Not yet' : 'Yes', tone: p.length ? 'warn' : 'good' }], notes: p.length ? p : ['The request names the item, the reason, a safe way to share it and a deadline.'] };
    },
  },
  {
    key: 'portfolio-status', title: 'Where a portfolio request stands', source: 'Recruitment specification: adaptive application, item 4',
    purpose: 'Reads a request\'s history and says what happens next. A link that does not open is a technical issue, never a rejection. A person may reject for missing mandatory evidence only after a correction chance and the deadline.',
    fields: [
      { name: 'item', label: 'The item', kind: 'text' },
      { name: 'mandatory', label: 'This evidence is mandatory for the role', kind: 'check' },
      { name: 'deadline', label: 'Deadline', kind: 'date' },
      { name: 'history', label: 'History, one per line: date | requested, returned, resubmitted, technical-issue, accepted or rejected | note | by', kind: 'textarea' },
    ],
    run(input) {
      const events: PortfolioEvent[] = ['requested', 'returned', 'resubmitted', 'technical-issue', 'accepted', 'rejected'];
      const history = rows(input, 'history').map((c, i) => {
        if (c.length < 2 || !events.includes(c[1] as PortfolioEvent) || Number.isNaN(Date.parse(c[0]))) throw new InputError('History line ' + (i + 1) + ' needs date | event, with the event one of ' + events.join(', ') + '.');
        return { at: c[0], event: c[1] as PortfolioEvent, note: c[2] || '', by: c[3] || '' };
      });
      if (Number.isNaN(Date.parse(input.get('deadline')))) throw new InputError('Give the deadline.');
      const s = portfolioStatus({ id: '1', item: input.get('item'), mandatory: input.has('mandatory'), deadline: input.get('deadline'), history }, today());
      return {
        lines: [
          { label: 'Now', value: s.state }, { label: 'A person may reject for it', value: s.humanMayReject ? 'Yes, with the reason recorded' : 'No', tone: s.humanMayReject ? 'warn' : 'good' },
          ...(s.remindOn ? [{ label: 'Remind the candidate on', value: s.remindOn }] : []),
        ],
        notes: [s.why],
      };
    },
  },
  {
    key: 'acknowledgements', title: 'What a candidate acknowledges', source: 'Recruitment specification: adaptive application, item 5',
    purpose: 'The separate, versioned statements a candidate ticks before submitting, each on its own, each starting unticked. The zero-incentive statement appears only where the role has variable pay.',
    fields: [{ name: 'variable', label: 'The role has variable pay', kind: 'check' }],
    run(input) {
      const topics = requiredTopics({ variablePay: input.has('variable') });
      return {
        lines: topics.map((t) => ({ label: ACK_TEXTS[t].label + ' (version ' + ACK_TEXTS[t].version + ')', value: ACK_TEXTS[t].text })),
        notes: ['Each is ticked on its own and stored with its version and the moment it was ticked. There is no single box that agrees to everything.'],
      };
    },
  },
];

export const TOOLS: readonly ToolSpec[] = TOOL_LIST.map(({ run: _run, ...spec }) => spec);

export function runTool(key: string, input: ToolInput): ToolResult {
  const tool = TOOL_LIST.find((t) => t.key === key);
  if (!tool) return { ok: false, lines: [], notes: [], error: 'That tool does not exist.' };
  try {
    const r = tool.run(input);
    return { ok: true, lines: r.lines, notes: r.notes, error: null };
  } catch (e: any) {
    return { ok: false, lines: [], notes: [], error: e instanceof InputError ? e.message : String(e?.message || 'This could not be calculated.') };
  }
}
