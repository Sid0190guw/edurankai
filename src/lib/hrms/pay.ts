// src/lib/hrms/pay.ts — benchmark arithmetic and a separated pay ledger, in exact integers.
//
// NOT A PAYROLL ENGINE. These functions reproduce the procedure's arithmetic (Book 2 pp. 8-10) so
// a reviewer can check a statement. They do not hold rates, do not decide eligibility and must not
// drive live pay until the terms, the rounding rule and the treatment have professional validation.
// The figures in the tests are the procedure's fictional illustrations, not EduRankAI rates.
//
// MONEY IS INTEGER PAISE. Never floating point: 0.1 + 0.2 is not 0.3, and a pay line must add up
// to the paisa when somebody checks it by hand. Time pay that does not come out to a whole paisa is
// returned with its remainder and flagged, because the signed terms decide how to round, not this
// file.

// ── benchmarks ───────────────────────────────────────────────────────────────────────────────────

export interface BenchmarkSource {
  /** Where the number came from: a link a reviewer can open. */
  url: string;
  /** When it was observed (ISO date). */
  observedOn: string;
  currency: string;
  period: 'hour' | 'day' | 'month' | 'year';
  sampleSize: number | null;
  confidence: 'low' | 'medium' | 'high';
  /** Normalised to the comparison basis (same currency, period and hours) before it is used. */
  value: number;
}

/** Median of a sorted copy. */
export function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) throw new Error('No values.');
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * Quartiles by the inclusive method (the median of each half INCLUDING the overall median when the
 * count is odd). For 400, 450, 500, 550 and 600 the middle half spans 450-550 (Book 2 p. 8).
 */
export function inclusiveQuartiles(values: number[]): { q1: number; median: number; q3: number } {
  const v = [...values].sort((a, b) => a - b);
  if (v.length < 2) throw new Error('At least two values are needed for quartiles.');
  const m = median(v);
  const half = Math.ceil(v.length / 2);
  const lower = v.slice(0, half);
  const upper = v.slice(v.length - half);
  return { q1: median(lower), median: m, q3: median(upper) };
}

/** Position against a midpoint: 525 against 500 is 1.05. Rounded to two decimals for display only. */
export function compaRatio(value: number, midpoint: number): number {
  if (!(midpoint > 0)) throw new Error('The midpoint must be positive.');
  return Math.round((value / midpoint) * 100) / 100;
}

export interface BandCheck { q1: number; median: number; q3: number; belowRange: boolean; aboveRange: boolean; needsReview: boolean; stale: string[] }

/**
 * Check a proposal against matched, normalised sources. A proposal outside the middle half needs a
 * reviewed reason; a source older than `maxAgeDays` is flagged stale. Fewer than three sources, or
 * mixed currencies or periods, cannot produce a band: that throws rather than producing a number
 * nobody can defend.
 */
export function checkAgainstBand(proposal: number, sources: BenchmarkSource[], todayIso: string, maxAgeDays = 365): BandCheck {
  if (sources.length < 3) throw new Error('A band needs at least three matched sources.');
  const currencies = new Set(sources.map((s) => s.currency));
  const periods = new Set(sources.map((s) => s.period));
  if (currencies.size > 1 || periods.size > 1) throw new Error('Normalise every source to one currency and one pay period first.');
  for (const s of sources) if (!/^https?:\/\//.test(s.url)) throw new Error('Every source needs a link a reviewer can open.');
  const today = Date.parse(todayIso);
  const stale = sources.filter((s) => (today - Date.parse(s.observedOn)) / 86400000 > maxAgeDays).map((s) => s.url);
  const q = inclusiveQuartiles(sources.map((s) => s.value));
  const belowRange = proposal < q.q1, aboveRange = proposal > q.q3;
  return { ...q, belowRange, aboveRange, needsReview: belowRange || aboveRange || stale.length > 0, stale };
}

// ── time pay ─────────────────────────────────────────────────────────────────────────────────────

export interface TimePay {
  seconds: number;
  /** Whole paise earned. */
  paise: number;
  /** Paise x 3600 left over when time pay is not a whole number of paise. Zero when exact. */
  remainder: number;
  exact: boolean;
}

/**
 * Pay for worked seconds at a rate in paise per hour. 7,200 seconds at INR 480 an hour is 96,000
 * paise (INR 960). Earned seconds are never rounded away; when the product is not a whole paisa the
 * remainder is reported and the signed terms decide what happens to it.
 */
export function timePay(seconds: number, ratePaisePerHour: number): TimePay {
  if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Seconds must be a whole, non-negative number.');
  if (!Number.isInteger(ratePaisePerHour) || ratePaisePerHour < 0) throw new Error('The rate must be whole paise per hour.');
  const num = BigInt(seconds) * BigInt(ratePaisePerHour);
  const paise = Number(num / 3600n);
  const remainder = Number(num % 3600n);
  return { seconds, paise, remainder, exact: remainder === 0 };
}

// ── the separated ledgers ────────────────────────────────────────────────────────────────────────

export type LedgerKind = 'time' | 'award' | 'wellbeing';

export interface LedgerLine {
  kind: LedgerKind;
  worker: string;
  period: string;
  /** For an award: the achievement it pays for. For wellbeing: the receipt or participation reference. */
  basis: string;
  category: string;
  paise: number;
}

export interface LedgerResult {
  accepted: LedgerLine[];
  /** Lines refused because the same basis was already paid in the same ledger and category. */
  duplicates: LedgerLine[];
  totals: Record<LedgerKind, number>;
  combined: number;
}

/**
 * Add lines to separate ledgers, refusing a second payment for the same basis (Book 2 pp. 9-10).
 *
 * A second nomination for task T7 adds zero. A wellbeing reimbursement is a different ledger with a
 * different basis, so it coexists with a performance award; it is never folded into a "fitness"
 * bonus on the same activity. Nothing here reduces or cancels a time line: earned pay is not
 * contingent on a later quality review under these rules.
 */
export function applyLedger(lines: LedgerLine[]): LedgerResult {
  const seen = new Set<string>();
  const accepted: LedgerLine[] = [], duplicates: LedgerLine[] = [];
  for (const l of lines) {
    if (!Number.isInteger(l.paise) || l.paise < 0) throw new Error('Ledger amounts are whole, non-negative paise.');
    // Time lines are keyed by their own interval reference; awards and wellbeing by their basis.
    const key = [l.kind, l.worker, l.period, l.category, l.basis].join('|');
    if (l.kind !== 'time' && seen.has(key)) { duplicates.push(l); continue; }
    seen.add(key);
    accepted.push(l);
  }
  const totals: Record<LedgerKind, number> = { time: 0, award: 0, wellbeing: 0 };
  for (const l of accepted) totals[l.kind] += l.paise;
  return { accepted, duplicates, totals, combined: totals.time + totals.award + totals.wellbeing };
}

export function rupees(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const p = Math.abs(paise);
  return sign + 'INR ' + Math.floor(p / 100).toLocaleString('en-IN') + '.' + String(p % 100).padStart(2, '0');
}
