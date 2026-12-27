// src/lib/recruitment/public-seats.ts — A LIVE ROLE'S SEATS, AS THE CAREERS PAGES MAY SHOW THEM.
//
// Recruitment C2b-3, behind the site switch recruitmentPublicSeats (off until the owner turns it on).
// The job page (/careers/<slug>) and the opportunities list (/careers/opportunities) read it; Apply
// reads it again when an application is submitted (apply-waitlist.ts).
//
// TWO NUMBERS ONLY: how many seats a role has in all, and how many are available now. Never who holds
// them, and never joined and reserved apart: on a role with one or two seats, "1 joined" tells anyone
// who knows who was hired that person's employment status.
//
// SHOWN ONLY WHEN EXACT. The numbers appear only when every part of the count was read: the role, its
// offers and joiners, and its approved requisitions. A part whose TABLE does not exist is a known
// empty (no HR register means nobody has joined; no requisitions table means the seats are the number
// set on the role), exactly as the offer gate reads it (readOfferSeat in seat-guard.ts). Any other
// failure leaves the count unknown, and a page then says it could not be counted, never a number.
//
// SHOWN ONLY WHERE IT MEANS SOMETHING. Nothing is shown for a role that is not on offer when counted,
// that has no seats recorded (no seats is a blocker on the desk, not zero), or any of whose joiners has
// finished: no cohort boundary is stored, so a finished intake still holds its seats, and "none
// available" would tell a visitor what the desk itself marks as possibly an earlier intake.
//
// JOINED AND RESERVED LOOK THE SAME. A seat held by a joiner and a seat held by a live offer are both
// held: a role whose every seat has joined shows every seat held, exactly as a role whose seats are
// reserved does, and takes a waitlist place at Apply, as the offer page offers one (canReserve() in
// seats.ts). Whether the line is there, and what it says, never turns on how many have joined: on a
// one-seat role, a line that vanished when every seat had joined would tell anyone who knows who was
// hired the day that person started.
//
// ONE STATEMENT PAIR FOR A WHOLE LIST. The opportunities list shows up to 24 cards; the per-role
// readers would send two statements per card. listedSeatsQuery() reads the roles, their offers and
// their joiners for every listed id in one statement, and requisitionsForRolesQuery() their
// requisitions in another, both over uuidIn() of the ids and built fresh for each statement. The seats
// are then counted by the same functions every desk uses (seatTotal, seatOffer, seatCounts), so a card
// and a desk cannot disagree about one role.
//
// THE NUMBER ON A PAGE IS NOT THE DECISION. The careers pages are kept by the CDN for minutes. What
// Apply does with a submission is decided again on the server when it is submitted (apply-waitlist.ts).
//
// NO PERSON IS READ. The statement selects ids, statuses and dates; they are counted here and dropped.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { uuidIn } from '@/lib/pg-array';
import { readTogether } from '@/lib/page-reads';
import { liveRoleClause } from '@/lib/xscale/public-role';
import { seatCounts, type SeatCounts } from './seats';
import {
  finishedJoinerCount, holderFromRow, requisitionFromRow, requisitionsForRolesQuery,
  seatOffer, seatTotal, seatsOnRole, type HolderRow, type LinkedRequisition, type SeatSource,
} from './vacancy-register';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
/**
 * A table the statement names does not exist (42P01), and nothing else. The code decides when there is
 * one, so no other failure whose words mention a relation is taken for a known empty: a count read as
 * complete on that mistake would print a confident number. Without a code, only a message that starts
 * with the words of a missing table counts.
 */
export function tableIsMissing(e: any): boolean {
  const code = String(e?.cause?.code || e?.code || '');
  if (code) return code === '42P01';
  return /^relation "[^"]+" does not exist/i.test(String(e?.cause?.message || e?.message || ''));
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const yes = (v: unknown) => v === true || v === 't' || v === 'true';

/**
 * Every listed role with the latest offer and the HR register row of each application to it that has
 * either: one row per holder, or one row with no holder for a role nobody holds a seat on. A listed id
 * with no role gives no row. The holders are the ones seatHoldersQuery() in vacancy-register.ts reads
 * for one role, read here for the list in one statement (the parity is tested against PGlite).
 *
 * `withJoiners` false reads the offers alone, for a database without the HR register table. The caller
 * guards the empty list. Fresh fragments every call: one fragment shared between statements can
 * mis-bind its parameters.
 */
