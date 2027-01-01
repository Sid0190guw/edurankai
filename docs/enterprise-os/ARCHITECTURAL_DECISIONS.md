# Architectural decisions

Each decision, why it was taken, and what would change it. Newest last. A decision that changes access
was approved by the owner first (AD-1).

## AD-1. Organisation, authorisation and workflow stay three independent layers

Who reports to whom, what a person may do, and how a request moves are decided in separate places
(`src/lib/org-graph.ts`, `src/lib/auth/permissions.ts`, `src/lib/workflow.ts`). A change to effective
access, tightening or broadening, stops for the owner's approval with current behaviour, proposed
behaviour, who is affected and the business impact.

## AD-2. No schema change on a request in production

Tables are created by **Create module tables** on `/admin/setup` (the list in
`src/lib/bootstrap-modules.ts`) or by a file the owner pastes into the SQL editor. Every reader handles a
table that is not there yet and says so, rather than showing an empty list as if it were real.

## AD-3. Hiring decision deadlines (XX-H)

The owner's rule: a hiring up to mid level is completed within 15 working days, above it within at most
28 days, depending on the position's place in that order and on priority, or it is rejected
automatically. Where the instruction left room:

- **Completed means an outcome.** An offer, a hire, a rejection or a withdrawal stops the clock. Moving
  between review, task and interview does not.
- **28 means working days.** Reading it as calendar days would close a C-level hiring after about 20
  working days. Closing too early cannot be undone; closing late can be corrected.
- **The order of positions.** Up to mid level (Apprentice, Intern, Junior, Mid) 15, Senior 20, Lead 24,
  C level 28 working days for a Normal posting. The owner set 15 and 28; 20 and 24 are proposals.
- **Priority.** Per posting: Normal (the windows above), High (10, 15, 18, 21) and Urgent (7, 10, 12,
  14). Proposals, editable by the owner on `/admin/recruitment/deadlines`. A higher priority never waits
  longer than a lower one.
- **Working days** are Monday to Friday, less organisation-wide holidays that are not optional.
- **When the clock starts.** The later of the submission (or the fee payment, when that came later) and
  the day the owner tells the clock to count from. An application already waiting when the clock is
  switched on gets its whole window from that day, so nobody is closed for time that passed before the
  rule existed.
- **Switched off until the owner turns it on.** Automatic rejection is an employment decision taken by
  software, which the directive allows only behind its approval safeguards. Until the owner switches it
  on, the clock closes nothing and the page shows what it would close.
- **Only the owner changes it.** The switch, the windows, a posting's priority and an application's extra
  days (up to 30, with a reason) need `settings.edit`. Letting HR set priorities or extend deadlines would
  be an access change for the owner to approve first.
- **Fail safe.** Nothing closes when the settings, the holiday calendar or the position's level cannot be
  read, or when the clock's own tables cannot be joined.
- **One statement closes an application,** and it asks again, at the moment of writing, everything the
  decision rested on: the status it was read in, the settings version, the extension, the priority and
  the level. Anything that changed is left for the next run.
- **Not a judgement.** The candidate is told in their thread and by email that the application closed
  because no decision was recorded in time, not because of anything in it, and that they may reply. The
  person who held it is recorded with the closure and reported to the owner, never sanctioned by it.
- **A reopened application is left alone.** If a person reopens an application the clock closed, the
  clock does not close it again.
- **At most 40 closures a run,** oldest deadline first, so the emails stay inside what the mail server
  accepts. The rest close on the following runs, and the run reports how many are left.

What would change it: the owner confirming or changing the proposed numbers (on the page, no code
change), or deciding that HR may set priorities or grant extensions (an access change).

## AD-4. Conferencing media infrastructure: not chosen yet

Today's meetings connect every participant to every other directly, with signalling over Postgres and a
public STUN server. That is enough for small calls and nothing more: there is no selective forwarding
server for group calls, webinars or server-side recording. Choosing one is a spending decision (servers,
bandwidth, storage) that the directive reserves for the owner (XX-36). Until it is taken, conferencing work
stays on what does not depend on it: scheduling, calendar entries, attendance records and governance.

