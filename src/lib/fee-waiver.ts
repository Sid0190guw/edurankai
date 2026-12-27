// Fee-waiver: applicants with a financial hardship can request a waiver in
// place of paying. They write a situation + expertise note and link a CV /
// portfolio / supporting docs from Drive. Admin reviews; on approval the
// application is materialised from the intent the same way Razorpay capture
// would, but with fee_paid=true + fee_waiver_granted=true. On rejection the
// intent stays so the user can either resubmit the waiver or pay normally.
import { operatorRun } from '@/lib/schema-bootstrap';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { applicationMadeFromForm, formRoleId, isUniqueRefusal, numberForForm } from '@/lib/one-form';

let ready: Promise<void> | null = null;
export function ensureFeeWaiverSchema(): Promise<void> {
  if (ready && !operatorRun()) return ready;
  ready = (async () => {
    try {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS application_fee_waivers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        intent_id UUID REFERENCES application_intents(id) ON DELETE SET NULL,
        application_id UUID,
        situation_note TEXT NOT NULL,
        expertise_note TEXT NOT NULL,
        drive_url TEXT NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
        reject_reason TEXT,
        reviewed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS afw_status_idx ON application_fee_waivers(status, created_at DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS afw_user_idx ON application_fee_waivers(user_id, created_at DESC)`);
      // The applications table doesn't have a fee-waiver column yet; add idempotently.
      await db.execute(sql`ALTER TABLE applications ADD COLUMN IF NOT EXISTS fee_waiver_granted BOOLEAN NOT NULL DEFAULT false`);
      await db.execute(sql`ALTER TABLE applications ADD COLUMN IF NOT EXISTS fee_waiver_reason TEXT`);
      // Aid extent + voucher columns — populated when admin approves with a
      // specific grant amount and auto-generates a fee_waiver_coupon code.
      await db.execute(sql`ALTER TABLE application_fee_waivers ADD COLUMN IF NOT EXISTS grant_amount DECIMAL(8,2)`);
      await db.execute(sql`ALTER TABLE application_fee_waivers ADD COLUMN IF NOT EXISTS grant_currency VARCHAR(8) DEFAULT 'CHF'`);
      await db.execute(sql`ALTER TABLE application_fee_waivers ADD COLUMN IF NOT EXISTS grant_pct INT`);
      await db.execute(sql`ALTER TABLE application_fee_waivers ADD COLUMN IF NOT EXISTS coupon_code VARCHAR(64)`);
      await db.execute(sql`ALTER TABLE application_fee_waivers ADD COLUMN IF NOT EXISTS coupon_id UUID`);
      await db.execute(sql`ALTER TABLE application_fee_waivers ADD COLUMN IF NOT EXISTS coupon_expires_at TIMESTAMPTZ`);
    } catch (_) {}
  })();
  return ready;
}

function rows(r: any) { return Array.isArray(r) ? r : (r?.rows || []); }

export async function getWaiverForIntent(intentId: string, userId: string) {
  await ensureFeeWaiverSchema();
  try {
    return rows(await db.execute(sql`
      SELECT * FROM application_fee_waivers
      WHERE intent_id = ${intentId} AND user_id = ${userId}
      ORDER BY created_at DESC LIMIT 1
    `))[0] || null;
  } catch (_) { return null; }
}

// Materialise an application row from an intent — same shape used by
// payment-effects on Razorpay capture. Returns the new application id.
// The reason the last materialisation failed, so an admin surface can show WHY
// instead of a generic "could not create" (this class of failure was invisible before).
let _lastError: string | null = null;
export function lastMaterialiseError(): string | null { return _lastError; }

export async function materialiseFromIntent(intentId: string, opts: { paid: boolean; waiverGranted: boolean; waiverReason?: string }): Promise<string | null> {
  _lastError = null;
  const intent = rows(await db.execute(sql`SELECT * FROM application_intents WHERE id = ${intentId} LIMIT 1`))[0] as any;
  if (!intent) return null;
  const d = (intent.data || {}) as any;

  // Idempotency / duplicate guard — mirrors payment-effects: NEVER create a
  // second LIVE application for the same role + applicant. If one already exists
  // (e.g. created by a payment, or a double-click / re-approval), attach the
  // waiver to it, drop the intent, and return the existing id. This is what
  // stops the "one submitted + one reviewing" duplicate rows. A closed one
  // (withdrawn, rejected) is the existing one only when it was made after the form
  // was written, which is what a form left in the portal looks like. A form written
  // after it was made is a person applying again once the cooling period has passed, which
  // step 6 allowed, and it becomes a new application, which the database's own index
  // allows (existingApplicationFor() in reapply-eligibility.ts). The guard used to
  // take the oldest application whatever its status, so such a person was sent back
  // to the closed one and the new one was never stored.
  // Validate FK targets BEFORE inserting (mirrors payment-effects.ts). A stale
  // role_id or a missing user is the usual reason the insert blew up — and because
  // the failure was swallowed below, the applicant silently stayed "awaiting fee"
  // forever. Sanitize so the application lands on the FIRST try.
  // A check that fails keeps the value: only a role or an account the check finds missing is dropped. A
  // failed check used to drop it, so the application was stored with no role or no account although both
  // existed. For the role, formRoleId() in one-form.ts says why. The account cannot be missing while its
  // form exists (a form is deleted with its account), so its check finds it missing only when the account
  // is deleted while this request runs, after the form was read.
  let roleIdSafe: any = formRoleId(d.roleId);
  try { if (roleIdSafe) { const rr = rows(await db.execute(sql`SELECT 1 FROM roles WHERE id = ${roleIdSafe} LIMIT 1`)); if (!rr.length) roleIdSafe = null; } } catch (_) { /* kept */ }
  let userIdSafe: any = intent.user_id || null;
  try { if (userIdSafe) { const uu = rows(await db.execute(sql`SELECT 1 FROM users WHERE id = ${userIdSafe} LIMIT 1`)); if (!uu.length) userIdSafe = null; } } catch (_) { /* kept */ }

  // application_number is varchar(20) UNIQUE. Step 6 works the number out from the applications that
  // exist when the person reaches it, so two people's forms can carry the same one, and the second
  // application's insert was refused. When the form's number is taken, or it has none, the form takes
  // its own (numberForForm in one-form.ts): made from the form's id, so every request for this form,
  // here or on the paid path, writes the same number. The next number of a yearly sequence, taken here
  // before, depended on when each request looked, so two requests for one form could write two numbers
  // and both be stored. Worked out BEFORE the checks for an existing application below: a request that
  // finds the number taken by the other request's application has looked after it was stored, and its
  // checks find it.
  const formNumber: string | null = d.applicationNumber ? String(d.applicationNumber).slice(0, 20) : null;
  let appNumSafe: string = formNumber || numberForForm(intent.id);
  try {
    if (formNumber && rows(await db.execute(sql`SELECT 1 FROM applications WHERE application_number = ${formNumber} LIMIT 1`)).length > 0) {
      appNumSafe = numberForForm(intent.id);
    }
  } catch (_) {
    // Not known whether it is taken: the form's own, as the paid path does, so a second request writes
    // the same number. Taken after all, the insert is refused and stored again under numberForForm().
  }
  const dupeEmail = String(d.email || intent.email || '').trim().toLowerCase();
  // The application this form already became: the waiver is noted on it, the form is spent, and its id
  // is the answer. Nothing is inserted and no second receipt is written.
  const takeExisting = async (existingId: string): Promise<string> => {
    if (opts.waiverGranted) {
      await db.execute(sql`
        UPDATE applications
        SET fee_waiver_granted = true,
            fee_waiver_reason = COALESCE(${opts.waiverReason || null}, fee_waiver_reason),
            fee_paid_at = COALESCE(fee_paid_at, NOW())
        WHERE id = ${existingId}
      `).catch(() => {});
    }
    await db.execute(sql`DELETE FROM application_intents WHERE id = ${intent.id}`).catch(() => {});
    return existingId;
  };
  // ONE FORM, ONE APPLICATION (src/lib/one-form.ts). The application another request for this same form
  // made: by the role, or by a number a request for it may have written together with its role title.
  const madeFromThisForm = () => applicationMadeFromForm({
    applicationNumbers: [formNumber, numberForForm(intent.id)],
    roleId: roleIdSafe, roleTitle: d.roleTitleSnapshot, userId: userIdSafe, email: dupeEmail, formWrittenAt: intent.created_at,
  });
  // ONE ACTIVE APPLICATION PER PERSON, ACROSS ROLES. No second application is created while another
  // is still being decided; the intent stays, so nothing the applicant wrote is lost.
  {
    const { activeApplicationFor } = await import('@/lib/reapply-eligibility');
    const act = await activeApplicationFor({ userId: userIdSafe, email: dupeEmail });
    if (act && (!roleIdSafe || act.roleId !== String(roleIdSafe))) {
      // Unless it is this form's own, made a moment ago by a second request for it: a form whose role
      // is gone stores no role, so its application reads as one for another role. Only an application
      // with no role can be that, and the one rule decides (applicationMadeFromForm(): a number of this
      // form and its role title), never the number alone: step 6 gives the same number to every form
      // first written before the next EDU-<year>- application is stored, and a form keeps it when step 6
      // rewrites it, so the person's form for another role can carry it. A look that fails refuses, as
      // before.
      if (!act.roleId) {
        const mine = await madeFromThisForm();
        if (mine.id) return await takeExisting(mine.id);
      }
      console.error('[fee-waiver] refused a second active application for intent', intent.id, '- active application', act.id);
      return null;
    }
  }
  if (roleIdSafe && (userIdSafe || dupeEmail)) {
    const { existingApplicationFor } = await import('@/lib/reapply-eligibility');
    const dupeId = await existingApplicationFor({ roleId: String(roleIdSafe), userId: userIdSafe, email: dupeEmail, formWrittenAt: intent.created_at });
    if (dupeId) return await takeExisting(dupeId);
  }

  const cut = (v: any, n: number) => (v == null ? null : String(v).slice(0, n));
  // No application made: the form is kept (the applicant is never lost) and the reason recorded.
  const keepForm = async (err: any): Promise<null> => {
    try { const { trackError } = await import('@/lib/logger'); await trackError('application.materialise_failed', err, { intentId, roleIdSafe, userIdSafe, appNumSafe, email: dupeEmail, reason: _lastError }); } catch (_) {}
    return null;
  };
  // Shared post-insert work: drop the intent + write the 0-value waiver receipt.
  const finalise = async (newId: string): Promise<string> => {
    await db.execute(sql`DELETE FROM application_intents WHERE id = ${intent.id}`).catch(() => {});
    // If this person was invited to apply, the invitation is now spent. Bookkeeping only, and it
    // runs after the application exists — a failure here must never cost somebody their application,
    // which is why markAppliedForEmail swallows its own errors.
    try {
      const { markAppliedForEmail } = await import('@/lib/hiring/invitations');
      await markAppliedForEmail(String(d.email || intent.email || ''), newId);
    } catch (_) { /* the module itself logs the reason */ }
    if (opts.waiverGranted) {
      const orderId = 'WAIVER-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      const notes = JSON.stringify({ waiver: true, waiverReason: opts.waiverReason || 'Application fee waived', breakdown: { baseInrPaise: 0, offerDiscountPaise: 0, netInrPaise: 0 } });
      await db.execute(sql`
        INSERT INTO payments (order_id, amount_paise, currency, status, purpose, reference_type, reference_id, user_id, email, notes)
        VALUES (${orderId}, 0, 'INR', 'paid', 'application_fee_waived', 'application', ${newId}, ${userIdSafe}, ${d.email || intent.email || null}, ${notes}::jsonb)
      `).catch(() => {});
    }
    return newId;
  };

  // The full insert, under the number given.
  const insertFull = (num: string | null) => db.execute(sql`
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
        fee_paid, fee_paid_at, fee_waiver_granted, fee_waiver_reason
      ) VALUES (
        ${num}, ${roleIdSafe}, ${userIdSafe},
        ${d.firstName || ''}, ${d.lastName || ''}, ${d.email || (intent.email || '')}, ${d.phone || ''},
        ${d.city || ''}, ${d.linkedin || null},
        ${d.portfolioUrl || ''}, ${d.photoUrl || null}, ${d.dob || null}, ${d.birthTime || null}, ${d.birthPlace || null},
        ${d.departmentSnapshot || null}, ${d.roleTitleSnapshot || ''}, ${d.level || null}, ${d.openToOther ?? false},
        ${d.education || null}, ${d.fieldOfStudy || null}, ${d.institution || null}, ${d.experienceBand || null}, ${d.experienceDescription || null},
        ${d.duolingoScore || null}, ${d.duolingoScreenshotUrl || null}, ${JSON.stringify(d.techSkills || {})}::jsonb,
        ${d.whyERA || null}, ${d.whyRole || null}, ${d.whyAIEdu || null}, ${d.intersection || null}, ${d.ambitious || null},
        ${d.ethicsExperience || null}, ${d.ethicsIdeal || null}, ${d.availability || null}, ${cut(d.engagementType, 100)}, ${cut(d.remoteComfort, 100)},
        ${d.compensation || null}, ${d.source || null}, 'submitted', ${JSON.stringify(d.rawSubmission || {})}::jsonb,
        ${d.ipAddress || null}, ${d.userAgent || null},
        ${opts.paid}, ${opts.paid || opts.waiverGranted ? sql`NOW()` : sql`NULL`},
        ${opts.waiverGranted}, ${opts.waiverReason || null}
      ) RETURNING id
    `);
  // The number for the inserts after a refusal (see below), or the one worked out above.
  let retryNumber: string = appNumSafe;
  try {
    let ins: any[];
    try {
      ins = rows(await insertFull(appNumSafe));
    } catch (first: any) {
      // ONE FORM, ONE APPLICATION (src/lib/one-form.ts). A refusal by the database's uniqueness is not
      // bad data, and the reduced inserts below are for bad data: the last of them stores no role, which
      // is how a second press of step 6 left a copy of the application with no role. The refused request
      // takes the application the other request made. When there is none, the number was somebody
      // else's, and the whole application is stored again under the form's own number; when the lookup
      // could not be made, nothing is inserted and the form is kept.
      if (!isUniqueRefusal(first)) throw first;
      _lastError = String(first?.cause?.message || first?.message || first || 'unknown error').slice(0, 300);
      const other = await madeFromThisForm();
      if (other.id) return await takeExisting(other.id);
      if (!other.checked) return await keepForm(first);
      retryNumber = numberForForm(intent.id);
      ins = rows(await insertFull(retryNumber));
    }
    const newId = ins[0]?.id as string | undefined;
    // The same closing work as the two fallbacks below: drop the intent, spend the invitation, write
    // the 0-value receipt. This path had its own copy without the invitation step, which went unseen
    // because this insert named a column that does not exist and always fell through to a fallback.
    return newId ? await finalise(newId) : null;
  } catch (e: any) {
    _lastError = String(e?.cause?.message || e?.message || e || 'unknown error').slice(0, 300);
    if (isUniqueRefusal(e)) {
      // The full insert under the form's own number was refused as well, by a request that finished in
      // between: its application is this form's. Never the reduced inserts after a unique refusal.
      const other = await madeFromThisForm();
      if (other.id) return await takeExisting(other.id);
      return await keepForm(e);
    }
    // FALLBACK 1 (minimal): mirrors payment-effects. `level` is dropped on purpose —
    // it is an enum, and a value outside role_level is the most common reason the rich
    // insert fails. Every NOT-NULL column is supplied; raw_submission keeps everything.
    try {
      const insMin = rows(await db.execute(sql`
        INSERT INTO applications (
          application_number, role_id, applicant_user_id,
          first_name, last_name, email, phone, city, portfolio_url,
          department_snapshot, role_title_snapshot,
          tech_skills, why_era, why_role, why_ai_edu, source, status, raw_submission,
          fee_paid, fee_paid_at, fee_waiver_granted, fee_waiver_reason
        ) VALUES (
          ${retryNumber}, ${roleIdSafe}, ${userIdSafe},
          ${cut(d.firstName, 100) || ''}, ${cut(d.lastName, 100) || ''}, ${cut(d.email || intent.email, 255) || ''}, ${cut(d.phone, 50) || ''}, ${cut(d.city, 120) || ''}, ${cut(d.portfolioUrl, 500) || ''},
          ${cut(d.departmentSnapshot, 120)}, ${cut(d.roleTitleSnapshot, 200) || ''},
          ${JSON.stringify(d.techSkills || {})}::jsonb, ${d.whyERA || null}, ${d.whyRole || null}, ${d.whyAIEdu || null}, ${cut(d.source, 120)}, 'submitted', ${JSON.stringify(d.rawSubmission || d)}::jsonb,
          ${opts.paid}, NOW(), ${opts.waiverGranted}, ${opts.waiverReason || null}
        ) RETURNING id`));
      const minId = insMin[0]?.id as string | undefined;
      if (minId) { try { const { trackError } = await import('@/lib/logger'); await trackError('application.materialise_recovered_minimal', e, { intentId, appId: minId }); } catch (_) {} return await finalise(minId); }
    } catch (e2: any) {
      if (isUniqueRefusal(e2)) {
        // Refused by the database's uniqueness: another request for this form finished in between, and
        // its application is taken, or somebody else's application took the number, and the form is kept
        // for the next attempt, which takes the form's own number. Never the bare insert, which stores no
        // role.
        _lastError = String(e2?.cause?.message || e2?.message || e2 || 'unknown error').slice(0, 300);
        const other = await madeFromThisForm();
        if (other.id) return await takeExisting(other.id);
        return await keepForm(e2);
      }
      // FALLBACK 2 (bare): only columns that cannot be null; no enum, no FK, no dates.
      // Practically cannot fail unless the schema itself is broken.
      try {
        // The number of the retry above, so a second request at the same moment writes the same one.
        const bareNum = retryNumber;
        const insBare = rows(await db.execute(sql`
          INSERT INTO applications (
            application_number, applicant_user_id,
            first_name, last_name, email, phone, city, portfolio_url,
            role_title_snapshot, status, raw_submission, fee_paid, fee_waiver_granted, fee_waiver_reason
          ) VALUES (
            ${bareNum}, ${userIdSafe},
            ${(d.firstName || '').toString().slice(0, 100)}, ${(d.lastName || '').toString().slice(0, 100)}, ${(d.email || intent.email || '').toString().slice(0, 255)}, ${(d.phone || '').toString().slice(0, 50)}, ${(d.city || '').toString().slice(0, 120)}, ${(d.portfolioUrl || '').toString().slice(0, 500)},
            ${(d.roleTitleSnapshot || 'Application').toString().slice(0, 200)}, 'submitted', ${JSON.stringify(d.rawSubmission || d)}::jsonb, ${opts.paid}, ${opts.waiverGranted}, ${opts.waiverReason || null}
          ) RETURNING id`));
        const bareId = insBare[0]?.id as string | undefined;
        if (bareId) { try { const { trackError } = await import('@/lib/logger'); await trackError('application.materialise_recovered_bare', e2, { intentId, appId: bareId }); } catch (_) {} return await finalise(bareId); }
      } catch (e3: any) {
        _lastError = String(e3?.cause?.message || e3?.message || e3 || 'unknown error').slice(0, 300);
        if (isUniqueRefusal(e3)) {
          const other = await madeFromThisForm();
          if (other.id) return await takeExisting(other.id);
        }
      }
    }
    // Every insert failed — keep the intent (never lose the applicant) + record why.
    return await keepForm(e);
  }
}