export function listedSeatsQuery(roleIds: readonly string[], withJoiners: boolean) {
  const head = sql`
    rs AS (
      SELECT r.id, to_jsonb(r)->'openings' AS openings, ${liveRoleClause('r', 'row')} AS live
        FROM roles r
       WHERE r.id IN ${uuidIn(roleIds)}
    ),
    a AS (
      SELECT ap.id, ap.role_id FROM applications ap WHERE ap.role_id IN (SELECT rs.id FROM rs)
    ),
    latest_offer AS (
      SELECT DISTINCT ON (ol.application_id) ol.application_id, ol.id, ol.status, ol.expiry_date,
             to_char(ol.signed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS signed_on,
             to_char(ol.withdrawn_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS withdrawn_on,
             to_char(ol.declined_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS declined_on
        FROM offer_letters ol
        JOIN a ON a.id = ol.application_id
       ORDER BY ol.application_id, ol.created_at DESC
    )`;
  const holders = withJoiners
    ? sql`
    emp AS (
      SELECT DISTINCT ON (he.application_id) he.application_id, he.joining_date::text AS joining_date,
             he.employment_status, he.exit_date::text AS exit_date
        FROM hr_employees he
        JOIN a ON a.id = he.application_id
       ORDER BY he.application_id, he.created_at DESC
    ),
    h AS (
      SELECT a.role_id, a.id AS application_id,
             lo.id AS offer_id, lo.status AS offer_status, lo.expiry_date, lo.signed_on, lo.withdrawn_on, lo.declined_on,
             emp.joining_date, emp.employment_status, emp.exit_date, (emp.application_id IS NOT NULL) AS employed
        FROM a
        LEFT JOIN latest_offer lo ON lo.application_id = a.id
        LEFT JOIN emp ON emp.application_id = a.id
       WHERE lo.application_id IS NOT NULL OR emp.application_id IS NOT NULL
    )`
    : sql`
    h AS (
      SELECT a.role_id, a.id AS application_id,
             lo.id AS offer_id, lo.status AS offer_status, lo.expiry_date, lo.signed_on, lo.withdrawn_on, lo.declined_on,
             NULL::text AS joining_date, NULL::text AS employment_status, NULL::text AS exit_date, FALSE AS employed
        FROM a
        JOIN latest_offer lo ON lo.application_id = a.id
    )`;
  return sql`
    WITH ${head},
    ${holders}
    SELECT rs.id::text AS role_id, rs.openings, rs.live,
           h.application_id::text AS application_id, h.offer_id::text AS offer_id, h.offer_status::text AS offer_status,
           h.expiry_date, h.signed_on, h.withdrawn_on, h.declined_on,
           h.joining_date, h.employment_status::text AS employment_status, h.exit_date, COALESCE(h.employed, FALSE) AS employed
      FROM rs
      LEFT JOIN h ON h.role_id = rs.id
     ORDER BY rs.id, h.application_id`;
}

/** One listed role's seats, counted by the rules every desk uses. */
export interface RoleSeatFacts {
  roleId: string;
  /** On offer by the public rule when counted (liveRoleClause, in the same statement). */
  live: boolean;
  total: number | null;
  source: SeatSource;
  counts: SeatCounts;
  /** Joiners counted against the seats who have finished: completed, concluded or alumni. */
  finishedJoiners: number;
}

export type ListedSeats =
  | { complete: true; byRole: Map<string, RoleSeatFacts>; joinersAbsent: boolean; requisitionsAbsent: boolean }
  | { complete: false; byRole: null };

/**
 * The rows of the two statements, counted. Pure, so the tests and the pages count the same way.
 * Requisitions are matched to roles by id; one for a role that was not listed is ignored.
 */
