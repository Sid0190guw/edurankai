// Feature flags — hide in-development / non-functional surfaces so nothing reads
// as a dead end. Now DB-backed and editable by a super-admin at
// /admin/feature-flags. Precedence for a flag's value:
//   1. DB override (admin toggle)  ->  2. env var FEATURE_<ENV>  ->  3. default
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { operatorRun } from '@/lib/schema-bootstrap';

export interface FlagDef { key: string; env: string; label: string; desc: string; def: boolean; group: string; }

// Catalog — add a row here to expose a new flag in the admin panel.
//
// A ROW HERE IS A PROMISE THAT SOMETHING ASKS isFeatureEnabled() (or featureSwitchState()) FOR IT.
// `storyReading` was in this list, so /admin/feature-flags rendered it with a working toggle and a
// source badge — and isFeatureEnabled('storyReading') is called NOWHERE in the repository. Toggling it wrote a row to
// feature_flags, reported success, and changed nothing on any surface. Its two siblings are read for
// real (aiTutor at /aquintutor/converse and /aquintutor/dashboard; dailyChallenge at
// /aquintutor/daily and the same dashboard), which is exactly why the dead one was invisible: it sat
// in a list of working switches.
//
// Removed rather than left disabled: an admin who flips a switch labelled "Story reading" is
// entitled to assume a story-reading surface stopped serving. When that mode ships, add the row back
// in the same commit as the isFeatureEnabled() call that reads it.
export const FLAG_CATALOG: FlagDef[] = [
  { key: 'aiTutor',        env: 'AI_TUTOR',        label: 'AI conversation tutor', desc: 'Conversational AI tutor (/aquintutor/converse). Needs the LLM key + a verified flow.', def: false, group: 'AquinTutor' },
  { key: 'dailyChallenge', env: 'DAILY_CHALLENGE', label: 'Daily challenge',        desc: 'Daily challenge surface (/aquintutor/daily).', def: false, group: 'AquinTutor' },
  // Read by src/lib/samarth/payments.ts (startFeeCheckout / startEngagementCheckout) and by the
  // applicant workspace /samarth/r/<ref>, which offers online payment only when these are on.
  // ON BY DEFAULT since 2026-11-08, at the owner's request ("connect gateway"). Online payment still
  // needs Razorpay keys on the deployment and an approved fee; without them the workspace offers
  // payment against an invoice only. Switch either off here to fall back to invoices.
  { key: 'samarthFeeCheckout', env: 'SAMARTH_FEE_CHECKOUT', label: 'SAMARTH booking-fee checkout', desc: 'Online payment of the SAMARTH consultation booking fee (/samarth/r/<ref>). Off: payment against an invoice only.', def: true, group: 'SAMARTH' },
  // Read by the recruitment desk (/admin/recruitment/seats/[id]), which hands it to planDeskChange() in
  // src/lib/recruitment/desk.ts, and by the role editor's Publish button (/admin/roles/[id]). On: a vacancy that does not pass the
  // publication gate (work, supervisor, budget and compliance confirmed, seats approved, compliant
  // internship terms) cannot be published, resumed or reopened. Off, the default: the blockers are shown
  // and written into the event, and nothing is refused. Off until the owner decides, because turning it
  // on blocks every role that has no recorded confirmations yet.
  { key: 'recruitmentPublicationGate', env: 'RECRUITMENT_PUBLICATION_GATE', label: 'Recruitment publication gate', desc: 'Refuse to publish, resume or reopen a vacancy until the work, supervisor, budget and compliance are confirmed and its seats approved (/admin/recruitment/seats). Off: blockers are shown and nothing is refused.', def: false, group: 'Recruitment' },
  // Read by the offer handler (src/lib/hr/offer-actions.ts, through src/lib/recruitment/seat-guard.ts),
  // which both offer pages run: /admin/applications/[id]/offer-letter and /portal/hr/offers/[id]. On: an
  // offer that would take a seat is written under a row lock on its role, and refused when no approved
  // seat is free, the role has no approved seats, or the vacancy is not open; the candidate can be put on
  // the waitlist instead. Off, the default: offers are written as before, and the page says when one goes
  // beyond the approved seats. Off until the owner decides, because most roles have no approved seats
  // recorded yet and every offer on them would be refused.
  { key: 'recruitmentSeatGate', env: 'RECRUITMENT_SEAT_GATE', label: 'Recruitment seat gate', desc: 'Refuse an offer (a letter issued, sent again or extended) when every approved seat of its role is held by a joiner or a live offer, when the role has no approved seats, when the vacancy is not open, or when the seats cannot be counted. Only when every seat is held can the candidate be put on the waitlist instead. Off: offers are issued as before and the offer page says when one goes beyond the seats.', def: false, group: 'Recruitment' },
  // Read by the daily run /api/cron/vacancy-lifecycle (src/lib/recruitment/auto-status.ts), by
  // /admin/recruitment/seats and by both vacancy desks, always through featureSwitchState(), so a switch
  // that cannot be read writes nothing. On: a live vacancy whose every approved seat has a joiner is
  // marked filled, which takes it off the careers pages, the jobs feed and the sitemap. Off, the default:
  // the seats page shows what would be filled and nothing moves. Off until the owner decides, because no
  // cohort boundary is stored yet (such vacancies are left for a person, never filled, but the owner
  // should read the preview first).
  { key: 'recruitmentAutoStatus', env: 'RECRUITMENT_AUTO_STATUS', label: 'Recruitment: filled on its own', desc: 'Once a day, mark a live vacancy filled when every approved seat has a joiner (at most 20 a run), which takes it off the careers pages, the jobs feed and the sitemap, with a line in its history. Never one whose closing date has passed, that is overbooked, that has a joiner who finished, or whose seats could not be counted completely: those are left for a person. Never reopens a vacancy. Off: /admin/recruitment/seats shows what would be filled, and nothing moves.', def: false, group: 'Recruitment' },
  // Read by the job page /careers/[slug] and the list /careers/opportunities (isFeatureEnabled: a
  // switch that only shows something, so when the switches cannot be read it answers the deployment's
  // FEATURE_RECRUITMENT_PUBLIC_SEATS or the default, off), and by Apply's submit step
  // /apply/step-6 through src/lib/recruitment/apply-waitlist.ts (featureSwitchState: an unreadable one
  // adds no waitlist place). On: a live role whose seats are counted exactly shows how many it has and
  // how many are available, and when every seat is held an application made through Apply is stored
  // as usual and also given a place on the role's waitlist. Off, the default: no seat number on any
  // careers page, and Apply stores applications as before. Off until the owner decides, because many
  // roles carry a seat number nobody has reviewed (src/lib/recruitment/public-seats.ts).
  { key: 'recruitmentPublicSeats', env: 'RECRUITMENT_PUBLIC_SEATS', label: 'Recruitment: seats on the careers pages', desc: 'Show a live role\'s seats on its careers page and in the opportunities list: how many in all and how many are available, never who holds them. Only when every part of the count was read, for a role with seats recorded (approved, or a number set on it) and no joiner who has finished; a seat held by a joiner and one held by a live offer both count as held. When every seat is held, an application made through Apply is stored as usual and also given a place on the role\'s waitlist, decided again when it is submitted, and the candidate is told on the confirmation page and in their thread. That needs Create module tables on /admin/setup to have brought the waitlist up to date; until then no place is promised or written. Off: no seat numbers are shown, and Apply stores applications as before.', def: false, group: 'Recruitment' },
  // Read by src/lib/mail-copies.ts (featureSwitchState: a switch that cannot be read sends nothing), by the
  // person's page /portal/employee/mail/copies, the mailbox /portal/employee/mail (which then offers the page
  // and asks for copies to be sent when it opens and after a send) and the owner's /admin/mail/copies. On:
  // anybody with a mailbox may give a personal address, confirm it with a code sent to it, and have each
  // message that reaches their EduRankAI inbox sent there too, through the company's own mail server, under
  // the caps the owner sets on /admin/mail/copies. Off, the default: nothing is sent, the page is not offered,
  // and the owner's page shows how many copies would have gone. Off until the owner decides, because copies
  // share the company mail account's daily sending limit with every other message the site sends.
  { key: 'mailPersonalCopies', env: 'MAIL_PERSONAL_COPIES', label: 'Mail: copies to personal addresses', desc: 'Let each person with a mailbox give a personal email address, confirm it with a code sent to it, and receive there a copy of every message that reaches their EduRankAI inbox, sent through the company mail server under the EduRankAI name. Mail to or from the counselling address goes only as a notice that a message is waiting. The owner sets the daily number and whether mail from outside goes as a notice on /admin/mail/copies. Off: nothing is sent and the page is not offered; /admin/mail/copies shows how many copies would have gone.', def: false, group: 'Mail' },
  { key: 'mailPersonalAddressAsk', env: 'MAIL_PERSONAL_ADDRESS_ASK', label: 'Mail: ask for a personal address at sign-in', desc: 'At each sign-in, and once a day for whoever stays signed in, send everyone whose mailbox is open to them to their copies page first, until they confirm a personal email address for copies of their mail, have a code on its way to one, or say they have none. It asks only while Mail: copies to personal addresses is on, and never stops anyone signing in: if the check cannot be made, they go straight on and are asked the next time. Off: nobody is asked, and anyone can still set copies up from their mailbox.', def: false, group: 'Mail' },
  // Read by src/lib/mail-copies.ts when a copies run holds its lease (a switch that cannot be read sends no
  // notice), and by /admin/mail/copies and /portal/employee/mail/copies. On, with Mail: copies to personal
  // addresses on too: each person whose copies are on is sent their EduRankAI notices at the same address, by the
  // same run, through the company's own mail server (src/lib/mail-notices.ts, the rules in mail-notices-rule.ts).
  // Routine kinds go whole; every other kind, and any kind on no list, goes only as word that a notice is waiting,
  // with a link that needs sign-in. Off, the default: no notice is sent, and nothing from while it was off is sent
  // when it comes on. Off until the owner decides, because notices share the daily number with the copies.
  { key: 'mailPersonalNotices', env: 'MAIL_PERSONAL_NOTICES', label: 'Mail: notices to personal addresses', desc: 'Also send each person whose copies are on their EduRankAI notices, at the same personal address and through the company mail server. Routine kinds, such as an application received or a report reviewed, go with their title and text; every other kind, such as anything about health, conduct, leave or pay, goes only as word that a notice is waiting, with a link that needs sign-in. Notices that announce mail are never sent, since the mail itself is copied. They share the daily number on /admin/mail/copies and may use at most half of it. Only while Mail: copies to personal addresses is on. Off: no notice is sent, and none from while it was off is sent later.', def: false, group: 'Mail' },
  { key: 'samarthEngagementCheckout', env: 'SAMARTH_ENGAGEMENT_CHECKOUT', label: 'SAMARTH engagement checkout', desc: 'Online payment of accepted SAMARTH quotations whose payment method is online. Off: engagements are invoiced.', def: true, group: 'SAMARTH' },
];

