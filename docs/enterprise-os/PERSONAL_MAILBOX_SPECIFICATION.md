# Personal mailbox specification (saved from the owner's message of 2026-12-31)

Saved as the owner asked, so that no session depends on memory for it. The text below is the owner's,
unchanged except that each numbered section is a heading carrying a requirement id (PM-1 to PM-7), which
[REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) uses.

The owner sent it the same evening as Directives XXIV and XXV, with this request, restated: people receive
their EduRankAI mail, but late, and should also receive it in their personal mailbox, if possible through the
company's own mail server and keeping the EduRankAI name.

---

Implement mandatory Gmail integration throughout EduRankAI
HRMS and Connect for all existing and future personnel.

## PM-1. MANDATORY CONNECTION

- Require verified personal Gmail linking during onboarding.
- Existing personnel must connect upon their next login.
- Provide a guided Google OAuth connection interface.
- Prevent completion of onboarding until verified.
- Provide account recovery and reconnection facilities.

## PM-2. PERMISSIONS

- Request Google identity and email verification.
- Request gmail.send separately for authorised outbound sending.
- Never request personal inbox reading, modification, deletion,
  contacts or Google Drive access.
- Never collect Google passwords.

## PM-3. DUAL NOTIFICATION DELIVERY

- Every official notification must reach both the employee's
  EduRankAI account and verified personal Gmail.
- Include tasks, deadlines, meetings, attendance, leave,
  approvals, warnings, assessments, announcements, training,
  onboarding, exit procedures and all future HRMS modules.
- Trigger immediate notifications for incoming official emails.
- Confidential communications must provide secure authenticated
  links instead of exposing sensitive contents externally.
- Deliver independently to both destinations.
- Prevent duplicates and forwarding loops.

## PM-4. OUTBOUND EMAIL

- Support individual Gmail OAuth send-only authorisation.
- Preserve verified @edurankai.in sender identities.
- Provide guided Gmail Send As configuration where required.
- Never silently substitute a personal sender address.
- Do not use employee accounts to distribute unrelated
  organisational emails or bypass provider limits.

## PM-5. ADMINISTRATION

- Track connected, unconnected, revoked and failed accounts.
- Provide delivery timestamps, failure logs, retries and alerts.
- Automatically revoke integration upon employee exit.
- Require reverification whenever linked Gmail changes.

## PM-6. COST

- Use existing infrastructure and free-tier services exclusively.
- No paid Google Workspace dependency.
- No paid SMTP subscription or automatic paid upgrades.
- Enforce quotas and queue excess messages.
- Report any unavoidable infrastructure costs before proceeding.

## PM-7. IMPLEMENTATION

- Audit existing Connect, authentication, HRMS and notification
  infrastructure before making changes.
- Preserve existing functionality and design.
- Implement responsive mobile, tablet and desktop interfaces.
- Test all roles, notification types, delivery failures,
  reconnection and offboarding.
- Report actual delivery latency and remaining limitations.