export function seatFactsFromRows(roleRows: any[], reqRows: any[], todayIso: string): Map<string, RoleSeatFacts> {
  const reqs = new Map<string, LinkedRequisition[]>();
  for (const x of reqRows) {
    const q = requisitionFromRow(x);
    reqs.set(q.roleId, [...(reqs.get(q.roleId) || []), q]);
  }
  const listed = new Map<string, { live: boolean; openings: number | null; holders: HolderRow[] }>();
  for (const x of roleRows) {
    const id = String(x.role_id);
    let e = listed.get(id);
    if (!e) {
      e = { live: yes(x.live), openings: seatsOnRole(x.openings), holders: [] };
      listed.set(id, e);
    }
    if (x.application_id != null) e.holders.push(holderFromRow(x));
  }
  const out = new Map<string, RoleSeatFacts>();
  for (const [id, e] of listed) {
    const seats = seatTotal(e.openings, reqs.get(id) || []);
    const counts = seatCounts(seats.total, e.holders.map((h) => seatOffer(h, todayIso)), todayIso);
    out.set(id, { roleId: id, live: e.live, total: seats.total, source: seats.source, counts, finishedJoiners: finishedJoinerCount(e.holders, todayIso) });
  }
  return out;
}

/** The holders, falling back to the offers alone only when the HR register table does not exist. */
async function readHolderRows(ids: string[]): Promise<{ rows: any[]; joinersAbsent: boolean }> {
  try {
    return { rows: rowsOf(await db.execute(listedSeatsQuery(ids, true))), joinersAbsent: false };
  } catch (e: any) {
    // Any other failure leaves the count unknown: readTogether() reports this read as not answered.
    if (!tableIsMissing(e)) throw e;
    // The offers statement names every table but hr_employees, so if it answers, that table is the one
    // missing: nobody has a register row, and the offers alone are the whole count. If it fails too,
    // the failure is reported and the count is unknown.
    return { rows: rowsOf(await db.execute(listedSeatsQuery(ids, false))), joinersAbsent: true };
  }
}

/** The requisitions. No table means none, which is a known count; any other failure is unknown. */
async function readRequisitionRows(ids: string[]): Promise<{ rows: any[]; absent: boolean }> {
  try {
    return { rows: rowsOf(await db.execute(requisitionsForRolesQuery(ids))), absent: false };
  } catch (e: any) {
    if (tableIsMissing(e)) return { rows: [], absent: true };
    throw e;
  }
}

/** The listed ids that are role ids, once each, in lower case (as the database writes them). */
export function listedIds(roleIds: readonly unknown[]): string[] {
  return [...new Set(roleIds.map((x) => String(x ?? '').trim().toLowerCase()).filter((x) => UUID.test(x)))];
}

/**
 * The seats of every listed role: two statements however long the list, sent together under one
 * limit on the wait (readTogether, five seconds). Never throws. `complete` false means a part could not
 * be read, and no number may be shown. An empty list sends nothing.
 */
export async function readListedSeats(roleIds: readonly unknown[], todayIso: string, page = 'careers/seats'): Promise<ListedSeats> {
  const ids = listedIds(roleIds);
  if (!ids.length) return { complete: true, byRole: new Map(), joinersAbsent: false, requisitionsAbsent: false };
  const got = await readTogether(page, {
    holders: () => readHolderRows(ids),
    requisitions: () => readRequisitionRows(ids),
  });
  if (!got.holders.ok || !got.requisitions.ok) return { complete: false, byRole: null };
  return {
    complete: true,
    byRole: seatFactsFromRows(got.holders.value.rows, got.requisitions.value.rows, todayIso),
    joinersAbsent: got.holders.value.joinersAbsent,
    requisitionsAbsent: got.requisitions.value.absent,
  };
}

// ── what a page shows ────────────────────────────────────────────────────────────────────────────

/** Why a role shows no seats. */
export type NoSeatsWhy = 'not-found' | 'not-live' | 'no-seats' | 'finished-joiner';

export type PublicSeatView =
  | { show: 'unknown' }
  | { show: 'none'; why: NoSeatsWhy }
  | { show: 'seats'; total: number; available: number; full: boolean };

/** The parts of a role's count the view reads: RoleSeatFacts, or a desk's VacancyAssessment. */
export interface SeatFactsForView {
  live: boolean;
  counts: SeatCounts;
  finishedJoiners: number;
}

