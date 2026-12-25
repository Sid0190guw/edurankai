// src/lib/hrms/workbench.ts — the HRMS engines as forms a person fills in.
//
// /admin/hr/operating-tools renders every tool in TOOLS as a form and, when one is submitted, shows
// what runTool() returns for it. The engines underneath (time, capacity, assessment, pay,
// accountability, hiring-analytics) reproduce the operating procedures' worked examples to the
// second and the paisa; this file only turns typed text into their inputs and their outputs into
// labelled lines.
//
// IT COMPUTES AND WRITES NOTHING. No tool stores a value, records a decision about anybody, changes
// pay or raises an event. Every result that touches conduct or money says so in its notes: the
// failure classifier is advice to a human reviewer, the escalation counter needs an approved window
// and triggers a review (never a sanction), and the pay tools are arithmetic checks, not payroll.
//
// Input problems come back as a sentence in `error`, never as an exception, so a typo shows the
// person what to fix rather than a blank card.
import { clock, responseTimes, formatDuration, checkTargets, DEFAULT_TARGETS, reconcileReplan, mergeIntervals, totalSeconds, type Priority, type WorkSegment } from './time';
import { planSlots, reviewerCapacity, pairPanelCapacity, panelEffort, panelProblems, weekTotals, type WeekBlock } from './capacity';
import { weightedSeniority, disagreements, SENIORITY_DIMENSIONS, type Rating } from './assessment';
import { checkAgainstBand, compaRatio, timePay, applyLedger, rupees, type BenchmarkSource, type LedgerLine, type LedgerKind } from './pay';
import { checkPreparation, classifyFailure, deadlineEscalation, activePlan, type RecordKind, type DeadlineFailure, type PlanStep } from './accountability';
import { rate, statusSplitFromMilestones, compareCohorts, waitSummary, FUNNEL, type Rate } from './hiring-analytics';

export type FieldKind = 'text' | 'number' | 'textarea' | 'select' | 'check' | 'date' | 'datetime';
export interface ToolField {
  name: string;
  label: string;
  kind: FieldKind;
  options?: { value: string; label: string }[];
  placeholder?: string;
  help?: string;
}
export interface ToolSpec { key: string; title: string; source: string; purpose: string; fields: ToolField[] }
export interface ToolLine { label: string; value: string; tone?: 'good' | 'warn' | 'bad' }
export interface ToolResult { ok: boolean; lines: ToolLine[]; notes: string[]; error: string | null }

/** A value read from the submitted form. `has` is for checkboxes. */
export interface ToolInput { get(name: string): string; has(name: string): boolean }

/** A mistake in what was typed, reported to the person as a sentence. */
class InputError extends Error {}

const PRIORITIES: { value: string; label: string }[] = (['critical', 'urgent', 'high', 'normal', 'routine'] as Priority[]).map((p) => ({
  value: p, label: p[0].toUpperCase() + p.slice(1) + ' (acknowledge ' + formatDuration(DEFAULT_TARGETS[p].acknowledge) + ', act ' + formatDuration(DEFAULT_TARGETS[p].act) + ')',
}));
const RATING_OPTIONS = [
  { value: '', label: 'Not rated' },
  { value: '1', label: '1 - bounded tasks with guidance' },
  { value: '2', label: '2 - owns routine work' },
  { value: '3', label: '3 - handles ambiguity' },
  { value: '4', label: '4 - sets direction' },
  { value: 'unverified', label: 'Unverified - needs a follow-up' },
];
const YES_NO = /^(y|yes|true|1)$/i;

// ── parsing helpers ──────────────────────────────────────────────────────────────────────────────

function time(input: ToolInput, name: string, label: string, optional = false): number | null {
  const v = input.get(name).trim();
  if (!v) { if (optional) return null; throw new InputError(label + ' is needed, as a time such as 09.00 or 12.03.20.'); }
  try { return clock(v); } catch { throw new InputError(label + ' "' + v + '" is not a time. Write it as 09.00 or 12.03.20.'); }
}
function count(input: ToolInput, name: string, label: string, opts: { optional?: boolean; allowZero?: boolean } = {}): number {
  const v = input.get(name).trim();
  if (!v) { if (opts.optional) return 0; throw new InputError(label + ' is needed.'); }
  if (!/^\d+$/.test(v)) throw new InputError(label + ' must be a whole number, not "' + v + '".');
  const n = Number(v);
  if (n === 0 && opts.allowZero === false) throw new InputError(label + ' must be more than zero.');
  return n;
}
function amount(v: string, label: string): number {
  const s = v.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new InputError(label + ' must be an amount such as 480 or 480.50, not "' + v.trim() + '".');
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}
function plainNumber(v: string, label: string): number {
  const s = v.trim().replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) throw new InputError(label + ' must be a number, not "' + v.trim() + '".');
  return Number(s);
}
/** Non-empty lines of a textarea, each split on "|". */
function rows(input: ToolInput, name: string): string[][] {
  return input.get(name).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split('|').map((c) => c.trim()));
}
const pct = (r: Rate) => (r.percent === null ? 'no eligible cases' : r.percent + '% (' + r.numerator + ' of ' + r.denominator + ')');

// ── the tools ────────────────────────────────────────────────────────────────────────────────────

interface Tool extends ToolSpec { run(input: ToolInput): Omit<ToolResult, 'ok' | 'error'> }