function envOverride(envName: string): boolean | null {
  const raw = (typeof process !== 'undefined' && process.env && process.env['FEATURE_' + envName]) || '';
  const v = raw.toLowerCase();
  if (v === 'on' || v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'off' || v === 'false' || v === '0' || v === 'no') return false;
  return null;
}

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));

let ready: Promise<void> | null = null;
/** What the button on /admin/setup runs. */
export function ensureFeatureFlagSchema(): Promise<void> { return ensureSchema(); }

function ensureSchema(): Promise<void> {
  if (ready && !operatorRun()) return ready;
  ready = (async () => {
    try {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS feature_flags (
        key TEXT PRIMARY KEY,
        enabled BOOLEAN NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    } catch (_) { ready = null; }
  })();
  return ready;
}

const missingTable = (e: any): boolean => String(e?.cause?.code || e?.code || '') === '42P01'
  || /relation "[^"]+" does not exist/i.test(String(e?.cause?.message || e?.message || ''));

/**
 * The admin overrides, or null when they could not be read. A missing table holds no override, so it
 * reads as none; any other failure is unknown, which is not the same as "no override".
 */
async function readOverrides(): Promise<Record<string, boolean> | null> {
  try {
    await ensureSchema();
    const out: Record<string, boolean> = {};
    for (const r of rows(await db.execute(sql`SELECT key, enabled FROM feature_flags`))) out[r.key] = !!r.enabled;
    return out;
  } catch (e: any) {
    if (missingTable(e)) return {};
    console.error('[feature-flags] the switches could not be read -', e?.cause?.message || e?.message);
    return null;
  }
}