**Decided 2026-12-26, on the owner's word that two to five people is enough for now:** the direct mesh is
made reliable for that size rather than replaced (`public/meet-mesh.js` version 2). A TURN relay, for
networks that block direct connections, is an optional connector under the sovereignty rule: the code reads
`MEET_TURN_URLS` and a shared secret or fixed credentials, issues short-lived credentials to signed-in
callers only, and does nothing at all until the owner configures a relay. The forwarding server is still
not chosen.

## AD-5. Forms build on the existing form builder, not on the talent tables

`/admin/forms`, `/f/[slug]` and `src/lib/forms/` are extended for Directive XX's forms platform. The
`tos_form_*` tables belong to one of the two talent systems the owner has not yet chosen between, and are
not built on.

## AD-6. One decision registry, built on the governance ledger (proposed; the owner confirms)

Directive XXII asks for one register of every decision: who decided, under which authority, why, what
was recommended and what followed. Decisions are recorded today in five places: the governance ledger
`hgov_decision_log` (`src/lib/horizon/governance/ledger.ts`), the recommendation log `ai_recommendations`
and `ai_human_decisions` (`src/lib/ai-boundary.ts`), `hiring_decisions`, the action log `audit_log`
(`src/lib/audit.ts`) and the approval steps of `src/lib/workflow.ts`. The registry is built on the
governance ledger, the only one whose subject is generic and which already refuses a decider who is not
an active person and a decision with no reason. The others keep their jobs and are linked by reference,
never copied: the action log stays the record of actions, the workflow's steps supply the approval chain
and under which authority each step was taken, `hiring_decisions` stays the hiring record, and the
recommendation log stays where recommendations are kept. Nothing new is written to `ai_human_decisions`.
The ledger needs one additive change the owner runs (its `agreed_with_system` column must allow a
decision no recommendation preceded). [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md), XXII slices B1
and B2, has the detail.