const TOOL_LIST: Tool[] = [
  {
    key: 'response', title: 'Response time', source: 'Procedures, Book 2 p. 4',
    purpose: 'Separates how long a request waited from how long the person took once their shift had started. A request that arrived before the shift is measured from shift start.',
    fields: [
      { name: 'received', label: 'Received at', kind: 'text', placeholder: '11.42.00' },
      { name: 'shift', label: 'Shift started at', kind: 'text', placeholder: '12.00.00' },
      { name: 'ack', label: 'Acknowledged at', kind: 'text', placeholder: '12.03.20' },
      { name: 'acted', label: 'First action at (optional)', kind: 'text', placeholder: '12.08.00' },
      { name: 'priority', label: 'Priority', kind: 'select', options: PRIORITIES },
    ],
    run(input) {
      const received = time(input, 'received', 'Received at')!, shift = time(input, 'shift', 'Shift started at')!, ack = time(input, 'ack', 'Acknowledged at')!;
      const acted = time(input, 'acted', 'First action at', true);
      if (ack < received) throw new InputError('Acknowledged at is earlier than Received at.');
      const priority = (PRIORITIES.some((p) => p.value === input.get('priority')) ? input.get('priority') : 'normal') as Priority;
      const r = responseTimes(received, ack, shift);
      const t = checkTargets(priority, { receivedAt: received, acknowledgedAt: ack, actedAt: acted, shiftStart: shift });
      const lines: ToolLine[] = [
        { label: 'Waited since it was received', value: formatDuration(r.elapsed) },
        { label: 'In-shift response', value: formatDuration(r.inShift) },
        { label: 'Acknowledgement target (' + formatDuration(DEFAULT_TARGETS[priority].acknowledge) + ')', value: t.metAcknowledge ? 'Met' : 'Not met', tone: t.metAcknowledge ? 'good' : 'warn' },
      ];
      if (t.metAct !== null) lines.push({ label: 'First-action target (' + formatDuration(DEFAULT_TARGETS[priority].act) + ')', value: t.metAct ? 'Met' : 'Not met', tone: t.metAct ? 'good' : 'warn' });
      return { lines, notes: [t.note, 'Targets are advisory defaults. A timestamp measures elapsed time, not the quality of the work.'] };
    },
  },
  {
    key: 'replan', title: 'A task paused for urgent cover', source: 'Procedures, Book 2 p. 17',
    purpose: 'Counts each interval once, keeps the original and the revised deadline side by side, and treats finishing by an approved revised deadline as on time.',
    fields: [
      { name: 'segments', label: 'Work intervals, one per line: task | start | end', kind: 'textarea', placeholder: 'onboarding | 14.30 | 14.45\ncoverage | 14.45 | 15.05\nonboarding | 15.05 | 15.50' },
      { name: 'task', label: 'The task being checked', kind: 'text', placeholder: 'onboarding' },
      { name: 'done', label: 'Finished at', kind: 'text', placeholder: '15.50' },
      { name: 'due', label: 'Original deadline', kind: 'text', placeholder: '15.30' },
      { name: 'revised', label: 'Revised deadline (optional)', kind: 'text', placeholder: '15.50' },
      { name: 'approver', label: 'Revision approved by (optional)', kind: 'text', placeholder: 'Duty lead' },
    ],
    run(input) {
      const segments: WorkSegment[] = rows(input, 'segments').map((c, i) => {
        if (c.length !== 3) throw new InputError('Interval line ' + (i + 1) + ' needs task | start | end.');
        let start: number, end: number;
        try { start = clock(c[1]); end = clock(c[2]); } catch { throw new InputError('Interval line ' + (i + 1) + ' has a time that is not a clock time.'); }
        if (end <= start) throw new InputError('Interval line ' + (i + 1) + ' ends before it starts.');
        return { task: c[0], start, end };
      });
      if (!segments.length) throw new InputError('Add at least one work interval.');
      const task = input.get('task').trim();
      if (!task) throw new InputError('Name the task being checked.');
      const approver = input.get('approver').trim() || null;
      const revised = time(input, 'revised', 'Revised deadline', true);
      const r = reconcileReplan(segments, task, time(input, 'done', 'Finished at')!, { original: time(input, 'due', 'Original deadline')!, revised, approvedBy: approver });
      const lines: ToolLine[] = Object.entries(r.byTask).map(([k, s]) => ({ label: 'Active time on ' + k, value: formatDuration(s) }));
      lines.push({ label: 'All active time, merged', value: formatDuration(r.active) });
      lines.push({ label: 'Deadline that applies', value: r.revisedDue !== null ? 'Revised, approved by ' + r.approvedBy : 'Original' });
      lines.push({ label: 'Missed deadline', value: r.missedDeadline ? 'Yes' : 'No', tone: r.missedDeadline ? 'warn' : 'good' });
      const notes = ['The original deadline stays on the record next to any revision.'];
      if (revised !== null && !approver) notes.push('A revised deadline with no approver does not move the deadline. Record who approved it.');
      if (!segments.some((s) => s.task === task)) notes.push('No interval is recorded against "' + task + '", so no deadline judgement is made.');
      return { lines, notes };
    },
  },
  {
    key: 'week', title: 'A recruiter week', source: 'Roles, Book 1 p. 5',
    purpose: 'Adds up a planned week by kind of work. Meetings are counted separately from practical work so that neither hides the other.',
    fields: [
      { name: 'blocks', label: 'Blocks, one per line: day | start | end | hiring, specialist, close or meeting', kind: 'textarea', placeholder: 'Mon | 09.00 | 12.00 | hiring\nMon | 13.00 | 17.00 | specialist\nFri | 16.00 | 17.00 | meeting' },
    ],
    run(input) {
      const kinds = ['hiring', 'specialist', 'close', 'meeting'];
      const blocks: WeekBlock[] = rows(input, 'blocks').map((c, i) => {
        if (c.length !== 4 || !kinds.includes(c[3].toLowerCase())) throw new InputError('Block line ' + (i + 1) + ' needs day | start | end | hiring, specialist, close or meeting.');
        if (![c[1], c[2]].every((t) => /^\d{1,2}[.:]\d{2}$/.test(t))) throw new InputError('Block line ' + (i + 1) + ': a planned week is in minutes, so write 09.00 rather than 09.00.30.');
        try { if (clock(c[2]) <= clock(c[1])) throw new Error(); } catch { throw new InputError('Block line ' + (i + 1) + ' needs a start before its end, as clock times.'); }
        return { day: c[0], start: c[1], end: c[2], kind: c[3].toLowerCase() as WeekBlock['kind'] };
      });
      if (!blocks.length) throw new InputError('Add at least one block.');
      const t = weekTotals(blocks);
      const h = (m: number) => formatDuration(m * 60);
      return {
        lines: [
          { label: 'Hiring work', value: h(t.hiring) }, { label: 'Specialist work', value: h(t.specialist) },
          { label: 'Close of week', value: h(t.close) }, { label: 'Practical work', value: h(t.practical) },
          { label: 'Meetings', value: h(t.meetings) }, { label: 'Total', value: h(t.total) },
        ],
        notes: ['A plan, not a timesheet. Hours actually worked come from the attendance record.'],
      };
    },
  },
  {
    key: 'panel', title: 'Interview panel effort', source: 'Procedures, Book 2 p. 5',
    purpose: 'Counts each panellist\'s minutes as their own. The panel total is a cost to the organisation and is never charged to one person.',
    fields: [
      { name: 'panel', label: 'Panellists, one per line: hr, expert or other | prepare | live | score | trained yes/no | conflicted yes/no', kind: 'textarea', placeholder: 'hr | 12 | 30 | 8 | yes | no\nexpert | 15 | 30 | 10 | yes | no' },
    ],
    run(input) {
      const list = rows(input, 'panel').map((c, i) => {
        if (c.length < 4) throw new InputError('Panellist line ' + (i + 1) + ' needs role | prepare | live | score.');
        const role = c[0].toLowerCase();
        if (!['hr', 'expert', 'other'].includes(role)) throw new InputError('Panellist line ' + (i + 1) + ': the role is hr, expert or other.');
        const n = (v: string, what: string) => { if (!/^\d+$/.test(v)) throw new InputError('Panellist line ' + (i + 1) + ': ' + what + ' minutes must be a whole number.'); return Number(v); };
        return { role: role as 'hr' | 'expert' | 'other', prepare: n(c[1], 'prepare'), live: n(c[2], 'live'), score: n(c[3], 'score'),
          trained: c[4] ? YES_NO.test(c[4]) : undefined, conflicted: c[5] ? YES_NO.test(c[5]) : false };
      });
      if (!list.length) throw new InputError('Add at least one panellist.');
      const e = panelEffort(list.map((p) => ({ role: p.role, prepare: p.prepare, live: p.live, score: p.score })));
      const lines: ToolLine[] = e.perPerson.map((p, i) => ({ label: 'Panellist ' + (i + 1) + ' (' + p.role + ')', value: p.minutes + ' minutes' + (p.overPreparation ? ', preparation over 15 minutes' : ''), tone: p.overPreparation ? 'warn' : undefined }));
      lines.push({ label: 'Organisation cost', value: e.total + ' person-minutes' });
      const problems = panelProblems(list);
      lines.push({ label: 'Panel composition', value: problems.length ? problems.length + ' problem(s)' : 'Meets the standard', tone: problems.length ? 'warn' : 'good' });
      return { lines, notes: [...problems, 'Each panellist\'s minutes go on their own record; the total never does.'] };
    },
  },
  {
    key: 'slots', title: 'Interview slots in the time available', source: 'Procedures, Book 2 p. 19',
    purpose: 'Whole slots only. Interviews that do not fit go back to workforce planning; a half-prepared interview is not an interview.',
    fields: [
      { name: 'count', label: 'Interviews to schedule', kind: 'number', placeholder: '7' },
      { name: 'prepare', label: 'Preparation minutes each', kind: 'number', placeholder: '15' },
      { name: 'live', label: 'Live minutes each', kind: 'number', placeholder: '30' },
      { name: 'score', label: 'Scoring minutes each', kind: 'number', placeholder: '10' },
      { name: 'available', label: 'Qualified minutes available', kind: 'number', placeholder: '240' },
    ],
    run(input) {
      const p = planSlots({ count: count(input, 'count', 'Interviews to schedule'), prepare: count(input, 'prepare', 'Preparation minutes'),
        live: count(input, 'live', 'Live minutes', { allowZero: false }), score: count(input, 'score', 'Scoring minutes'), available: count(input, 'available', 'Minutes available') });
      return {
        lines: [
          { label: 'One slot', value: p.slotMinutes + ' minutes' }, { label: 'Minutes needed for all', value: String(p.needed) },
          { label: 'Complete slots that fit', value: String(p.complete), tone: 'good' },
          { label: 'Outstanding', value: String(p.outstanding), tone: p.outstanding ? 'warn' : 'good' },
          { label: 'Minutes left unused', value: String(p.unusedMinutes) },
        ],
        notes: p.outstanding ? ['Return the ' + p.outstanding + ' outstanding interview(s) to workforce planning with this calculation, rather than shortening any slot.'] : [],
      };
    },
  },
  {
    key: 'reviewers', title: 'Reviewer capacity', source: 'Roles, Book 1 p. 45',
    purpose: 'How many interviews the available reviewers can cover alone, and how many when every interview needs a pair at the same time.',
    fields: [
      { name: 'reviewers', label: 'Reviewers available', kind: 'number', placeholder: '2' },
      { name: 'minutes', label: 'Minutes each reviewer has', kind: 'number', placeholder: '120' },
      { name: 'interview', label: 'Interview minutes', kind: 'number', placeholder: '25' },
      { name: 'notes', label: 'Note-writing minutes', kind: 'number', placeholder: '5' },
      { name: 'demand', label: 'Interviews needed', kind: 'number', placeholder: '10' },
    ],
    run(input) {
      const reviewers = count(input, 'reviewers', 'Reviewers available'), minutes = count(input, 'minutes', 'Minutes each');
      const interview = count(input, 'interview', 'Interview minutes', { allowZero: false }), notes = count(input, 'notes', 'Note-writing minutes');
      const c = reviewerCapacity({ reviewers, minutesEach: minutes, interview, notes, demand: count(input, 'demand', 'Interviews needed') });
      const pairs = pairPanelCapacity({ minutesByReviewer: Array.from({ length: reviewers }, () => minutes), interview, notes });
      return {
        lines: [
          { label: 'Interviews per reviewer', value: String(c.perReviewer) }, { label: 'Capacity, single reviewer', value: String(c.capacity) },
          { label: 'Uncovered', value: String(c.uncovered), tone: c.uncovered ? 'warn' : 'good' },
          { label: 'Qualified minutes short', value: String(c.shortfallMinutes) },
          { label: 'Capacity when each interview needs a pair', value: String(pairs) },
        ],
        notes: ['A shortfall is a planning fact for the hiring lead, not a reason to shorten interviews.'],
      };
    },
  },
  {
    key: 'seniority', title: 'Evidence-weighted seniority', source: 'Procedures, Book 2 pp. 6-7',
    purpose: 'Nine weighted dimensions out of 4. An unverified essential dimension makes the result incomplete instead of lower. Two reviewers two or more points apart go back to the evidence.',
    fields: [
      ...SENIORITY_DIMENSIONS.map((d) => ({ name: 'a_' + d.key, label: 'Reviewer A: ' + d.label + ' (' + d.weight + '%' + (d.essential ? ', essential' : '') + ')', kind: 'select' as const, options: RATING_OPTIONS })),
      ...SENIORITY_DIMENSIONS.map((d) => ({ name: 'b_' + d.key, label: 'Reviewer B (optional): ' + d.label, kind: 'select' as const, options: RATING_OPTIONS })),
    ],
    run(input) {
      const read = (prefix: string) => {
        const out: Record<string, Rating> = {};
        for (const d of SENIORITY_DIMENSIONS) {
          const v = input.get(prefix + d.key);
          if (v === 'unverified') out[d.key] = 'unverified';
          else if (/^[1-4]$/.test(v)) out[d.key] = Number(v) as Rating;
        }
        return out;
      };
      const a = read('a_'), b = read('b_');
      if (!Object.keys(a).length) throw new InputError('Rate at least reviewer A.');
      const show = (who: string, r: Record<string, Rating>): ToolLine => {
        const w = weightedSeniority(r);
        return w.complete ? { label: who, value: w.scoreText + ' out of 4', tone: 'good' } : { label: who, value: 'Incomplete: ' + w.reason, tone: 'warn' };
      };
      const lines = [show('Reviewer A', a)];
      const notes = ['A calibration aid for the panel. It does not replace the hiring manager\'s documented level decision.'];
      if (Object.keys(b).length) {
        lines.push(show('Reviewer B', b));
        const apart = disagreements(a, b).map((k) => SENIORITY_DIMENSIONS.find((d) => d.key === k)!.label);
        lines.push({ label: 'Two or more points apart', value: apart.length ? apart.join(', ') : 'None', tone: apart.length ? 'warn' : 'good' });
        if (apart.length) notes.push('Revisit the evidence on each listed dimension: find the conflicting observation, ask one targeted follow-up, or bring in an independent reviewer. Do not average the two away.');
      }
      return { lines, notes };
    },
  },
  {
    key: 'band', title: 'A proposal against a pay benchmark', source: 'Procedures, Book 2 p. 8',
    purpose: 'Builds the middle half from at least three linked, dated sources in one currency and period, and says when a proposal needs a reviewed reason.',
    fields: [
      { name: 'sources', label: 'Sources, one per line: link | observed on (YYYY-MM-DD) | currency | hour, day, month or year | value', kind: 'textarea', placeholder: 'https://example.org/survey-a | 2026-10-01 | INR | hour | 400\nhttps://example.org/survey-b | 2026-10-01 | INR | hour | 450\nhttps://example.org/survey-c | 2026-10-01 | INR | hour | 500' },
      { name: 'proposal', label: 'Proposed figure, same currency and period', kind: 'text', placeholder: '380' },
      { name: 'today', label: 'Checked on', kind: 'date' },
    ],
    run(input) {
      const sources: BenchmarkSource[] = rows(input, 'sources').map((c, i) => {
        if (c.length !== 5) throw new InputError('Source line ' + (i + 1) + ' needs link | date | currency | period | value.');
        if (Number.isNaN(Date.parse(c[1]))) throw new InputError('Source line ' + (i + 1) + ' has no valid observed date.');
        const period = c[3].toLowerCase();
        if (!['hour', 'day', 'month', 'year'].includes(period)) throw new InputError('Source line ' + (i + 1) + ': the period is hour, day, month or year.');
        return { url: c[0], observedOn: c[1], currency: c[2].toUpperCase(), period: period as BenchmarkSource['period'], sampleSize: null, confidence: 'medium', value: plainNumber(c[4], 'Source line ' + (i + 1) + ' value') };
      });
      const proposal = plainNumber(input.get('proposal'), 'The proposed figure');
      const today = input.get('today').trim() || new Date().toISOString().slice(0, 10);
      const c = checkAgainstBand(proposal, sources, today);
      const where = c.belowRange ? 'Below the middle half' : c.aboveRange ? 'Above the middle half' : 'Inside the middle half';
      return {
        lines: [
          { label: 'Lower quartile', value: String(c.q1) }, { label: 'Median', value: String(c.median) }, { label: 'Upper quartile', value: String(c.q3) },
          { label: 'Proposal', value: where, tone: c.belowRange || c.aboveRange ? 'warn' : 'good' },
          { label: 'Compa-ratio to the median', value: c.median > 0 ? compaRatio(proposal, c.median).toFixed(2) : 'not defined' },
          { label: 'Stale sources (over a year old)', value: c.stale.length ? String(c.stale.length) : 'None', tone: c.stale.length ? 'warn' : 'good' },
          { label: 'Needs a reviewed reason', value: c.needsReview ? 'Yes' : 'No', tone: c.needsReview ? 'warn' : 'good' },
        ],
        notes: ['Normalise every source to the same currency, period and hours before entering it. A benchmark informs a decision; it does not set anybody\'s pay.'],
      };
    },
  },
  {
    key: 'timepay', title: 'Time pay to the paisa', source: 'Procedures, Book 2 p. 9',
    purpose: 'Merges overlapping intervals so no second is paid twice, then multiplies exactly. A product that is not a whole paisa is reported, not rounded away.',
    fields: [
      { name: 'intervals', label: 'Worked intervals, one per line: start | end', kind: 'textarea', placeholder: '09.00 | 10.15.30\n10.30 | 11.14.30' },
      { name: 'rate', label: 'Rate per hour, in rupees', kind: 'text', placeholder: '480' },
    ],
    run(input) {
      const intervals = rows(input, 'intervals').map((c, i) => {
        if (c.length !== 2) throw new InputError('Interval line ' + (i + 1) + ' needs start | end.');
        let start: number, end: number;
        try { start = clock(c[0]); end = clock(c[1]); } catch { throw new InputError('Interval line ' + (i + 1) + ' has a time that is not a clock time.'); }
        if (end <= start) throw new InputError('Interval line ' + (i + 1) + ' ends before it starts.');
        return { start, end };
      });
      if (!intervals.length) throw new InputError('Add at least one interval.');
      const merged = mergeIntervals(intervals);
      const seconds = totalSeconds(merged);
      const t = timePay(seconds, amount(input.get('rate'), 'The rate'));
      return {
        lines: [
          { label: 'Worked time, overlaps merged', value: formatDuration(seconds) + ' (' + seconds.toLocaleString('en-IN') + ' seconds)' },
          { label: 'Time pay', value: rupees(t.paise), tone: 'good' },
          { label: 'Exact to the paisa', value: t.exact ? 'Yes' : 'No: a fraction of a paisa remains', tone: t.exact ? 'good' : 'warn' },
        ],
        notes: [
          ...(merged.length < intervals.length ? ['Overlapping intervals were merged, so the overlap is counted once.'] : []),
          ...(t.exact ? [] : ['The signed terms decide how the remaining fraction is treated; this check does not round it.']),
          'An arithmetic check, not payroll. Live pay needs validated terms and professional sign-off.',
        ],
      };
    },
  },
  {
    key: 'ledger', title: 'Separate pay ledgers', source: 'Procedures, Book 2 pp. 9-10',
    purpose: 'Keeps time pay, awards and wellbeing reimbursements apart, and refuses a second award for the same achievement.',
    fields: [
      { name: 'lines', label: 'Lines, one per line: time, award or wellbeing | basis | category | amount in rupees', kind: 'textarea', placeholder: 'time | intervals 1-2 | time | 960\naward | T7 | delivery | 300\naward | T7 | delivery | 300\nwellbeing | receipt 1 | allowance | 150' },
    ],
    run(input) {
      const lines: LedgerLine[] = rows(input, 'lines').map((c, i) => {
        if (c.length !== 4) throw new InputError('Ledger line ' + (i + 1) + ' needs kind | basis | category | amount.');
        const kind = c[0].toLowerCase();
        if (!['time', 'award', 'wellbeing'].includes(kind)) throw new InputError('Ledger line ' + (i + 1) + ': the kind is time, award or wellbeing.');
        if (!c[1]) throw new InputError('Ledger line ' + (i + 1) + ' needs a basis: the achievement, receipt or interval it pays for.');
        return { kind: kind as LedgerKind, worker: 'this person', period: 'this period', basis: c[1], category: c[2] || kind, paise: amount(c[3], 'Ledger line ' + (i + 1) + ' amount') };
      });
      if (!lines.length) throw new InputError('Add at least one ledger line.');
      const r = applyLedger(lines);
      return {
        lines: [
          { label: 'Time pay', value: rupees(r.totals.time) }, { label: 'Awards', value: rupees(r.totals.award) },
          { label: 'Wellbeing reimbursements', value: rupees(r.totals.wellbeing) },
          { label: 'Refused as a second payment for the same basis', value: r.duplicates.length ? r.duplicates.map((d) => d.basis).join(', ') : 'None', tone: r.duplicates.length ? 'warn' : 'good' },
          { label: 'Combined', value: rupees(r.combined), tone: 'good' },
        ],
        notes: ['Nothing here reduces a time line: earned pay is never cancelled by a later review.'],
      };
    },
  },
  {
    key: 'preparation', title: 'Before asking for a decision', source: 'Procedures, Book 2 pp. 23-25',
    purpose: 'Checks a proposal, decision request or blocker report for what the decider needs. An urgent report is never held back: what is missing is completed afterwards.',
    fields: [
      { name: 'kind', label: 'What this is', kind: 'select', options: [
        { value: 'decision-request', label: 'A decision request' }, { value: 'strategy-proposal', label: 'A strategy proposal' },
        { value: 'blocker', label: 'A blocker report' }, { value: 'urgent-report', label: 'An urgent report' }] },
      { name: 'decision', label: 'Outcome sought, who asked, by when, who decides', kind: 'textarea' },
      { name: 'evidence', label: 'What was checked and who was consulted (one per line)', kind: 'textarea' },
      { name: 'attempts', label: 'Safe actions already tried (one per line)', kind: 'textarea' },
      { name: 'constraints', label: 'Constraints', kind: 'text' },
      { name: 'alternatives', label: 'Alternatives (one per line)', kind: 'textarea' },
      { name: 'nosafe', label: 'Or: why no safe alternative exists', kind: 'text' },
      { name: 'fallback', label: 'Plan B', kind: 'text' },
      { name: 'trigger', label: 'What triggers Plan B', kind: 'text' },
      { name: 'second', label: 'Plan C, if Plan B fails', kind: 'text' },
      { name: 'owner', label: 'Who owns the next step', kind: 'text' },
      { name: 'next', label: 'Next update at', kind: 'datetime' },
    ],
    run(input) {
      const list = (n: string) => input.get(n).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const kinds: RecordKind[] = ['decision-request', 'strategy-proposal', 'blocker', 'urgent-report'];
      const kind = (kinds as string[]).includes(input.get('kind')) ? input.get('kind') as RecordKind : 'decision-request';
      const r = checkPreparation({
        kind, decision: input.get('decision'), evidence: list('evidence'), attempts: list('attempts'), constraints: input.get('constraints'),
        alternatives: list('alternatives'), noSafeAlternativeReason: input.get('nosafe'), fallback: input.get('fallback'),
        fallbackTrigger: input.get('trigger'), secondFallback: input.get('second'), nextOwner: input.get('owner'), nextUpdateAt: input.get('next'),
      });
      return {
        lines: [{ label: 'Ready to go forward', value: r.accepted ? 'Yes' : 'Not yet', tone: r.accepted ? 'good' : 'warn' }],
        notes: [
          ...r.missing,
          ...(r.completeAfterwards.length ? ['Send the urgent report now. Complete afterwards: ' + r.completeAfterwards.join(' ')] : []),
          'These are corrections to the record, not a judgement of the person.',
        ],
      };
    },
  },
  {
    key: 'failure', title: 'After something went wrong', source: 'Procedures, Book 2 pp. 23-25',
    purpose: 'Separates a genuine blocker from an avoidable failure, for a human reviewer. It never issues a warning, a rating or a pay change.',
    fields: [
      { name: 'instructions', label: 'They had clear instructions', kind: 'check' },
      { name: 'access', label: 'They had the access they needed', kind: 'check' },
      { name: 'capacity', label: 'They had reasonable capacity', kind: 'check' },
      { name: 'authority', label: 'They had the authority to act', kind: 'check' },
      { name: 'external', label: 'Something outside their control intervened', kind: 'check' },
      { name: 'reported', label: 'They reported the problem, with evidence, before the deadline', kind: 'check' },
      { name: 'unmet', label: 'The preparation requirement was actually unmet', kind: 'check' },
    ],
    run(input) {
      const f = classifyFailure({
        hadInstructions: input.has('instructions'), hadAccess: input.has('access'), hadCapacity: input.has('capacity'), hadAuthority: input.has('authority'),
        externalCause: input.has('external'), reportedInTime: input.has('reported'), preparationUnmet: input.has('unmet'),
      });
      const word = { 'genuine-blocker': 'A genuine blocker', 'avoidable-failure': 'Possibly avoidable', 'needs-explanation': 'Needs the person\'s explanation' }[f.finding];
      return { lines: [{ label: 'For the reviewer', value: word, tone: f.finding === 'genuine-blocker' ? 'good' : 'warn' }], notes: [f.reviewerNote] };
    },
  },
  {
    key: 'escalation', title: 'Repeated missed deadlines', source: 'Procedures, Book 2 p. 25',
    purpose: 'Counts verified, unjustified deadline failures inside an approved window. Related events count once; preparation gaps are not deadline failures. The fourth triggers a review, never a sanction.',
    fields: [
      { name: 'failures', label: 'Failures, one per line: reference | date (YYYY-MM-DD) | verified yes/no | unjustified yes/no | deadline or preparation-gap | related reference (optional)', kind: 'textarea' },
      { name: 'from', label: 'Window from', kind: 'date' },
      { name: 'to', label: 'Window to', kind: 'date' },
      { name: 'approver', label: 'Window approved by', kind: 'text' },
    ],
    run(input) {
      const failures: DeadlineFailure[] = rows(input, 'failures').map((c, i) => {
        if (c.length < 5) throw new InputError('Failure line ' + (i + 1) + ' needs reference | date | verified | unjustified | kind.');
        if (Number.isNaN(Date.parse(c[1]))) throw new InputError('Failure line ' + (i + 1) + ' has no valid date.');
        const kind = c[4].toLowerCase();
        if (kind !== 'deadline' && kind !== 'preparation-gap') throw new InputError('Failure line ' + (i + 1) + ': the kind is deadline or preparation-gap.');
        return { id: c[0], at: c[1] + 'T12:00:00Z', verified: YES_NO.test(c[2]), unjustified: YES_NO.test(c[3]), kind, relatedTo: c[5] || null };
      });
      const from = input.get('from').trim(), to = input.get('to').trim(), approver = input.get('approver').trim();
      const window = from && to ? { from: from + 'T00:00:00Z', to: to + 'T23:59:59Z', approvedBy: approver || null } : null;
      const r = deadlineEscalation(failures, window);
      return {
        lines: [
          { label: 'Counted', value: String(r.counted) },
          { label: 'Management review due', value: r.managementReview ? 'Yes' : 'No', tone: r.managementReview ? 'warn' : 'good' },
        ],
        notes: [r.reason],
      };
    },
  },
  {
    key: 'ladder', title: 'Which plan is active', source: 'Procedures, Book 2 p. 24',
    purpose: 'Plan A until its confirmation time, Plan B until its own, then Plan C. A plan that succeeded stops the ladder.',
    fields: [
      { name: 'a', label: 'Plan A confirmation by', kind: 'text', placeholder: '15.00' },
      { name: 'b', label: 'Plan B confirmation by', kind: 'text', placeholder: '15.10' },
      { name: 'now', label: 'Time now', kind: 'text', placeholder: '15.05' },
      { name: 'done', label: 'A plan already succeeded', kind: 'select', options: [{ value: '', label: 'None yet' }, { value: 'A', label: 'Plan A' }, { value: 'B', label: 'Plan B' }, { value: 'C', label: 'Plan C' }] },
    ],
    run(input) {
      const steps: PlanStep[] = [
        { name: 'A', deadline: time(input, 'a', 'Plan A confirmation')!, action: 'Plan A' },
        { name: 'B', deadline: time(input, 'b', 'Plan B confirmation')!, action: 'Plan B' },
        { name: 'C', deadline: null, action: 'Plan C' },
      ];
      if (steps[1].deadline! <= steps[0].deadline!) throw new InputError('Plan B\'s confirmation time must come after Plan A\'s.');
      const done = ['A', 'B', 'C'].includes(input.get('done')) ? input.get('done') as 'A' | 'B' | 'C' : null;
      const p = activePlan(steps, time(input, 'now', 'Time now')!, done);
      return { lines: [{ label: 'Active', value: p === 'done' ? 'None: a plan succeeded' : 'Plan ' + p, tone: 'good' }], notes: [] };
    },
  },
  {
    key: 'funnel', title: 'Hiring funnel', source: 'Roles, Book 1 pp. 43-44',
    purpose: 'Conversion between stages with each rate\'s numerator and denominator, and where everybody currently is when nobody skipped a stage.',
    fields: FUNNEL.map((s) => ({ name: s, label: 'Reached ' + s, kind: 'number' as const })),
    run(input) {
      const m = FUNNEL.map((s) => count(input, s, 'Reached ' + s));
      const lines: ToolLine[] = [];
      for (let i = 1; i < FUNNEL.length; i++) lines.push({ label: FUNNEL[i - 1] + ' to ' + FUNNEL[i], value: pct(rate(m[i], m[i - 1])) });
      lines.push({ label: 'Received to joined', value: pct(rate(m[m.length - 1], m[0])) });
      const notes: string[] = ['A rate with no eligible cases is shown as such, never as 0%.'];
      try {
        const split = statusSplitFromMilestones(m);
        lines.push({ label: 'Where everybody is now', value: FUNNEL.map((s, i) => s + ' ' + split[i]).join(', ') });
      } catch {
        notes.push('The counts rise somewhere down the funnel, so a current split cannot be derived from them. Use dated stage events instead.');
      }
      return { lines, notes };
    },
  },
  {
    key: 'cohorts', title: 'Two cohorts compared', source: 'Roles, Book 1 p. 45',
    purpose: 'Compares screening and interview conversion in percentage points, keeping each rate\'s own counts visible.',
    fields: [
      { name: 'a_apps', label: 'Cohort A applications', kind: 'number' }, { name: 'a_screened', label: 'Cohort A screened', kind: 'number' },
      { name: 'a_interviewed', label: 'Cohort A interviewed', kind: 'number' }, { name: 'b_apps', label: 'Cohort B applications', kind: 'number' },
      { name: 'b_screened', label: 'Cohort B screened', kind: 'number' }, { name: 'b_interviewed', label: 'Cohort B interviewed', kind: 'number' },
    ],
    run(input) {
      const c = compareCohorts(
        { applications: count(input, 'a_apps', 'Cohort A applications'), screened: count(input, 'a_screened', 'Cohort A screened'), interviewed: count(input, 'a_interviewed', 'Cohort A interviewed') },
        { applications: count(input, 'b_apps', 'Cohort B applications'), screened: count(input, 'b_screened', 'Cohort B screened'), interviewed: count(input, 'b_interviewed', 'Cohort B interviewed') },
      );
      const pp = (v: number | null) => (v === null ? 'not comparable' : (v > 0 ? '+' : '') + v + ' points');
      return {
        lines: [
          { label: 'Screened, A then B', value: pct(c.screenA) + '; ' + pct(c.screenB) }, { label: 'Screening change', value: pp(c.screenChangePoints) },
          { label: 'Interviewed, A then B', value: pct(c.interviewA) + '; ' + pct(c.interviewB) }, { label: 'Interview change', value: pp(c.interviewChangePoints) },
        ],
        notes: ['A change between cohorts is a question to investigate, not a finding about any reviewer.'],
      };
    },
  },
  {
    key: 'waits', title: 'Waiting times', source: 'Roles, Book 1 p. 46',
    purpose: 'Mean and median side by side: one long wait moves the mean and not the median.',
    fields: [{ name: 'days', label: 'Waits in days, separated by commas', kind: 'text', placeholder: '1, 2, 2, 3, 12' }],
    run(input) {
      const days = input.get('days').split(/[,\s]+/).map((s) => s.trim()).filter(Boolean).map((s) => plainNumber(s, 'Each wait'));
      if (!days.length) throw new InputError('Enter at least one wait.');
      const w = waitSummary(days);
      const r = (n: number) => String(Math.round(n * 100) / 100);
      return { lines: [{ label: 'Mean', value: r(w.mean) + ' days' }, { label: 'Median', value: r(w.median) + ' days' }], notes: w.mean > w.median * 1.5 ? ['The mean sits well above the median: a few long waits are pulling it. Look at those cases individually.'] : [] };
    },
  },
];

