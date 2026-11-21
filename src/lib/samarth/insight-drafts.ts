// STARTER DRAFTS for the SAMARTH insights programme. PURE DATA.
//
// These are AI-ASSISTED DRAFTS, NOT PUBLISHED ARTICLES. "Load starter drafts" on
// /admin/samarth/insights copies them into samarth_articles with status 'draft' and ai_assisted
// true. None of them reaches the public site until a named person has reviewed it for accuracy,
// edited it as needed and published it (src/lib/samarth/insights.ts enforces the order). The
// author line printed on a published article is the reviewer's choice, and the page states that
// the draft was prepared with AI assistance.
//
// Body format: the safe markdown subset rendered by src/lib/content-render.ts (mdLite).

export interface InsightDraft {
  slug: string;
  title: string;
  summary: string;
  kind: 'guide' | 'explainer' | 'methodology';
  audience: string;
  searchIntent: string;
  relatedTopics: string[];
  body: string;
}

export const INSIGHT_DRAFTS: readonly InsightDraft[] = [
  {
    slug: 'how-to-estimate-the-cost-of-a-software-project',
    title: 'How to estimate the cost of a software project',
    summary: 'What actually drives the cost of software, why early estimates are ranges, and how to keep a first project small enough to price with confidence.',
    kind: 'guide', audience: 'Small businesses, startups and growing companies', searchIntent: 'how to estimate software development cost',
    relatedTopics: ['web-and-mobile-applications', 'mvp-development', 'technology-consultancy'],
    body: `## Cost follows scope, not technology

The largest driver of a software project's cost is what the software has to do, and how much of that is still unknown when the estimate is made. The choice of programming language or framework matters far less than the number of user types, the number of systems it must connect to, the rules it must follow and the amount of data it must move.

## Write down what it must do, in order

Before asking anyone for a figure, list what the software must do, most important first. For each item, note who uses it and what they do today. Then draw a line: everything above it is the first release, everything below it can wait. Most budgets go wrong because the line was never drawn.

## Expect a range, and watch it narrow

An honest early estimate is a range. It narrows as requirements become clear, as integrations are tested and as the first release is used. A precise figure given before anyone has understood the problem usually means the uncertainty has been hidden rather than removed.

## Things that add cost quietly

- Integrations with other systems, especially old ones without documentation
- Several kinds of user, each with different permissions
- Regulatory requirements such as data protection, audit trails or accessibility
- Data migration from spreadsheets or a previous system
- Supporting older phones, browsers or poor connections

## Remember the cost after launch

Hosting, licences, security updates, monitoring, maintenance and support continue after the build. Over several years they often exceed the build itself. Ask for them to be estimated too.

## Two ways to keep cost under control

Build the smallest first version that is genuinely useful, and pay per phase. Each phase is then priced with what the previous one taught, and you can stop after any phase with something that works.

## How SAMARTH approaches it

SAMARTH starts every project with a consultation, then writes a scope with deliverables, exclusions and assumptions. A clearly defined first release is quoted at a fixed price; larger work is quoted phase by phase.`,
  },
  {
    slug: 'how-to-choose-a-software-development-partner',
    title: 'How to choose a software development partner',
    summary: 'The questions that separate a partner who understands your problem from one who is selling a solution, and the terms to check before you sign.',
    kind: 'guide', audience: 'Founders, small businesses and institutions', searchIntent: 'how to choose a software development partner',
    relatedTopics: ['web-and-mobile-applications', 'enterprise-software', 'technology-consultancy'],
    body: `## Look for questions before answers

In a first meeting, a good partner asks more than they tell. They want to know who will use the software, what happens today, what has been tried and what success looks like. A partner who proposes a solution before understanding the problem is guessing.

## Ask who will do the work

Ask who will actually design, build and test your software, and whether the people in the meeting will be involved. Ask how many other projects those people are working on.

## Ask how you will see progress

Working software shown at regular intervals tells you more than status reports. Ask how often you will see something that runs, and whether you can try it yourself.

## Check the terms that matter later

- Who owns the code, the designs and the data
- What happens if you part ways, and what you receive
- Whether another team could maintain the system from the documentation
- How changes in scope are priced and approved
- What support is offered after launch, and at what cost

## Start with something small

A partner willing to begin with a small, bounded piece of work lets you judge them on results rather than on a proposal. Be cautious of anyone who insists on a large commitment first, or who promises a timeline before the requirements are understood.

## How SAMARTH approaches it

SAMARTH begins with a consultation and a written scope. Quotations state who is responsible for each part of the work, which parts, if any, are subcontracted, and how ownership and licensing are handled. Systems are documented and handed over so another team could run them.`,
  },
  {
    slug: 'what-to-prepare-before-a-technology-consultation',
    title: 'What to prepare before a technology consultation',
    summary: 'A short checklist that turns a first consultation from introductions into decisions, whatever the size of your organisation.',
    kind: 'explainer', audience: 'Anyone booking a consultation', searchIntent: 'what information is needed before project estimation',
    relatedTopics: ['technology-consultancy'],
    body: `## Why preparation matters

A consultation is most useful when the time goes on your problem rather than on background. Half an hour of preparation usually makes the difference between general advice and a clear next step.

## The checklist

- **The problem in a few sentences.** What is not working, for whom, and since when.
- **What you use today.** The software, spreadsheets and paper processes involved, and roughly what they cost.
- **Who is affected.** The people who would use a new system, and the people who would approve it.
- **Constraints.** Deadlines, a budget range if you are comfortable sharing one, security or data-protection rules, and any procurement process you must follow.
- **What success looks like.** A measurable outcome, such as hours saved each week, fewer errors, or enquiries received.
- **Material to look at.** Links to documents, screenshots, designs or sample data. Share links rather than attachments.

## If you do not have all of it

Gaps are normal. Part of the consultation is identifying what is missing and how to find it out cheaply. Bring what you have.

## After the consultation

You should leave knowing whether anything needs to be done, what the smallest sensible next step is, and how it would be priced. If nothing needs to be done, a good consultant says so.`,
  },
  {
    slug: 'planning-a-digital-transformation-for-a-university-or-school',
    title: 'Planning a digital transformation for a university or school',
    summary: 'How institutions can sequence systems, data and change so that staff adopt them, students benefit and academic decisions stay with people.',
    kind: 'guide', audience: 'Schools, colleges and universities', searchIntent: 'university digital transformation planning',
    relatedTopics: ['education-technology', 'research-infrastructure', 'data-and-analytics'],
    body: `## Start with how the institution runs

Map the real processes first: admissions, enrolment, timetabling, teaching, examinations, results, fees, records and research administration. For each, note which system or spreadsheet holds the data and where staff re-enter the same information. Those re-entries are where most errors and most wasted time come from.

## Choose the first system by value and risk

The best first step is usually the system that removes the most manual work or the most risk to student records. It should deliver something staff can use within months, not years.

## Settle data and responsibilities early

Decide who owns each kind of data, how long it is kept, who may see it and what must be reported to regulators. These decisions shape every system choice that follows, and are much harder to change later.

## Plan for adoption, not installation

Most institutional systems that fail do so because people do not use them. Involve administrators and faculty from the start, train them on their own processes, and keep the old way available until the new one is trusted.

## Keep academic judgement with people

Automated tools can help with marking, plagiarism checks or identifying students who need support. Their output should inform an examiner or an adviser, never replace one, and their limits should be documented.

## Sequence the rest

Once the foundation is in place, integrate the remaining systems in phases, each with a measurable improvement. Revisit the plan after each phase.

## How SAMARTH approaches it

EduRankAI builds and runs its own learning, assessment and institutional platforms. SAMARTH starts with a consultation and an assessment of how the institution runs, then delivers in phases under the institution's procurement rules.`,
  },
  {
    slug: 'starting-small-with-automation-in-a-small-business',
    title: 'Starting small with automation in a small business',
    summary: 'How a small team can find the one process worth automating, measure the saving, and avoid paying for automation that does not pay back.',
    kind: 'guide', audience: 'Small and family-run businesses', searchIntent: 'business process automation for small business',
    relatedTopics: ['business-process-automation', 'websites', 'technology-consultancy'],
    body: `## Pick one process

Automation pays back fastest when it starts with a single process that happens often, follows the same steps each time and currently involves copying information by hand. Typical examples are entering orders, sending invoices, chasing approvals and building the weekly report.

## Measure it first

Before changing anything, time the process for a week: how often it happens, how long each takes, and how often it goes wrong. Without this, nobody can say whether the automation was worth it.

## Use what you already have

Many small businesses already pay for software that can do more than they use. Connecting existing tools is often cheaper and more reliable than buying something new.

## Keep a person in the loop where it matters

Steps that involve money, customers or legal obligations should keep a human approval. Automation should prepare the work and leave the decision to a person.

## Plan for when it fails

Every automation fails sometimes. Write down who notices, how, and what they do. A one-page runbook prevents a small failure from becoming a lost order.

## Then decide on the next one

After a few weeks, compare the measured time and errors with the starting point. If the saving is real, choose the next process. If it is not, stop.

## How SAMARTH approaches it

SAMARTH starts with a consultation, then usually automates one process as a fixed-scope assignment, with any further processes quoted separately.`,
  },
];
