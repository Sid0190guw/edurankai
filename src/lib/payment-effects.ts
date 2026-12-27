// Downstream effects of a captured payment, applied idempotently. Called from
// BOTH the browser-side verify (/api/payments/verify) and the Razorpay webhook
// (/api/payments/webhook) so a payment completes even if the browser never
// returns (tab closed, network drop). Safe to run more than once per order.

import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { fetchOrderPayments } from '@/lib/razorpay';
import { operatorRun } from '@/lib/schema-bootstrap';
import { applicationMadeFromForm, formRoleId, isUniqueRefusal, numberForForm } from '@/lib/one-form';

function rows(r: any): any[] { return Array.isArray(r) ? r : (r?.rows || []); }

// ---------------------------------------------------------------------------
// A FAILED EFFECT ON A CAPTURED PAYMENT IS NOT ALLOWED TO BE SILENT.
//
// Every downstream effect below used to end in `.catch(() => {})`. The money is already taken and
// `payments.status` is already 'paid' by the time these run, so a swallowed failure means: an
// applicant paid and vanished from the hiring queue; a user paid the activation fee and stayed
// locked out; a wallet top-up was captured and never credited. Nothing was logged, and both the
// browser /verify path and the webhook returned success.
//
// This is the one path in the app with no user sitting in front of it (the webhook has no session),
// so "make it visible" means three things: log the real Postgres reason, persist it on the payments
// row so the order can be found and repaired, and alert admins ONCE per order — the existing
// materialise path already learned that lesson, because reconcile re-runs this code on every portal
// page load and un-guarded alerts buried admins in duplicates.
// ---------------------------------------------------------------------------
let effectCols: Promise<void> | null = null;
/** What the button on /admin/setup runs. */
export function ensurePaymentEffectColumns(): Promise<void> { return ensureEffectColumns(); }

function ensureEffectColumns(): Promise<void> {
  if (effectCols && !operatorRun()) return effectCols;
  effectCols = (async () => {
    try {
      await db.execute(sql`ALTER TABLE payments ADD COLUMN IF NOT EXISTS effect_error TEXT`);
      await db.execute(sql`ALTER TABLE payments ADD COLUMN IF NOT EXISTS effect_error_at TIMESTAMPTZ`);
    } catch (e: any) {
      console.error('[payments] could not add the effect_error columns:', e?.cause?.message || e?.message);
      effectCols = null; // transient failures must not permanently disable the recorder
    }
  })();
  return effectCols;
}

/**
 * Run one downstream effect of a captured payment. Returns true if it landed.
 *
 * On failure the effect does NOT throw — the other effects for this order, and the caller's own
 * "payment succeeded" answer, are still correct and must not be rolled back. But the failure is
 * logged with `e.cause.message` (the real reason; `e.message` is only the failed SQL), written to
 * payments.effect_error, and pushed to admins with a sentence naming what the payer did not get.
 */
async function runEffect(
  orderId: string,
  what: string,
  consequence: string,
  run: () => Promise<unknown>,
): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (e: any) {
    const real = String(e?.cause?.message || e?.message || e);
    console.error('[payments] PAID BUT NOT APPLIED —', what, 'for order', orderId, '-', real);
    let alreadyFlagged = false;
    try {
      await ensureEffectColumns();
      const prev = rows(await db.execute(sql`SELECT effect_error FROM payments WHERE order_id = ${orderId} LIMIT 1`))[0] as any;
      alreadyFlagged = !!(prev && prev.effect_error);
      await db.execute(sql`UPDATE payments SET effect_error = ${(what + ': ' + real).slice(0, 500)}, effect_error_at = NOW() WHERE order_id = ${orderId}`);
    } catch (e2: any) {
      console.error('[payments] could not even record the effect failure for order', orderId, '-', e2?.cause?.message || e2?.message);
    }
    if (!alreadyFlagged) {
      try {
        const { sendPushToAdmins } = await import('@/lib/push');
        await sendPushToAdmins({
          type: 'payment_effect_failed',
          title: 'Payment taken but not applied',
          body: consequence + ' Order ' + orderId + '. Reason: ' + real.slice(0, 110),
          url: '/admin/finance',
          tag: 'effect-fail-' + orderId,
        });
      } catch (e3: any) {
        console.error('[payments] admin alert for the failed effect could not be sent:', e3?.cause?.message || e3?.message);
      }
    }
    return false;
  }
}

// Defensive coercion — a single malformed field (an over-long string, a
// non-numeric score, a level outside the enum) must never sink a PAID
// application's insert and push it into the stuck-recovery path.
const APP_LEVELS = ['C-Level', 'Lead', 'Senior', 'Mid', 'Junior', 'Intern', 'Apprentice'];
function cut(v: any, n: number): string | null { return v == null || v === '' ? null : String(v).slice(0, n); }
function intOrNull(v: any): number | null { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : null; }
function levelOrNull(v: any): string | null { return APP_LEVELS.includes(v) ? v : null; }