/**
 * What a careers page shows for one role, from its counted facts. Pure; the admin seats page calls it
 * with each role's assessment, so its preview is what the careers pages would show. `full` is the offer
 * page's waitlist rule (canReserve() in seats.ts): no seat available, every one held by a joiner or a
 * live offer. Joined and reserved are not told apart, here or in the words.
 */
export function publicSeatView(f: SeatFactsForView | null | undefined): Exclude<PublicSeatView, { show: 'unknown' }> {
  if (!f) return { show: 'none', why: 'not-found' };
  if (!f.live) return { show: 'none', why: 'not-live' };
  const c = f.counts;
  if (c.total == null || c.available == null || !(c.total > 0)) return { show: 'none', why: 'no-seats' };
  if (f.finishedJoiners > 0) return { show: 'none', why: 'finished-joiner' };
  return { show: 'seats', total: c.total, available: c.available, full: c.available === 0 };
}

/** One listed role's view, or 'unknown' when the read was not complete. Pure. */
export function publicSeats(read: ListedSeats, roleId: unknown): PublicSeatView {
  if (!read.complete) return { show: 'unknown' };
  return publicSeatView(read.byRole.get(String(roleId ?? '').trim().toLowerCase()));
}

/** Apply gives a submission a waitlist place: the seats are known and every one is held. Pure. */
export function applyTakesWaitlist(v: PublicSeatView): boolean {
  return v.show === 'seats' && v.full;
}

// ── the words ────────────────────────────────────────────────────────────────────────────────────

type Shown = Extract<PublicSeatView, { show: 'seats' }>;

/**
 * The seats in words. 'fact' sits beside the label "Seats" on the job page; 'card' stands alone on a
 * card in the opportunities list.
 */
export function seatsText(v: Shown, where: 'fact' | 'card'): string {
  const word = where === 'card' ? ' seats' : '';
  if (v.total === 1) return v.full ? 'One seat, held at the moment' : 'One seat, available';
  return v.full ? 'All ' + v.total + word + ' held at the moment' : v.available + ' of ' + v.total + word + ' available';
}

/** The job page's Seats fact when the count could not be read. */
export const SEATS_UNKNOWN_FACT = 'Could not be counted just now';

/** The opportunities list when the count could not be read. */
export const SEATS_UNKNOWN_LIST = 'Seat numbers could not be counted just now, so none are shown.';

/** Under the job page's Apply button, when every seat is held and the waitlist can take a place from Apply. */
export const SEATS_FULL_NOTICE = 'Every seat for this role is held at the moment. You can still apply: your application is stored and read as usual. '
  + 'If every seat is still held when you submit it, it is also given a place on the role\u2019s waitlist, and the confirmation page says so. '
  + 'A seat comes back when an offer expires, is withdrawn or is declined, or when somebody leaves early, and a person decides who is offered it.';

/**
 * The same notice when the waitlist cannot take a place from Apply yet (its table is missing, has its
 * first shape, or could not be checked): it promises no place, because none would be written.
 */
export const SEATS_FULL_NOTICE_NO_PLACE = 'Every seat for this role is held at the moment. You can still apply: your application is stored and read as usual. '
  + 'A seat comes back when an offer expires, is withdrawn or is declined, or when somebody leaves early, and a person decides who is offered it.';

/**
 * When the seats were counted, for the line under them. The careers pages are kept by the CDN for
 * minutes, so the moment is printed with the numbers rather than implied to be now.
 */
export function countedAtLine(at: Date = new Date()): string {
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', ...o }).format(at);
  return 'Seats as counted at ' + fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) + ' IST on '
    + fmt({ day: 'numeric', month: 'long', year: 'numeric' }) + '.';
}

/** Why a role shows no seats, for the admin preview. */
export const NO_SEATS_WORDS: Readonly<Record<NoSeatsWhy, string>> = Object.freeze({
  'not-found': 'No seats: the role was not found',
  'not-live': 'No seats: not on offer today',
  'no-seats': 'No seats: none recorded',
  'finished-joiner': 'No seats: a joiner has finished',
});