Slice B1 is built on this decision (#92). It changes nothing anybody sees: the writer is switched off.
Slice B2 records the AI boundary's six decisions there and stops writing `ai_human_decisions`, which is
kept and read beside it for the rows it holds; nothing calls those guards until B3. If the owner decides
otherwise, `db/decision-registry-rollback.sql` removes it while no decision has been recorded.

## AD-7. An HR partner assignment is information, not access (proposed; the owner confirms)

Directive XXIII asks that every person have an identifiable HR partner, with primary, secondary and
escalation partners allocated by entity, business, department, domain, team or person. The register
(`hr_partner_assignments`, XXIII slice J1) records who a person's partner is, from when, and by which
scope, resolved from the organisation graph so that a department's partner covers its teams unless a team
has its own. Entity, business and domain become scopes once they are modelled; the graph has none of them
today. It grants nothing: what an HR person can open stays decided by the authorisation layer
(AD-1), as it is today for HR desk holders. Making an assignment widen or narrow what its holder can open
would be an access change, and waits for the owner's decision. The people-care requests, leave routing,
follow-ups and the exit case manager read the register to know whom to notify. Routing a person's HR
tickets or onboarding steps to their partner waits for the same decision, because a ticket's assignee can
read and work it.

Slice J1 is built on this decision (#94). The register writes only its own table: no
organisation-graph edge, no ticket and no onboarding step, and nothing that decides what anybody may open
reads it. A partner must hold the HR desk already, so naming one gives them nothing they did not have.
If the owner decides otherwise, `db/hr-partner-register-rollback.sql` removes the table.
[BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md), "Directive XXIII", has the detail.

## AD-8. A requirement is seen only by the people named on it (proposed; the owner confirms)

Directive XXIII asks for one register of the organisation's requirements, routed by their nature, and says that
confidential HR support information is not shown to people not entitled to it (XXIII-47). A requirement can
carry exactly that: a person's professional difficulty, a skill they lack, a team's shortage, a security gap.
So the registry (`org_requirements`, XXIII slice N1) has no standing permission over every requirement. Each one
is seen, and acted on, only by the people named on it: whoever raised it, the person it is about, the person
accountable for it, whoever carries it out, and the people its route named from the organisation graph. Every read
of a requirement's row, the list, its page, and the reads before and inside a write, asks for exactly those rows in
its WHERE clause, and each write checks the person again against a fresh read of the row, under a lock. Somebody
not named on one is told what they would be told if it did not exist, so the registry does not say which
requirements exist, and nothing about the people on it is looked up for them. A requirement is handed or assigned
only to somebody the person can already see in the organisation graph, or somebody named on it.

Of the people named on it, only the people its route named decide it (approve, reject or defer it). The person
accountable answers for it and moves it on, but can hand it to anybody they can see, so a decision by whoever holds
it would let them choose who approves it. Once it is approved, its details stand: a change goes back to the people
who decide it. Being named on a route gives that requirement and nothing else, and nothing that decides what
anybody may open reads the registry (AD-1). The tables themselves are closed to the database's API roles
(row security on, their privileges taken away), so the application is the only way in. The founder's view of
every requirement, aggregate where it concerns people, is slice N5.

Slice N1 is built on this decision (#95). It grants no capability and changes no existing
permission. If the owner decides that some office sees every requirement, that is a capability of its own in
the authorisation layer, and the readers gain one condition.

## AD-9. A document is read, not kept (proposed; the owner confirms)

Directives XXIV and XXV ask for organisational documents to become proposals: plans, structures, onboarding
requirements and resumes turned into teams, positions, tasks and forms. XXIV-2 also asks for the original files to be
kept with their versions. The project's standing rule is that documents are never uploaded: they are links, and only a
small photo is uploaded.

So a document is read where it is opened, in the person's browser, by parsers the site serves itself. What reaches the
server is what was read from it: the text, a hash of the file, its name and version, and who gave it, from which
position and when. The file stays with the person. A proposal made from it cites its place in the text (page,
paragraph, sheet or cell), so the trail from a task or a position back to the document survives without the file.
The hash shows whether a file someone holds later is the one that was read.

Nothing read from a document acts by itself. It is a proposal that a person edits and confirms. Each confirmed item
is carried out by the writer that already owns it (`createTask()`, `createTeam()`, `createPosition()`,
`assignEmployee()`, `raiseRequirement()`), which checks the person's authority as it does for anything typed by hand.
A document's words are data: they never reach a permission check, or a model's instructions.

Documents are read without a model first: headings, lists and tables. A language model is used only where the owner
allows document text to be sent to one (owner decision 2 of XXIV and XXV), and then through the gateway
(`src/lib/llm/gateway.ts`) and its usage log.

What would change it: the owner deciding that documents may be uploaded (owner decision 1 of XXIV and XXV, which
extends XXI's decision 5). Keeping original files would then need three things that do not exist for documents today:
storage that is private by default, a retention period, and a purpose check on each read.

## AD-10. Personal mailbox delivery uses a proven address, not a mailbox connection (proposed; the owner confirms)

On 2026-12-31 the owner asked that people receive their EduRankAI mail in their personal mailbox too, through the
company's own mail server and under the EduRankAI name. The specification sent with the request asks for each
person's personal account to be connected with a send-only permission (PM-1, PM-2, PM-4). XXIV-38 draws the line:
where delivery is the only need, use a verified destination address and no mailbox permission.

So delivery to a personal mailbox is a send from the company's own server to an address the person has proved is
theirs with a code (#105). Each person is asked for that address at sign-in (#106). Nothing reads a personal mailbox,
holds its password or sends as the person, and the address is shown to nobody else.

Sending through each person's own account is not built, because each way of doing it breaks another rule of the same
texts:

- Keeping the @edurankai.in sender through a personal account needs a password for the company's mail server entered
  into that account. XXIV-37 forbids that.
- Without that password, the mail leaves from the personal address. PM-4 forbids that.
- The provider treats the send permission as sensitive. An application that asks for it must pass the provider's
  verification, with a published privacy policy and a review.
- Each person's account has its own sending limits. PM-4 says those must not carry organisational mail.

What would change it: the owner deciding to build the connection anyway (owner decision 4 of XXIV and XXV), knowing
the above.