// Reconcile ONE order against Razorpay. The webhook + browser /verify are the
// fast paths; this is the backstop for when BOTH miss (tab closed before
// /verify AND no webhook configured/fired). If Razorpay shows a captured (or
// authorized) payment for this order but our row isn't 'paid', mark it paid and
// apply the downstream effects. This is what stops a "paid but lost" application
// and the retry double-charge (the next order-start call settles the old one
// instead of charging again). Idempotent.
export async function reconcileOrder(orderId: string): Promise<{ reconciled: boolean; applicationId?: string }> {
  if (!orderId) return { reconciled: false };
  const pays = await fetchOrderPayments(orderId);
  const cap = pays.find((p: any) => p.status === 'captured' || p.status === 'authorized');
  if (!cap) return { reconciled: false };

  // A REFUND AT RAZORPAY LEAVES THE PAYMENT ITSELF 'captured'. The refund is a separate object, so
  // the test above is true forever after a refund, and only our own stored status records that the
  // money went back. Two things followed from that:
  //
  //   - the guard listed 'refunded' but not 'partially_refunded', which /api/admin/payments/refund
  //     and refund-manual.ts both write, so a part-refunded order could be written back to 'paid';
  //   - applyPaidEffects() ran UNCONDITIONALLY underneath the guarded UPDATE, so even in the case
  //     the write was correctly blocked the downstream effect re-applied — the account deactivated
  //     after the refund approved again, the fee marked paid again.
  //
  // Today's callers only pass orders in created/attempted/authorized, so this is the closing of a
  // shape rather than a live exploit; the shape is the same one /api/payments/verify was repaired
  // for, and this is an exported function anything may call next month.
  const priorRow = rows(await db.execute(sql`SELECT status FROM payments WHERE order_id = ${orderId} LIMIT 1`)
    .catch((e: any) => { console.error('[payments] reconcileOrder could not read the stored status of', orderId, '-', e?.cause?.message || e?.message); return [] as any; }))[0] as any;
  const priorStatus = String(priorRow?.status || '');
  if (priorStatus === 'refunded' || priorStatus === 'partially_refunded') {
    console.error('[payments] reconcileOrder refused a REFUNDED order', orderId, '- nothing was changed and no effect was applied');
    return { reconciled: false };
  }

  await db.execute(sql`
    UPDATE payments SET status = 'paid', razorpay_payment_id = COALESCE(${cap.id || null}, razorpay_payment_id), updated_at = NOW()
    WHERE order_id = ${orderId} AND status NOT IN ('paid', 'refunded', 'partially_refunded')
  `).catch((e: any) => console.error('[payments] reconcileOrder could not mark', orderId, 'paid -', e?.cause?.message || e?.message));
  const r = await applyPaidEffects(orderId, cap.id || null);
  return { reconciled: true, applicationId: (r && (r as any).applicationId) || undefined };
}

// Reconcile just ONE user's recent unsettled orders. Cheap to call on page
// load (the portal / confirmation): the SELECT is trivial when nothing is
// pending, and only hits Razorpay when the user actually has an open order.
// This is what flips a "paid but still pending" application to submitted the
// moment the applicant returns, without waiting for the daily cron.
export async function reconcileUserPending(userId: string): Promise<number> {
  if (!userId) return 0;
  const pend = rows(await db.execute(sql`
    SELECT order_id FROM payments
    WHERE user_id = ${userId} AND status IN ('created', 'attempted', 'authorized') AND order_id IS NOT NULL
      AND created_at > NOW() - INTERVAL '7 days'
    ORDER BY created_at DESC LIMIT 8
  `).catch(() => []));
  let n = 0;
  for (const p of pend) {
    try { const r = await reconcileOrder((p as any).order_id); if (r.reconciled) n++; } catch (_) {}
  }
  // PAID-but-stuck: payment captured but the application never materialised
  // (reference still points at the intent). Re-run the effects (now with the
  // type-safe fallback insert) so it lands.
  try {
    const stuck = rows(await db.execute(sql`
      SELECT order_id FROM payments
      WHERE user_id = ${userId} AND status = 'paid' AND reference_type = 'application_intent' AND order_id IS NOT NULL
      ORDER BY created_at DESC LIMIT 8
    `).catch(() => []));
    for (const s of stuck) {
      try { const r = await applyPaidEffects((s as any).order_id, null); if (r && (r as any).applicationId) n++; } catch (_) {}
    }
  } catch (_) {}
  return n;
}

// Scan recent unsettled payments and reconcile each (cron backstop).
export async function reconcilePending(limit = 150): Promise<{ scanned: number; reconciled: number }> {
  const pend = rows(await db.execute(sql`
    SELECT order_id FROM payments
    WHERE status IN ('created', 'attempted', 'authorized') AND order_id IS NOT NULL
      AND created_at > NOW() - INTERVAL '14 days'
      AND created_at < NOW() - INTERVAL '3 minutes'
    ORDER BY created_at DESC LIMIT ${limit}
  `).catch(() => []));
  let reconciled = 0;
  for (const p of pend) {
    try { const r = await reconcileOrder((p as any).order_id); if (r.reconciled) reconciled++; } catch (_) {}
  }
  // Also re-materialise any PAID-but-stuck applications across all users.
  try {
    const stuck = rows(await db.execute(sql`
      SELECT order_id FROM payments
      WHERE status = 'paid' AND reference_type = 'application_intent' AND order_id IS NOT NULL
      ORDER BY created_at DESC LIMIT ${limit}
    `).catch(() => []));
    for (const s of stuck) {
      try { const r = await applyPaidEffects((s as any).order_id, null); if (r && (r as any).applicationId) reconciled++; } catch (_) {}
    }
  } catch (_) {}
  return { scanned: pend.length, reconciled };
}