/** The tools, in the order the page shows them, without their runners. */
export const TOOLS: readonly ToolSpec[] = TOOL_LIST.map(({ run: _run, ...spec }) => spec);

/** Run one tool on submitted values. Never throws: a problem comes back as `error`. */
export function runTool(key: string, input: ToolInput): ToolResult {
  const tool = TOOL_LIST.find((t) => t.key === key);
  if (!tool) return { ok: false, lines: [], notes: [], error: 'That tool does not exist.' };
  try {
    const r = tool.run(input);
    return { ok: true, lines: r.lines, notes: r.notes, error: null };
  } catch (e: any) {
    // InputError and the engines' own refusals are both written for the person filling the form.
    return { ok: false, lines: [], notes: [], error: e instanceof InputError ? e.message : String(e?.message || 'This could not be calculated.') };
  }
}

/** A ToolInput over a FormData or a plain map, for the page and for tests. */
export function toolInput(source: FormData | Record<string, string>): ToolInput {
  if (typeof (source as FormData).get === 'function') {
    const fd = source as FormData;
    return { get: (n) => String(fd.get(n) ?? ''), has: (n) => fd.has(n) };
  }
  const map = source as Record<string, string>;
  return { get: (n) => String(map[n] ?? ''), has: (n) => n in map };
}

/** One request to a tools page: which tool was submitted, what it returned and the values as typed. */
export interface ToolPost { activeKey: string; result: ToolResult | null; submitted: Map<string, string> }

/**
 * Read a tools page's request and run the submitted tool. A GET is the empty state. Never throws: a
 * body that cannot be read comes back as a result with an error and no active tool, which the bench
 * shows above the cards (otherwise it would belong to no card and nobody would see it).
 */
export async function readToolPost(request: Request, run: (key: string, input: ToolInput) => ToolResult, tag: string): Promise<ToolPost> {
  const submitted = new Map<string, string>();
  if (request.method !== 'POST') return { activeKey: '', result: null, submitted };
  try {
    const fd = await request.formData();
    for (const [k, v] of fd.entries()) if (typeof v === 'string') submitted.set(k, v);
    const activeKey = String(fd.get('tool') || '');
    return { activeKey, result: run(activeKey, toolInput(fd)), submitted };
  } catch (e: any) {
    console.error('[' + tag + '] form read', e?.cause?.message || e?.message);
    return { activeKey: '', result: { ok: false, lines: [], notes: [], error: 'The form could not be read. Submit it again.' }, submitted };
  }
}