async function dbFlags(): Promise<Record<string, boolean>> {
  return (await readOverrides()) || {};
}

/** Resolve one flag (async). DB override > env > default. */
export async function isFeatureEnabled(key: string): Promise<boolean> {
  const cat = FLAG_CATALOG.find((f) => f.key === key);
  if (!cat) return false;
  const overrides = await dbFlags();
  if (key in overrides) return overrides[key];
  const env = envOverride(cat.env);
  if (env !== null) return env;
  return cat.def;
}

/**
 * One flag, or null when it cannot be known: the admin overrides could not be read, so an override
 * that the environment and the default would contradict may be in force. For a switch that refuses
 * something when it is on (the recruitment seat gate), the caller treats null as on, so a failed read
 * never lets through what the switch would have refused. isFeatureEnabled() answers the environment or
 * the default instead, which is right for a switch that only shows something.
 */
export async function featureSwitchState(key: string): Promise<boolean | null> {
  const cat = FLAG_CATALOG.find((f) => f.key === key);
  if (!cat) return false;
  const overrides = await readOverrides();
  if (overrides === null) return null;
  if (key in overrides) return overrides[key];
  const env = envOverride(cat.env);
  if (env !== null) return env;
  return cat.def;
}

/** All flags with their resolved value + where it came from (for the admin UI). */
export async function getAllFlags(): Promise<Array<FlagDef & { enabled: boolean; source: 'admin' | 'env' | 'default' }>> {
  const overrides = await dbFlags();
  return FLAG_CATALOG.map((cat) => {
    if (cat.key in overrides) return { ...cat, enabled: overrides[cat.key], source: 'admin' as const };
    const env = envOverride(cat.env);
    if (env !== null) return { ...cat, enabled: env, source: 'env' as const };
    return { ...cat, enabled: cat.def, source: 'default' as const };
  });
}

/** Admin: set (or clear) a flag override. */
export async function setFlag(key: string, enabled: boolean): Promise<void> {
  if (!FLAG_CATALOG.find((f) => f.key === key)) return;
  await ensureSchema();
  await db.execute(sql`
    INSERT INTO feature_flags (key, enabled, updated_at) VALUES (${key}, ${enabled}, NOW())
    ON CONFLICT (key) DO UPDATE SET enabled = ${enabled}, updated_at = NOW()
  `);
}