export async function applyPaidEffects(orderId: string, paymentId: string | null): Promise<{ applicationId?: string } | void> {
  if (!orderId) return;
  const pay = rows(await db.execute(sql`SELECT purpose, reference_type, reference_id, user_id FROM payments WHERE order_id = ${orderId} LIMIT 1`))[0] as any;
  if (!pay || !pay.reference_id) return;

  // INTENT -> APPLICATION materialisation. This is the only path that creates
  // a real applications row, so the `applications` table NEVER carries unpaid
  // rows. The intent row is deleted once the application is created.
  if (pay.purpose === 'application_fee_intent' || pay.reference_type === 'application_intent') {
    const intent = rows(await db.execute(sql`SELECT * FROM application_intents WHERE id = ${pay.reference_id} LIMIT 1`))[0] as any;
    if (!intent) {
      // The order's payment no longer names a form that exists. An earlier run for this order, or one at
      // the same moment that finished first, made the application and pointed the payment at it; or it
      // attached the payment to the person's active application for another role and kept the form, and
      // the payment names that application. Either way that application is the answer, so the payer's
      // page shows it instead of "still processing". A payment that still names a form that is gone is
      // left as it was (REMAINING_WORK.md, "Known limits").
      const now = rows(await db.execute(sql`SELECT reference_type, reference_id FROM payments WHERE order_id = ${orderId} LIMIT 1`).catch(() => []))[0] as any;
      if (now && now.reference_type === 'application' && now.reference_id) return { applicationId: String(now.reference_id) };
      return;
    }
    const d = (intent.data || {}) as any;
    let newAppId: string | undefined;
    // Make sure programme columns exist (best effort) so PD applications can land them.
    try {
      await db.execute(sql`ALTER TABLE applications ADD COLUMN IF NOT EXISTS programme_choice VARCHAR(80)`);
      await db.execute(sql`ALTER TABLE applications ADD COLUMN IF NOT EXISTS programme_engagement_note TEXT`);
      await db.execute(sql`ALTER TABLE applications ADD COLUMN IF NOT EXISTS programme_engagement_url TEXT`);
    } catch (_) {}

    // Validate FK targets and the level enum BEFORE inserting. A stale role_id, a
    // missing user, or a level outside role_level are the usual reasons the insert
    // blew up — sanitize them so the application lands cleanly on the FIRST try
    // (these are also reused by the fallbacks below).
    // A check that fails keeps the role (formRoleId() in one-form.ts says why); only a role the check
    // finds missing is dropped. A failed check used to drop it, so the application was stored with no role.
    let roleIdSafe: any = formRoleId(d.roleId);
    try { if (roleIdSafe) { const rr = rows(await db.execute(sql`SELECT 1 FROM roles WHERE id = ${roleIdSafe} LIMIT 1`)); if (!rr.length) roleIdSafe = null; } } catch (_) { /* kept */ }
    let userIdSafe: any = intent.user_id || null;
    try { if (userIdSafe) { const uu = rows(await db.execute(sql`SELECT 1 FROM users WHERE id = ${userIdSafe} LIMIT 1`)); if (!uu.length) userIdSafe = null; } } catch (_) {}

    // Duplicate guard: if this applicant already has a LIVE application for this exact
    // role, a second paid intent is a duplicate retry — do NOT create another row
    // (that is the pile-up admins saw). Attach the payment to the existing app,
    // drop the intent, flag the extra charge, and let an admin decide refund/credit
    // — never auto-touch money. Live is any status but withdrawn or rejected, as the
    // database's own index has it; a closed application counts only when it was made
    // after the form was written, as with a form paid long after it was left
    // (existingApplicationFor() in reapply-eligibility.ts). A person applying again after
    // a closed application, once the cooling period has passed, has paid for a new
    // application, and it is made below. This guard used to take the oldest application
    // for the role whatever its status, so that payment was attached to the closed
    // application and flagged for refund, and the new one was lost.
    const dupeEmail = String(d.email || intent.email || '').trim().toLowerCase();

    // ONE FORM, ONE APPLICATION (src/lib/one-form.ts). The payer's browser and the provider's notice can
    // confirm one payment at the same moment, and both runs read the form before either has made the
    // application. What follows lets only one of them make it, and the other take it.
    //
    // The provider's id for this order's payment, which a run for this order writes on the application.
    // The stuck-payment sweep passes none, so it is read from the order. The credit path passes the same
    // word for every order, which says nothing about which order made an application.
    let paidWith: string | null = paymentId && paymentId !== 'credit' ? String(paymentId) : null;
    if (!paidWith && paymentId !== 'credit') {
      const stored = rows(await db.execute(sql`SELECT razorpay_payment_id FROM payments WHERE order_id = ${orderId} LIMIT 1`).catch(() => []))[0] as any;
      if (stored?.razorpay_payment_id) paidWith = String(stored.razorpay_payment_id);
    }
    const ownNumber = numberForForm(intent.id);
    // The application another run for this form made: by the role, or by a number a run may write
    // together with the form's role title.
    const madeFromThisForm = () => applicationMadeFromForm({
      applicationNumbers: [d.applicationNumber, ownNumber], roleId: roleIdSafe, roleTitle: d.roleTitleSnapshot,
      userId: userIdSafe, email: dupeEmail, formWrittenAt: intent.created_at,
    });
    // Whether an application was made by this same order: its payment already names it, or it carries
    // this order's payment. A failed read is "no", so a person looks at it.
    const madeByThisOrder = async (appId: string): Promise<boolean> => {
      try {
        const p = rows(await db.execute(sql`SELECT reference_type, reference_id FROM payments WHERE order_id = ${orderId} LIMIT 1`))[0] as any;
        if (p && p.reference_type === 'application' && String(p.reference_id) === appId) return true;
        if (!paidWith) return false;
        const a = rows(await db.execute(sql`SELECT fee_payment_id FROM applications WHERE id = ${appId} LIMIT 1`))[0] as any;
        return !!a && a.fee_payment_id != null && String(a.fee_payment_id) === paidWith;
      } catch (e: any) {
        console.error('[payments] could not tell which order made application', appId, '-', e?.cause?.message || e?.message);
        return false;
      }
    };
    // The application this form already became. The payment is attached to it and the form is spent.
    // Made by this same order, that is all: one payment, one application. Otherwise this is a second
    // payment for it, flagged for a person to refund or credit; money is never touched automatically.
    const takeMade = async (appId: string) => {
      const same = await madeByThisOrder(appId);
      await db.execute(sql`UPDATE payments SET reference_id = ${appId}, reference_type = 'application' WHERE order_id = ${orderId}`).catch(() => {});
      await db.execute(sql`DELETE FROM application_intents WHERE id = ${intent.id}`).catch(() => {});
      if (same) return { applicationId: appId };
      try {
        await db.execute(sql`ALTER TABLE payments ADD COLUMN IF NOT EXISTS duplicate_of_application UUID`);
        await db.execute(sql`UPDATE payments SET duplicate_of_application = ${appId} WHERE order_id = ${orderId}`);
      } catch (_) {}
      try {
        const { sendPushToAdmins } = await import('@/lib/push');
        const nm = ((d.firstName || '') + ' ' + (d.lastName || '')).trim() || d.email || 'Applicant';
        await sendPushToAdmins({ type: 'duplicate_application_fee', title: 'Duplicate application fee', body: nm + ' paid again for a role they already applied to — review for refund/credit.', url: '/admin/applications/' + appId, tag: 'dup-fee-' + orderId });
      } catch (_) {}
      return { applicationId: appId, duplicate: true } as any;
    };

    // THE NUMBER ON THE FORM MAY BE TAKEN BY NOW. It was worked out from the applications that existed
    // when the person reached the last step, so two people paying around the same time hold the same
    // one. The column is unique, so the second insert failed and that person's application was saved
    // in the reduced form below, without their education, dates or links. Same check as fee-waiver.ts.
    // When it is taken, the form takes its own number (numberForForm), the same for every run for this
    // form, where it used to take a random one each run: two runs with two numbers were two
    // applications wherever the database has no index of one live application per person and role.
    // Worked out BEFORE the checks for an existing application below, as fee-waiver.ts does. Worked out
    // after them, a run whose checks missed the other run's application could then find the form's
    // number taken by that very application, take its own number, and store a second application.
    let appNumber = cut(d.applicationNumber, 20);
    const numberTaken = !appNumber || rows(await db.execute(sql`
      SELECT 1 FROM applications WHERE application_number = ${appNumber} LIMIT 1`).catch(() => [])).length > 0;
    if (numberTaken) appNumber = ownNumber;

    // ONE ACTIVE APPLICATION PER PERSON, ACROSS ROLES (src/lib/reapply-eligibility.ts). Step 6 refuses
    // a second one before payment; this is the backstop for an intent that was started before the
    // first application existed and paid afterwards. The money is attached to the active application
    // and flagged for a person to refund or credit, exactly like a same-role duplicate. The intent is
    // KEPT, so the second application's details are not lost and can be raised once the first is
    // decided.
    {
      const { activeApplicationFor } = await import('@/lib/reapply-eligibility');
      const act = await activeApplicationFor({ userId: userIdSafe, email: dupeEmail });
      if (act && (!roleIdSafe || act.roleId !== String(roleIdSafe))) {
        // Unless it is this form's own, made a moment ago by another run: a form whose role is gone
        // stores no role, so its application reads as one for another role. Only an application with
        // no role can be that, and the one rule decides (applicationMadeFromForm(): a number of this form
        // and its role title), never the number alone: step 6 gives the same number to every form first
        // written before the next EDU-<year>- application is stored, and a form keeps it when step 6
        // rewrites it, so the person's form for another role can carry it. A look that fails refuses, as
        // before.
        if (!act.roleId) {
          const mine = await madeFromThisForm();
          if (mine.id) return await takeMade(mine.id);
        }
        await db.execute(sql`UPDATE payments SET reference_id = ${act.id}, reference_type = 'application' WHERE order_id = ${orderId}`).catch(() => {});
        try {
          const { sendPushToAdmins } = await import('@/lib/push');
          const nm = ((d.firstName || '') + ' ' + (d.lastName || '')).trim() || d.email || 'Applicant';
          await sendPushToAdmins({ type: 'duplicate_application_fee', title: 'Second application refused', body: nm + ' paid for another role while their application for ' + act.roleTitle + ' is still active. No second application was created; review the fee for refund or credit.', url: '/admin/applications/' + act.id, tag: 'second-app-' + orderId });
        } catch (_) {}
        return { applicationId: act.id, duplicate: true } as any;
      }
    }
    if (roleIdSafe && (userIdSafe || dupeEmail)) {
      // Match by user id OR email: guest applicants have no user id, and the
      // user-id-only guard let their duplicate rows through.
      const { existingApplicationFor } = await import('@/lib/reapply-eligibility');
      const dupeId = await existingApplicationFor({ roleId: String(roleIdSafe), userId: userIdSafe, email: dupeEmail, formWrittenAt: intent.created_at });
      // A second payment for it is flagged for a person. The same payment confirmed twice (this order's
      // other run made it a moment ago) is not.
      if (dupeId) return await takeMade(dupeId);
    }

    // Somebody who was invited has now applied. Bookkeeping: it never costs a person their application.
    const spendInvitation = async (applicationId: string) => {
      try {
        const { markAppliedForEmail } = await import('@/lib/hiring/invitations');
        await markAppliedForEmail(String(d.email || intent.email || ''), applicationId);
      } catch (_) { /* the module logs its own reason */ }
    };

    // The full insert, under the number given.
    const insertFull = (num: string) => db.execute(sql`
        INSERT INTO applications (
          application_number, role_id, applicant_user_id,
          first_name, last_name, email, phone, city, linkedin,
          portfolio_url, photo_url, dob, birth_time, birth_place,
          department_snapshot, role_title_snapshot, level, open_to_other,
          education, field_of_study, institution, experience_band, experience_description,
          duolingo_score, duolingo_screenshot_url, tech_skills,
          why_era, why_role, why_ai_edu, intersection, ambitious,
          ethics_experience, ethics_ideal, availability, engagement_type_pref, remote_comfort,
          compensation, source, status, raw_submission, ip_address, user_agent,
          fee_paid, fee_payment_id, fee_paid_at,
          programme_choice, programme_engagement_note, programme_engagement_url
        ) VALUES (
          ${num}, ${roleIdSafe}, ${userIdSafe},
          ${cut(d.firstName, 100) || ''}, ${cut(d.lastName, 100) || ''}, ${cut(d.email || intent.email, 255) || ''}, ${cut(d.phone, 50) || ''},
          ${cut(d.city, 200) || ''}, ${d.linkedin || null},
          ${d.portfolioUrl || ''}, ${d.photoUrl || null}, ${cut(d.dob, 20)}, ${cut(d.birthTime, 20)}, ${cut(d.birthPlace, 200)},
          ${cut(d.departmentSnapshot, 200)}, ${cut(d.roleTitleSnapshot, 200) || ''}, ${levelOrNull(d.level)}, ${d.openToOther ?? false},
          ${cut(d.education, 100)}, ${cut(d.fieldOfStudy, 200)}, ${cut(d.institution, 300)}, ${cut(d.experienceBand, 50)}, ${d.experienceDescription || null},
          ${intOrNull(d.duolingoScore)}, ${d.duolingoScreenshotUrl || null}, ${JSON.stringify(d.techSkills || {})}::jsonb,
          ${d.whyERA || null}, ${d.whyRole || null}, ${d.whyAIEdu || null}, ${d.intersection || null}, ${d.ambitious || null},
          ${d.ethicsExperience || null}, ${d.ethicsIdeal || null}, ${cut(d.availability, 100)}, ${cut(d.engagementType, 100)}, ${cut(d.remoteComfort, 100)},
          ${cut(d.compensation, 200)}, ${cut(d.source, 100)}, 'submitted', ${JSON.stringify(d.rawSubmission || {})}::jsonb,
          ${d.ipAddress || null}, ${d.userAgent || null},
          true, ${paymentId || paidWith}, NOW(),
          ${cut(d.programmeChoice, 80)}, ${d.programmeEngagementNote || null}, ${d.programmeEngagementUrl || null}
        )
        RETURNING id
      `);
    // The number for the inserts after a refusal (see below), or the one worked out above; and whether
    // anything more may be inserted at all.
    let retryNumber: string = appNumber || ownNumber;
    let retry = true;
    try {
      let inserted: any[];
      try {
        inserted = rows(await insertFull(appNumber || ownNumber));
      } catch (first: any) {
        // ONE FORM, ONE APPLICATION (src/lib/one-form.ts). A refusal by the database's uniqueness is not
        // bad data, and the reduced inserts below are for bad data: the last of them stores no role,
        // which is how the second of two runs for one payment left a copy of the application with no
        // role. The refused run takes the application the other run made. When there is none, the
        // number was somebody else's, and the whole application is stored again under another; when
        // the lookup could not be made, nothing is inserted and the form is kept for the recovery below.
        if (!isUniqueRefusal(first)) throw first;
        const other = await madeFromThisForm();
        if (other.id) return await takeMade(other.id);
        if (!other.checked) { retry = false; throw first; }
        retryNumber = appNumber !== ownNumber ? ownNumber
          : 'ERA-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase();
        inserted = rows(await insertFull(retryNumber));
      }
      newAppId = inserted[0]?.id as string | undefined;
      // Re-point the payments row at the new application + delete the intent.
      if (newAppId) {
        await db.execute(sql`UPDATE payments SET reference_id = ${newAppId}, reference_type = 'application' WHERE order_id = ${orderId}`).catch(() => {});
        await db.execute(sql`DELETE FROM application_intents WHERE id = ${intent.id}`).catch(() => {});
        await spendInvitation(newAppId);
      }
      // Notify admins now that the application is real.
      try {
        const { pushNotify } = await import('@/lib/push');
        const name = ((d.firstName || '') + ' ' + (d.lastName || '')).trim() || d.email || 'Applicant';
        if (newAppId) await pushNotify.newApplication(name, d.roleTitleSnapshot || 'a role', newAppId);
      } catch (_) {}
      // Email the payment receipt (view/print at /receipt/<order>). Best-effort:
      // a mail failure must never affect the payment flow.
      try {
        const rcptEmail = String(d.email || intent.email || '').trim();
        if (newAppId && rcptEmail) {
          const { sendExternal } = await import('@/lib/mail-transport');
          const link = 'https://edurankai.in/receipt/' + encodeURIComponent(orderId) + '?e=' + encodeURIComponent(rcptEmail.toLowerCase());
          const nm = ((d.firstName || '') + ' ' + (d.lastName || '')).trim();
          await sendExternal({
            from: 'EduRankAI <connect@edurankai.in>',
            to: rcptEmail,
            subject: 'Payment received — your EduRankAI receipt',
            html: '<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;padding:32px 24px;color:#1a1a1a;">'
              + '<p style="font-size:13px;letter-spacing:2px;text-transform:uppercase;color:#FF4F00;margin:0 0 18px;">EduRankAI</p>'
              + '<h1 style="font-size:21px;font-weight:600;margin:0 0 14px;">Payment received' + (nm ? ', ' + nm : '') + '.</h1>'
              + '<p style="font-size:15px;line-height:1.7;margin:0 0 10px;">Your application fee has been received and your application is confirmed. Your receipt is ready — you can view, download, or print it any time:</p>'
              + '<a href="' + link + '" style="display:inline-block;background:#FF4F00;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;border-radius:8px;margin:8px 0 18px;">View my receipt</a>'
              + '<p style="font-size:12.5px;color:#8a8a8a;line-height:1.6;margin:0;">Questions about this payment? Reply to this email quoting your receipt link.</p>'
              + '</div>',
            text: 'Payment received. View your receipt: ' + link,
          });
        }
      } catch (_) {}
    } catch (e: any) {
      // The full insert failed (usually a bad date or an over-long field in the
      // applicant's data). RETRY with a minimal, type-safe insert so a PAID
      // application is never lost — risky typed columns are nulled and the full
      // submission is preserved in raw_submission for later backfill.
      if (retry && isUniqueRefusal(e)) {
        // The full insert under the retry number was refused as well, by a run that finished in
        // between: its application is this form's. Never the reduced inserts after a unique refusal.
        const other = await madeFromThisForm();
        if (other.id) return await takeMade(other.id);
        retry = false;
      }
      if (retry) try {
        // The number of the insert above, unless that one was refused as taken (see above).
        // roleIdSafe / userIdSafe / cut() are validated once above and reused here.
        const appNum = retryNumber;
        // NOTE: every NOT-NULL column (first_name, last_name, email, phone, city,
        // portfolio_url) MUST be supplied here or the insert fails outright. `level`
        // is dropped on purpose — it is an enum, and a value outside role_level is
        // the most common reason the full insert above failed; nulling it lets the
        // application land while raw_submission keeps the original value.
        const insMin = rows(await db.execute(sql`
          INSERT INTO applications (
            application_number, role_id, applicant_user_id,
            first_name, last_name, email, phone, city, portfolio_url,
            department_snapshot, role_title_snapshot,
            tech_skills, why_era, why_role, why_ai_edu, source, status, raw_submission,
            fee_paid, fee_payment_id, fee_paid_at
          ) VALUES (
            ${appNum}, ${roleIdSafe}, ${userIdSafe},
            ${cut(d.firstName, 100) || ''}, ${cut(d.lastName, 100) || ''}, ${cut(d.email || intent.email, 255) || ''}, ${cut(d.phone, 50) || ''}, ${cut(d.city, 200) || ''}, ${d.portfolioUrl || ''},
            ${cut(d.departmentSnapshot, 120)}, ${cut(d.roleTitleSnapshot, 200) || ''},
            ${JSON.stringify(d.techSkills || {})}::jsonb, ${d.whyERA || null}, ${d.whyRole || null}, ${d.whyAIEdu || null}, ${cut(d.source, 60)}, 'submitted', ${JSON.stringify(d.rawSubmission || d)}::jsonb,
            true, ${paymentId || paidWith}, NOW()
          ) RETURNING id
        `));
        const minId = insMin[0]?.id as string | undefined;
        if (minId) {
          await db.execute(sql`UPDATE payments SET reference_id = ${minId}, reference_type = 'application' WHERE order_id = ${orderId}`).catch(() => {});
          await db.execute(sql`DELETE FROM application_intents WHERE id = ${intent.id}`).catch(() => {});
          await spendInvitation(minId);
          try {
            const { sendPushToAdmins } = await import('@/lib/push');
            const nm = ((d.firstName || '') + ' ' + (d.lastName || '')).trim() || d.email || 'Applicant';
            await sendPushToAdmins({ type: 'application_recovered', title: 'Paid application saved (recovered)', body: nm + ' is now in review. A couple of fields may need backfill.', url: '/admin/applications/' + minId, tag: 'recovered-' + minId });
          } catch (_) {}
          return { applicationId: minId };
        }
      } catch (e2: any) {
        if (isUniqueRefusal(e2)) {
          // Refused by the database's uniqueness: another run for this form finished in between, and its
          // application is taken, or somebody else's application took the number, and the form is kept for
          // the recovery below, which takes the form's own number. Never the bare insert, which stores no
          // role.
          const other = await madeFromThisForm();
          if (other.id) return await takeMade(other.id);
        } else {
          // Last resort: a BARE insert with only the columns that cannot be null,
          // role_id omitted, every detail kept in raw_submission. Practically cannot
          // fail unless the schema itself is broken.
          try {
            // The number of the retry above, so two runs at the same moment write the same one.
            const bareNum = retryNumber;
            // Includes EVERY NOT-NULL column with a safe '' default and touches no
            // enum / FK / date-typed column — so it cannot fail on bad applicant data.
            const insBare = rows(await db.execute(sql`
              INSERT INTO applications (
                application_number, applicant_user_id,
                first_name, last_name, email, phone, city, portfolio_url,
                role_title_snapshot, status, raw_submission, fee_paid, fee_payment_id, fee_paid_at
              ) VALUES (
                ${bareNum}, ${userIdSafe},
                ${(d.firstName || '').toString().slice(0, 100)}, ${(d.lastName || '').toString().slice(0, 100)}, ${(d.email || intent.email || 'unknown@edurankai.in').toString().slice(0, 200)}, ${(d.phone || '').toString().slice(0, 50)}, ${(d.city || '').toString().slice(0, 200)}, ${(d.portfolioUrl || '').toString()},
                ${(d.roleTitleSnapshot || 'Application').toString().slice(0, 200)}, 'submitted', ${JSON.stringify(d.rawSubmission || d)}::jsonb, true, ${paymentId || paidWith}, NOW()
              ) RETURNING id`));
            const bareId = insBare[0]?.id as string | undefined;
            if (bareId) {
              await db.execute(sql`UPDATE payments SET reference_id = ${bareId}, reference_type = 'application' WHERE order_id = ${orderId}`).catch(() => {});
              await db.execute(sql`DELETE FROM application_intents WHERE id = ${intent.id}`).catch(() => {});
              await spendInvitation(bareId);
              try { const { sendPushToAdmins } = await import('@/lib/push'); await sendPushToAdmins({ type: 'application_recovered', title: 'Paid application saved (recovered)', body: (((d.firstName || '') + ' ' + (d.lastName || '')).trim() || d.email || 'Applicant') + ' is now in review (recovered - a few fields need backfill).', url: '/admin/applications/' + bareId, tag: 'recovered-' + bareId }); } catch (_) {}
              return { applicationId: bareId };
            }
          } catch (e3: any) {
            console.error('[payments] BARE materialise also failed for intent', intent.id, '-', (e3 as any)?.cause?.message || e3?.message || e3);
            if (isUniqueRefusal(e3)) {
              const other = await madeFromThisForm();
              if (other.id) return await takeMade(other.id);
            }
          }
        }
      }
      // All inserts failed — keep the intent + alert so the paid applicant is never
      // lost. drizzle wraps the underlying Postgres error in `.cause`; the bare
      // `.message` is only the failed SQL text, so surface `.cause` for diagnosis.
      const realErr = String((e as any)?.cause?.message || e?.message || e);
      console.error('[payments] application materialise FAILED for intent', intent.id, 'order', orderId, '-', realErr);
      let alreadyFlagged = false;
      try {
        await db.execute(sql`ALTER TABLE application_intents ADD COLUMN IF NOT EXISTS materialise_error TEXT`);
        await db.execute(sql`ALTER TABLE application_intents ADD COLUMN IF NOT EXISTS paid_order_id TEXT`);
        const prev = rows(await db.execute(sql`SELECT materialise_error FROM application_intents WHERE id = ${intent.id} LIMIT 1`))[0] as any;
        alreadyFlagged = !!(prev && prev.materialise_error);
        await db.execute(sql`UPDATE application_intents SET materialise_error = ${realErr.slice(0, 500)}, paid_order_id = ${orderId} WHERE id = ${intent.id}`);
      } catch (_) {}
      // Alert admins only on the FIRST failure for this intent. reconcileUserPending
      // (every portal page load) and reconcilePending (cron) both re-run this path,
      // so without the guard each pass re-sends and buries admins under duplicate
      // "needs recovery" notifications — exactly the pile-up that was happening.
      if (!alreadyFlagged) {
        try {
          const { sendPushToAdmins } = await import('@/lib/push');
          await sendPushToAdmins({
            type: 'paid_application_stuck',
            title: 'Paid application needs recovery',
            body: (((d.firstName || '') + ' ' + (d.lastName || '')).trim() || d.email || 'Applicant') + ' paid but the application did not save. Error: ' + realErr.slice(0, 110),
            url: '/admin/paid-stuck',
            tag: 'paid-stuck-' + intent.id,
          });
        } catch (_) {}
      }
      return { applicationId: undefined, failed: true } as any;
    }
    return { applicationId: newAppId };
  }

  // Application processing/verification fee -> mark application paid AND flip
  // pending_payment -> submitted so it joins the live queue. Without this flip
  // the candidate row stays hidden under the pending tab and admins never see it.
  if (pay.purpose === 'application_fee' || pay.reference_type === 'application') {
    try { await db.execute(sql`ALTER TYPE application_status ADD VALUE IF NOT EXISTS 'pending_payment'`); } catch (e: any) {
      console.error('[payments] could not ensure the pending_payment status value:', e?.cause?.message || e?.message);
    }
    // The comment three lines up says that without this flip the candidate stays hidden and admins
    // never see them — and the statement then swallowed its own failure, producing exactly the
    // "paid but lost application" this module exists to prevent.
    await runEffect(orderId, 'mark application fee paid + submit',
      'An applicant paid the processing fee and their application has NOT joined the live queue, so no admin can see them.',
      () => db.execute(sql`
        UPDATE applications SET
          fee_paid = true,
          fee_payment_id = ${paymentId},
          fee_paid_at = NOW(),
          status = CASE WHEN status = 'pending_payment' THEN 'submitted' ELSE status END,
          updated_at = NOW()
        WHERE id = ${pay.reference_id}
      `));
    return { applicationId: pay.reference_id };
  }

  // AquinTutor partnership Starter fee (one-time CHF 100) -> mark the partnership
  // application's starter fee paid so the team can onboard. Self-bootstrapping cols.
  if (pay.purpose === 'partnership_starter' || pay.reference_type === 'partnership_application') {
    await runEffect(orderId, 'mark partnership Starter fee paid',
      'A partner paid the one-time Starter fee and it was NOT recorded, so onboarding will not open for them.',
      async () => {
        await db.execute(sql`ALTER TABLE partnership_applications ADD COLUMN IF NOT EXISTS starter_fee_paid BOOLEAN NOT NULL DEFAULT false`);
        await db.execute(sql`ALTER TABLE partnership_applications ADD COLUMN IF NOT EXISTS fee_payment_id TEXT`);
        await db.execute(sql`ALTER TABLE partnership_applications ADD COLUMN IF NOT EXISTS fee_paid_at TIMESTAMPTZ`);
        await db.execute(sql`UPDATE partnership_applications SET starter_fee_paid = true, fee_payment_id = ${paymentId}, fee_paid_at = NOW(), updated_at = NOW() WHERE id = ${pay.reference_id}`);
      });
    try {
      const { sendPushToAdmins } = await import('@/lib/push');
      await sendPushToAdmins({ type: 'partnership_starter_paid', title: 'Partnership Starter fee paid', body: 'A partner paid the one-time CHF 100 Starter fee — ready to verify and onboard.', url: '/admin/finance', tag: 'pship-' + pay.reference_id });
    } catch (e: any) {
      console.error('[payments] partnership Starter fee admin alert failed for', pay.reference_id, '-', e?.cause?.message || e?.message);
    }
    return { applicationId: pay.reference_id };
  }

  // 1 CHF registration/activation fee -> approve the user's account.
  if (pay.purpose === 'registration_fee' || pay.reference_type === 'user') {
    await runEffect(orderId, 'approve account after registration fee',
      'A user paid the activation fee and their account was NOT approved, so they are locked out of what they just paid for.',
      () => db.execute(sql`
        UPDATE users SET reg_fee_paid = true, reg_fee_payment_id = ${paymentId}, access_status = 'approved', updated_at = NOW()
        WHERE id = ${pay.reference_id}
      `));
    return;
  }

  // Event level fee -> mark the progress paid + auto-issue (no-test levels).
  if (pay.purpose === 'event_level' || pay.reference_type === 'event_level') {
    await runEffect(orderId, 'mark event level fee paid',
      'A participant paid an event level fee and the level was NOT marked paid, so they cannot proceed.',
      () => db.execute(sql`
        UPDATE event_level_progress SET fee_paid = true, fee_payment_id = ${paymentId}, fee_paid_at = NOW(), status = 'paid', updated_at = NOW()
        WHERE id = ${pay.reference_id}
      `));
    try {
      const prog = rows(await db.execute(sql`
        SELECT elp.registration_id, elp.level_id, elp.event_id, el.auto_issue_artifact, el.test_id
        FROM event_level_progress elp JOIN event_levels el ON el.id = elp.level_id
        WHERE elp.id = ${pay.reference_id} LIMIT 1
      `))[0] as any;
      if (prog && prog.auto_issue_artifact && !prog.test_id) {
        const { issueArtifact } = await import('@/lib/issue-artifact');
        await issueArtifact({ registrationId: prog.registration_id, eventId: prog.event_id, levelId: prog.level_id, artifactType: prog.auto_issue_artifact, autoIssued: true });
      }
    } catch (e: any) {
      // Non-fatal: the fee IS paid and recorded above. But an artifact that was supposed to issue
      // automatically and did not is a person waiting for a credential that will never arrive.
      console.error('[payments] auto-issue after event level fee failed for', pay.reference_id, '-', e?.cause?.message || e?.message);
    }
    return;
  }

  // COURSE ENROLMENT -> give the payer the course they just bought.
  //
  // THIS BRANCH DID NOT EXIST, AND THAT WAS A HOLE WITH MONEY IN IT. Course confirmation lived only
  // in /api/aquintutor/confirm-payment, which runs in the payer's browser. A tab closed between the
  // gateway and the return trip meant a captured payment, a 'paid' row, and no enrolment — and
  // NEITHER the webhook NOR reconcileOrder() could finish it, because neither had a branch to match.
  // Every other priced thing in this product had one.
  //
  // completeCoursePurchase() is the same function the browser route calls, so all three doors write
  // the same enrolment, spend the same waiver once, and move the seat counter once.
  if (pay.purpose === 'course_enrollment' || pay.reference_type === 'training_course') {
    await runEffect(orderId, 'enrol the payer on the course they bought',
      'A learner paid for a course and was NOT enrolled on it, so they have nothing for their money.',
      async () => {
        const { completeCoursePurchase } = await import('@/lib/course-purchase');
        const done = await completeCoursePurchase(orderId, paymentId);
        // A refunded order is terminal and refusing it is the CORRECT outcome, not a failure.
        if (!done.applied && !done.refunded && !done.notACourse) {
          throw new Error('the payment row does not name both a course and a learner, so nobody could be enrolled');
        }
      });
    return;
  }

  // SAMARTH: the consultation booking fee, or an accepted engagement quotation. The amount was taken
  // from the stored record when the order was created (src/lib/samarth/payments.ts), and the effect
  // is idempotent, so verify, webhook and reconcile may all arrive and only the first one changes
  // anything. It throws on failure, which runEffect() records and alerts on.
  if (pay.purpose === 'samarth_booking_fee' || pay.purpose === 'samarth_engagement'
    || pay.reference_type === 'samarth_application' || pay.reference_type === 'samarth_engagement') {
    await runEffect(orderId, 'apply SAMARTH payment',
      'A SAMARTH applicant paid and the payment was NOT applied to their request, so they cannot proceed.',
      async () => {
        const { applySamarthPaid } = await import('@/lib/samarth/payments');
        await applySamarthPaid(String(pay.purpose || ''), String(pay.reference_type || ''), String(pay.reference_id || ''), orderId, paymentId);
      });
    return;
  }

  // Wallet recharge -> add the paid amount to the user's account credit.
  // Idempotent on the order id so webhook + verify + reconcile never double-credit.
  if (pay.purpose === 'wallet_recharge' || pay.reference_type === 'wallet') {
    // MONEY IN, NOTHING OUT, NO TRACE — that was the old shape here: the ledger INSERT ended in
    // `.catch(() => {})` inside a `catch (_) {}`, so a top-up could be captured by Razorpay, marked
    // paid, and never reach the user's balance with nothing written anywhere.
    await runEffect(orderId, 'credit wallet top-up',
      'A user paid to top up their wallet and the balance was NOT credited.',
      async () => {
        const amt = Number(rows(await db.execute(sql`SELECT amount_paise FROM payments WHERE order_id = ${orderId} LIMIT 1`))[0]?.amount_paise) || 0;
        if (!(amt > 0)) throw new Error('the payment row carries no amount_paise, so there is nothing to credit');
        const { ensureCreditSchema } = await import('@/lib/account-credit');
        await ensureCreditSchema();

        // TWO LAYERS, BECAUSE THE HEADING ABOVE CLAIMED SOMETHING THE CODE DID NOT DO.
        //
        // It was `SELECT 1 ... WHERE ref_id = order` and then, several round-trips later, a plain
        // INSERT. That is a read-then-write with no constraint underneath it, and the two callers
        // that reach this line — the browser /verify and the Razorpay webhook — routinely land
        // milliseconds apart on the same order. Both saw no row; both credited. A 5,000 rupee top-up
        // became 10,000 in a ledger whose balance is a SUM, so nothing anywhere disagreed with it.
        //
        //   1. NOT EXISTS inside the INSERT closes the ordinary sequential repeat (reconcile after a
        //      webhook that already landed) in ONE statement rather than two.
        //   2. acl_recharge_ref_uniq (src/lib/account-credit.ts) is what closes the actual RACE, and
        //      losing that race means somebody else credited this exact order a moment ago — the
        //      desired outcome, not a failure. It is read as success, exactly as the salary credit in
        //      hr-wallet.ts reads its own duplicate-key.
        //
        // Anything else still throws, and runEffect() turns that into a loud, recorded failure: a
        // top-up that was captured and not credited must never be silent.
        try {
          await db.execute(sql`
            INSERT INTO account_credit_ledger (user_id, delta_paise, reason, ref_type, ref_id)
            SELECT ${pay.user_id || pay.reference_id}, ${amt}, 'Wallet top-up', 'recharge', ${orderId}
             WHERE NOT EXISTS (SELECT 1 FROM account_credit_ledger WHERE ref_id = ${orderId})`);
        } catch (e: any) {
          const real = String(e?.cause?.message || e?.message || '');
          if (/duplicate key|unique constraint/i.test(real)) return;
          throw e;
        }
      });
    return;
  }
}
