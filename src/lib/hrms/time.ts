// src/lib/hrms/time.ts — time to the second, counted once per worker.
//
// The rules come from the operating procedures (Book 2, pp. 4, 9 and 17):
//   - record received, acknowledged, started, paused, resumed and submitted separately;
//   - distinguish queue delay, in-shift response, actual work and external waiting;
//   - merge overlapping records for the same person and classify each interval once;
//   - never round away earned seconds;
//   - a timestamp measures elapsed time, not the quality of work.
//
// Everything here is pure. Times are seconds since midnight in one agreed time zone (IST in the
// procedures); a caller converting from Date objects does that once, at the edge.

export const SECONDS_PER_MINUTE = 60;

/** "09.00", "10.15.30", "12:03:20" or "9:00" to seconds since midnight. Throws on anything else. */
export function clock(t: string): number {
  const m = /^(\d{1,2})[.:](\d{2})(?:[.:](\d{2}))?$/.exec(String(t).trim());
  if (!m) throw new Error('Not a clock time: ' + t);
  const [h, mi, s] = [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
  if (h > 23 || mi > 59 || s > 59) throw new Error('Not a clock time: ' + t);
  return h * 3600 + mi * 60 + s;
}

export interface Interval { start: number; end: number }

/** Overlapping or touching intervals for ONE worker, merged so no second is counted twice. */
export function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = list.filter((i) => i.end > i.start).map((i) => ({ ...i })).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push(i);
  }
  return out;
}

export function totalSeconds(list: Interval[]): number {
  return mergeIntervals(list).reduce((n, i) => n + (i.end - i.start), 0);
}

/**
 * The two different numbers a response produces (Book 2 p. 4).
 *
 * A request arriving before the shift starts waits in a queue that is nobody's fault. `elapsed` is
 * the whole wait; `inShift` counts only the part after the worker's shift began. Neither is time
 * spent doing the task.
 */
export function responseTimes(receivedAt: number, acknowledgedAt: number, shiftStart: number): { elapsed: number; inShift: number } {
  if (acknowledgedAt < receivedAt) throw new Error('Acknowledged before it was received.');
  return { elapsed: acknowledgedAt - receivedAt, inShift: Math.max(0, acknowledgedAt - Math.max(receivedAt, shiftStart)) };
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const parts: string[] = [];
  if (h) parts.push(h + 'h');
  if (m || (h && r)) parts.push(m + 'm');
  if (r || !parts.length) parts.push(r + 's');
  return parts.join(' ');
}

// ── response targets ─────────────────────────────────────────────────────────────────────────────

export type Priority = 'critical' | 'urgent' | 'high' | 'normal' | 'routine';

/**
 * Default acknowledgement and first-action targets, in seconds. CONFIGURABLE and ADVISORY: a target
 * that is missed raises a flag for a person to look at. Nothing here produces a penalty, a rating or
 * a pay change, and a request that arrived outside the worker's shift is measured from shift start.
 */
export const DEFAULT_TARGETS: Readonly<Record<Priority, { acknowledge: number; act: number }>> = Object.freeze({
  critical: { acknowledge: 30, act: 2 * 60 },
  urgent: { acknowledge: 2 * 60, act: 5 * 60 },
  high: { acknowledge: 5 * 60, act: 15 * 60 },
  normal: { acknowledge: 10 * 60, act: 30 * 60 },
  routine: { acknowledge: 15 * 60, act: 60 * 60 },
});

export interface TargetCheck { metAcknowledge: boolean; metAct: boolean | null; note: string }

/** Compare in-shift response against a target. Advisory only: it returns a note, never a consequence. */
export function checkTargets(
  priority: Priority,
  times: { receivedAt: number; acknowledgedAt: number; actedAt?: number | null; shiftStart: number },
  targets: Readonly<Record<Priority, { acknowledge: number; act: number }>> = DEFAULT_TARGETS,
): TargetCheck {
  const t = targets[priority];
  const { inShift } = responseTimes(times.receivedAt, times.acknowledgedAt, times.shiftStart);
  const metAcknowledge = inShift <= t.acknowledge;
  let metAct: boolean | null = null;
  if (times.actedAt != null) metAct = Math.max(0, times.actedAt - Math.max(times.receivedAt, times.shiftStart)) <= t.act;
  const note = metAcknowledge && metAct !== false
    ? 'Within the advisory target.'
    : 'Outside the advisory target. For a person to review with the context; no penalty follows from this.';
  return { metAcknowledge, metAct, note };
}

// ── a replanned task ─────────────────────────────────────────────────────────────────────────────

export interface WorkSegment { task: string; start: number; end: number }

export interface ReplanResult {
  /** Active seconds per task, each interval counted once for this worker. */
  byTask: Record<string, number>;
  /** All active seconds, merged across tasks. */
  active: number;
  originalDue: number;
  revisedDue: number | null;
  approvedBy: string | null;
  /** A revised deadline approved before the original passed is not a missed deadline. */
  missedDeadline: boolean;
}

/**
 * Reconcile a task that was paused for urgent cover and resumed (Book 2 p. 17).
 *
 * The original deadline, the revised one and who approved it all stay visible. When the revision
 * was approved, finishing by the revised time is not a missed deadline, and no event is raised.
 */
export function reconcileReplan(
  segments: WorkSegment[],
  task: string,
  completedAt: number,
  deadline: { original: number; revised?: number | null; approvedBy?: string | null },
): ReplanResult {
  const byTask: Record<string, number> = {};
  const tasks = Array.from(new Set(segments.map((s) => s.task)));
  for (const k of tasks) byTask[k] = totalSeconds(segments.filter((s) => s.task === k));
  const active = totalSeconds(segments);
  const revised = deadline.revised != null && deadline.approvedBy ? deadline.revised : null;
  const effectiveDue = revised ?? deadline.original;
  return {
    byTask, active, originalDue: deadline.original, revisedDue: revised, approvedBy: revised != null ? deadline.approvedBy! : null,
    missedDeadline: segments.some((s) => s.task === task) ? completedAt > effectiveDue : false,
  };
}
