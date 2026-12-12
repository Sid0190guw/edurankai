// src/lib/hr/offer-letter-doc.ts — THE OFFER LETTER. One document, read on screen, printed and previewed.
//
// WHY THIS EXISTS. There were three offer letters. The candidate's page drew one, "Download PDF" drew
// a second from its own script, and the admin "Preview / Download PDF" drew a third in the browser
// from the application rather than from the saved letter. They disagreed about the design and about
// the facts. Now every surface calls buildOfferDoc() for what the letter says and offerLetterHtml()
// for how it looks, and printing prints the same element that is on the screen.
//
// THE LETTER IS VERSIONED, AND A SIGNED LETTER IS FROZEN. It is rendered from its record each time
// somebody opens it, so editing a clause here would otherwise appear inside letters people signed
// months ago. Three rules prevent that:
//   1. a letter saved from now on is stamped content.termsVersion = OFFER_TERMS_VERSION;
//   2. a letter with no stamp is LEGACY: it keeps the sentences and the hours it was issued with and
//      never gains the clauses below;
//   3. on signing, the whole built document is stored on the record (content.signedDoc) and a signed
//      letter is always rendered from that copy.
//
// PURE. No database and no request. Field values are plain text and are escaped here; **bold** in our
// own template strings is the only markup a sentence can carry.
import { decideOfferTemplate, renderOfferLetter, type AgreedFields, type OfferTemplateDecision, type RenderedOffer } from '@/lib/offer-templates';
import {
  ENGAGEMENT_POLICIES, LEGACY_POLICIES, resolveEngagementPolicy, isInternshipPolicy, withAgreedDuration,
  weeksFromDuration, shortCommitment, describeCommitment, describeProgrammeTotal, formatMinutesShort, formatMinutes,
  INTERN_WORD, WELLBEING_ASSESSED_AS, type EngagementPolicy,
} from '@/lib/engagement-policy';
import { parseDuration, endDateFor } from '@/lib/hr/completion-rules';
import { BRAND, esc, longDate } from '@/lib/hr/brand-doc';

/** Stamped on every letter saved from 2026-12. Raise it when a clause changes meaning. */
export const OFFER_TERMS_VERSION = '2026-12';

export interface DocFact { label: string; value: string; note?: string }
export interface DocClause { title: string; text: string[] }
export interface DocSection { title: string; paras: string[]; clauses?: DocClause[] }

/** What the letter says. Everything here is text; nothing is markup. */
export interface OfferDoc {
  termsVersion: string;
  refNumber: string;
  offerDate: string;
  candidateName: string;
  candidateEmail: string;
  candidatePhone: string;
  candidateCity: string;
  subject: string;
  opening: string[];
  facts: DocFact[];
  sections: DocSection[];
  signatoryName: string;
  signatoryTitle: string;
  integrityHash: string;
}

export interface BuiltOffer {
  doc: OfferDoc;
  legacy: boolean;
  letter: RenderedOffer;
  decision: OfferTemplateDecision;
  policy: EngagementPolicy;
}

const t = (v: unknown): string => String(v ?? '').trim();
const firstNameOf = (name: string): string => t(name).split(/\s+/)[0] || '';

/**
 * Hours somebody actually wrote down: "4 hours a day, 5 days a week", "20 hours per week". Returns
 * minutes a week, or null when the text does not say enough to be sure.
 */
export function weeklyMinutesFromText(text: string | null | undefined): number | null {
  const s = t(text).toLowerCase();
  if (!s) return null;
  const perWeek = /(\d+(?:\.\d+)?)\s*(?:h|hrs?|hours?)\s*(?:a|per|\/|each)\s*(?:week|wk)/.exec(s);
  if (perWeek) return Math.round(Number(perWeek[1]) * 60);
  const perDay = /(\d+(?:\.\d+)?)\s*(?:h|hrs?|hours?)(?:\s*(\d{1,2})\s*m(?:in(?:utes?)?)?)?\s*(?:a|per|\/|each)\s*day/.exec(s);
  const days = /(\d)\s*days?\s*(?:a|per|\/|each)\s*(?:week|wk)/.exec(s);
  if (!perDay || !days) return null;
  return Math.round((Number(perDay[1]) * 60 + Number(perDay[2] || 0)) * Number(days[1]));
}

/** "About 468 hours over 13 weeks", from the week and the agreed duration. Empty when either is unknown. */
export function programmeHours(weeklyMinutes: number | null, duration: string): string {
  const weeks = weeksFromDuration(duration);
  if (!weeklyMinutes || !weeks) return '';
  return 'About ' + Math.round((weeklyMinutes * weeks) / 60) + ' hours over ' + weeks + ' weeks';
}

/* ------------------------------------------------------------------------------------- the terms */

/**
 * THE CLAUSES, for letters from OFFER_TERMS_VERSION on. They restate in the letter itself what the
 * Recruitment and Work Policy already binds everybody to, and add two things the founder asked for:
 * the letter is private, and controlled programmes carry their own rules.
 *
 * Two clauses protect the person as well as the company and must stay: what the letter may be shown
 * to (an adviser, a university, a bank, a visa office), and that nothing here stops anybody reporting
 * a crime or a safety concern. A confidentiality clause without those is the kind a court sets aside.
 *
 * COUNSEL SHOULD APPROVE EVERY CHANGE TO THIS LIST.
 */
export function offerClauses(kind: 'trainee' | 'staff'): DocClause[] {
  const notice = kind === 'trainee' ? 'seven days' : 'the notice period in the policy, or any longer period stated above,';
  return [
    { title: 'Confidentiality', text: [
      'Your work will give you access to information that is not public: code, models, data, designs, research, programme details, and information about our partners, clients and colleagues. Keep it confidential, use it only for your work here, and return or delete it when we ask and when you leave. This duty begins when you accept this letter and continues after your engagement ends.',
    ] },
    { title: 'This letter is private', text: [
      'Do not publish this letter, or any image, extract or description of its terms, on social media, forums, job boards, group chats or in the press. This applies during your engagement and after it.',
      'You may show it in confidence to your family, a legal or financial adviser, your university or placement office, a bank, a visa or government office, or an employer checking your record. You may say publicly that you work here, with your role and dates, unless the next clause applies to you.',
    ] },
    { title: 'Controlled and national-interest work', text: [
      'Some programmes involve critical technology, including nuclear and aerospace engineering. If you are assigned to one, you start only after EduRankAI clears you in writing and you sign any further undertaking the programme requires.',
      'On that work, do not disclose the programme, its partners, its location or your part in it to anyone outside the cleared team. Do not publish, present, post or add any of it to a portfolio or repository without a written release. Do not put any of it on a personal device or account, or into an outside software, cloud or AI service. Report any loss, leak or approach to HR the same day.',
      'Indian laws on official secrets, atomic energy and export control may apply to you personally. We refer serious breaches to the authorities.',
    ] },
    { title: 'Ownership of work', text: [
      'What you create in the course of your engagement, or with our information or equipment, belongs to EduRankAI, and you assign those rights to us. What you created before you joined, or independently of your work here, stays yours. If it is close to our work, tell HR before you start.',
    ] },
    { title: 'Conduct and other commitments', text: [
      'You agree to follow the Recruitment and Work Policy and Code of Conduct at edurankai.in/policy/recruitment. If a concern is raised about your conduct you receive it in writing, you can answer it, and you can appeal. Tell HR before you take on other work that could conflict with this engagement.',
    ] },
    { title: 'Ending the engagement', text: [
      'You may resign by giving ' + notice + ' written notice. EduRankAI may end the engagement under the terms of the policy. Hand over your work, return our property and give up access on your last day. The clauses on confidentiality, the privacy of this letter, controlled work and ownership continue afterwards.',
    ] },
    { title: 'Breach', text: [
      'Breaking the clauses on confidentiality, the privacy of this letter, controlled work or ownership can end your engagement immediately, without a certificate or reference. EduRankAI may also seek an injunction, damages and any other remedy the law allows.',
    ] },
    { title: 'What this letter does not restrict', text: [
      'Nothing here stops you from reporting a crime, harassment or a safety concern to a public authority, giving evidence, or taking legal advice.',
    ] },
    { title: 'Law', text: [
      'This letter and the policies it names are the whole agreement between us, and change only in writing. It is governed by the laws of India, and the courts at Guwahati, Assam have jurisdiction.',
    ] },
  ];
}

export const BEFORE_YOU_SIGN =
  'Read this letter in full before you sign it. If anything is unclear or does not match what you agreed, ask HR first and wait for the written answer. Once you sign, this letter is legally binding on you and on EduRankAI.';

/* ----------------------------------------------------------------------------------- the builder */

export interface BuildOfferInput {
  /** offer_letters.content, or the fields of a form being previewed. */
  content: Record<string, any>;
  /** applications.level, when the content itself carries none. */
  level?: string | null;
  templateType?: string | null;
  refNumber?: string | null;
  integrityHash?: string | null;
  /** The issuing house, when a partner brand issues the letter. Defaults to EduRankAI. */
  org?: string | null;
  /** Row columns, used only where the content is missing a value. */
  row?: { candidateName?: string | null; candidateEmail?: string | null; roleTitle?: string | null; department?: string | null; offerDate?: string | null; joiningDate?: string | null; expiryDate?: string | null; responseDeadline?: string | null } | null;
}

/**
 * The working-time policy for this letter.
 *
 * A letter that is not a trainee programme must never inherit trainee hours, whatever the level field
 * says: that put "unpaid internship" into a Chief Officer's offer once. All three fields are read.
 */
function policyFor(level: string | null, employmentType: string, roleTitle: string, legacy: boolean): EngagementPolicy {
  const resolved = resolveEngagementPolicy({ level, engagementType: employmentType, roleTitle });
  const declared = [employmentType, level, roleTitle].map((v) => t(v)).join(' ');
  const trainee = INTERN_WORD.test(declared) || /\bapprentice/i.test(declared);
  if (isInternshipPolicy(resolved) && !trainee) return ENGAGEMENT_POLICIES['Mid'];
  return (legacy && LEGACY_POLICIES[resolved.level]) || resolved;
}

export function buildOfferDoc(i: BuildOfferInput): BuiltOffer {
  const c = i.content || {};
  const r = i.row || {};
  const legacy = !t(c.termsVersion);
  const level = t(c.level) || t(i.level) || null;
  const roleTitle = t(c.roleTitle) || t(r.roleTitle);
  const department = t(c.department) || t(r.department);
  const employmentType = t(c.employmentType);
  const duration = t(c.duration);
  const candidateName = t(c.candidateName) || t(r.candidateName);
  const joining = t(c.joiningDate) || t(r.joiningDate);
  const basePolicy = policyFor(level, employmentType, roleTitle, legacy);
  const policy = withAgreedDuration(basePolicy, duration);

  const recorded = t(c.hoursCommitment);
  const hours = legacy ? legacyHours(recorded, basePolicy) : (recorded || shortCommitment(policy));

  const fields: AgreedFields = {
    level, roleTitle, employmentType, department, duration,
    workMode: t(c.workMode),
    hoursCommitment: hours,
    joiningDate: joining ? longDate(joining) : '',
    reportingTo: t(c.reportingTo),
    compensation: t(c.compensation),
    candidateName,
    org: t(i.org) || 'EduRankAI',
  };
  const decision = decideOfferTemplate(fields, i.templateType ?? c.templateType);
  const letter = renderOfferLetter(fields, decision);

  const facts: DocFact[] = [];
  const add = (label: string, value: string, note?: string) => { if (value) facts.push({ label, value, note }); };
  const shows = (k: string) => letter.summaryKeys.indexOf(k as any) !== -1;
  add('Role', roleTitle);
  add('Team', department);
  add('Engagement', letter.engagementLabel);
  add('Reports to', fields.reportingTo || '');
  add('Place of work', fields.workMode || '');
  add('Starts', fields.joiningDate || '');
  if (shows('duration')) add('Duration', duration);
  const trainee = letter.engagement === 'internship' || letter.engagement === 'apprenticeship';
  if (!legacy && trainee && joining && duration) {
    const d = parseDuration(duration);
    const end = d ? endDateFor(joining, d) : null;
    if (end) add('Ends', longDate(end), 'Moves later by each day of leave taken.');
  }
  if (shows('hoursCommitment')) {
    const weekly = weeklyMinutesFromText(recorded) ?? (recorded && recorded !== shortCommitment(basePolicy) ? null : policy.totalMinutesPerWeek);
    add('Working time', hours, !legacy && trainee ? programmeHours(weekly, duration) : undefined);
  }
  add('Pay', t(c.compensation));
  const replyBy = t(c.responseDeadline) || t(r.responseDeadline);
  const expires = t(c.expiryDate) || t(r.expiryDate);
  if (!legacy && replyBy) add('Please reply by', longDate(replyBy));
  if (expires) add(legacy ? 'Offer expires' : 'Offer open until', longDate(expires));

  const note = t(c.customNote);
  const sections = legacy
    ? legacySections(letter, policy, basePolicy, duration, !!recorded, note)
    : currentSections(letter, policy, trainee, note);

  if (c.includeFounderRemark === true || (legacy && c.includeFounderRemark !== false)) {
    sections.splice(sections.length - (legacy ? 0 : 1), 0, founderRemark(basePolicy));
  }

  return {
    legacy, letter, decision, policy,
    doc: {
      termsVersion: t(c.termsVersion),
      refNumber: t(i.refNumber) || t(c.refNumber),
      offerDate: t(c.offerDate) || t(r.offerDate),
      candidateName,
      candidateEmail: t(c.candidateEmail) || t(r.candidateEmail),
      candidatePhone: t(c.candidatePhone),
      candidateCity: t(c.candidateCity),
      subject: subjectLine(letter, roleTitle),
      opening: [letter.opening, letter.welcome].filter(Boolean),
      facts,
      sections,
      signatoryName: t(c.signatoryName) || 'Siddharth Prasad',
      signatoryTitle: t(c.signatoryTitle) || 'Founder & CEO',
      integrityHash: t(i.integrityHash),
    },
  };
}

function subjectLine(letter: RenderedOffer, roleTitle: string): string {
  const kind = letter.engagement === 'internship' ? 'internship'
    : letter.engagement === 'apprenticeship' ? 'apprenticeship'
      : letter.engagement === 'contract' ? 'engagement' : 'appointment';
  return 'Offer of ' + kind + (roleTitle ? ': ' + roleTitle : '');
}

/** The body of a letter issued from now on. Short, because the table above carries the facts. */
function currentSections(letter: RenderedOffer, policy: EngagementPolicy, trainee: boolean, note: string): DocSection[] {
  const engagement: string[] = [];
  if (letter.showsUnpaidClause) {
    engagement.push('This ' + (letter.engagement === 'apprenticeship' ? 'apprenticeship' : 'internship')
      + ' is **unpaid**. No salary, stipend or allowance is due for it unless it is written under Pay above. Completing it is not an offer of employment.');
  } else if (letter.stipendRecorded) {
    engagement.push('The stipend written under Pay above is the only payment due for this ' + (letter.engagement === 'apprenticeship' ? 'apprenticeship' : 'internship') + '. Completing it is not an offer of employment.');
  }
  if (policy.timeModel === 'counted') {
    engagement.push('The well-being and development time is part of your working day, not extra to it, and the seventh day of the week is a full rest day. Where the hours in the table differ from our standard day, the table applies.');
  } else {
    engagement.push(policy.headline);
  }
  if (note) engagement.push(note);
  const review = [letter.progression, letter.completion].filter(Boolean);
  return [
    { title: 'Your engagement', paras: engagement },
    ...(review.length ? [{ title: trainee ? 'Review and completion' : 'Review', paras: review }] : []),
    { title: 'Terms', paras: [], clauses: offerClauses(trainee ? 'trainee' : 'staff') },
    { title: 'Before you sign', paras: [BEFORE_YOU_SIGN] },
  ];
}

/**
 * The body of a letter issued before OFFER_TERMS_VERSION, in the sentences it was issued with. One
 * line is left out: the programme total was always worked out over the policy's own twelve weeks, so
 * on a six-month letter it contradicted the Duration printed beside it. It is dropped where the two
 * disagree, never recalculated, because a larger number would add to what the person agreed.
 */
function legacySections(letter: RenderedOffer, policy: EngagementPolicy, base: EngagementPolicy, duration: string, hoursRecorded: boolean, note: string): DocSection[] {
  const time = [letter.engagementTerms, 'Working time. ' + describeCommitment(base)];
  const weeks = weeksFromDuration(duration);
  const total = describeProgrammeTotal(base);
  if (total && (weeks == null || weeks === base.durationWeeks)) time.push(total);
  if (hoursRecorded) time.push('Where the hours recorded in the table above differ from the standard structure, the recorded figure is the one that governs your engagement.');
  time.push(policy.statutoryNote, 'How this is measured. ' + policy.measuredBy);
  const closing = [letter.closing];
  if (note) closing.push(note);
  return [
    { title: 'Engagement terms', paras: time },
    { title: letter.awardsCompletionCertificate ? 'Review and completion' : 'Review', paras: [letter.progression, letter.completion].filter(Boolean) },
    { title: 'Terms you are agreeing to', paras: closing },
  ];
}

/** A recorded figure on an old letter, with the split it was printed with. */
function legacyHours(recorded: string, p: EngagementPolicy): string {
  if (!recorded) return shortCommitment(p);
  if (p.timeModel !== 'counted' || /project|well-?being|per day|\/day|a day/i.test(recorded)) return recorded;
  const split = '(' + formatMinutesShort(p.projectMinutesPerDay) + ' project work + ' + formatMinutesShort(p.wellbeingMinutesPerDay) + ' well-being per day)';
  return /total|engagement/i.test(recorded) ? recorded + ' ' + split : recorded + ' of total engagement ' + split;
}

/**
 * The founder's optional note. His own practice, offered as an example: nothing in it is assessed by
 * reference to anybody's belief (WELLBEING_ASSESSED_AS says what is).
 */
function founderRemark(p: EngagementPolicy): DocSection {
  return {
    title: 'A note from the Founder',
    paras: [
      p.wellbeingMinutesPerDay != null
        ? 'Your day already sets aside ' + formatMinutes(p.wellbeingMinutesPerDay) + ' for well-being and personal development. It sits inside your hours, and I would like you to take it. A sound body and a steady mind are the quiet foundation of good work.'
        : 'Your role carries no counted hours. I would still ask you to keep a daily practice that looks after your body and steadies your mind.',
      WELLBEING_ASSESSED_AS,
      'My own rhythm is twenty minutes of stillness, for me the chanting of Aum and the Hare Krishna Mahamantra; forty-five minutes of hard exercise; fifteen minutes of rest away from a screen; and twenty minutes of steadying reading, for me the Srimad Bhagavad Gita. That is my example, not your requirement. Yours may look nothing like it.',
    ],
  };
}

/* ------------------------------------------------------------------------------------ the layout */

export interface OfferDocView {
  /** Server-made SVG from qrSvg(). Never user input. */
  qrSvg?: string | null;
  verifyUrl?: string;
  signature?: { dataUrl: string; signedAt: string; name?: string } | null;
  /** Printed across the letter when it has not been issued, or has been withdrawn. */
  mark?: string;
  /** Letterhead for a partner brand. Omitted, the letter carries the EduRankAI wordmark. */
  brand?: { name: string; tagline?: string; lines?: string[] } | null;
}

/** **bold** becomes <strong>; everything else is escaped. */
function rich(s: string): string {
  return String(s || '').split('**').map((p, i) => (i % 2 ? '<strong>' + esc(p) + '</strong>' : esc(p))).join('');
}
const para = (s: string) => '<p>' + rich(s).replace(/\r?\n/g, '<br>') + '</p>';

/**
 * The letter as markup, styled by OFFER_DOC_CSS. The outer table is for print only: a browser repeats
 * thead and tfoot on every printed page, which is the one dependable way to give every page a margin
 * and the reference line without the browser adding its own URL and date.
 */
export function offerLetterHtml(d: OfferDoc, v: OfferDocView = {}): string {
  const first = firstNameOf(d.candidateName) || 'Candidate';
  const contact = [d.candidateCity, d.candidateEmail, d.candidatePhone].filter(Boolean).map(esc).join('<br>');
  const facts = d.facts.map((f) =>
    '<tr><th scope="row">' + esc(f.label) + '</th><td>' + esc(f.value) + (f.note ? '<span class="ol-fnote">' + esc(f.note) + '</span>' : '') + '</td></tr>').join('');
  const sections = d.sections.filter((s) => s.paras.length || (s.clauses && s.clauses.length)).map((s) =>
    '<section class="ol-sec"><h2>' + esc(s.title) + '</h2>'
    + s.paras.map(para).join('')
    + (s.clauses && s.clauses.length
      ? '<ol class="ol-clauses">' + s.clauses.map((c) => '<li><h3>' + esc(c.title) + '</h3>' + c.text.map(para).join('') + '</li>').join('') + '</ol>'
      : '')
    + '</section>').join('');
  const sig = v.signature && /^data:image\/(png|jpeg|svg\+xml)[;,]/.test(v.signature.dataUrl) ? v.signature : null;
  const accepted = sig
    ? '<img class="ol-sigimg" src="' + esc(sig.dataUrl) + '" alt="Signature of ' + esc(sig.name || d.candidateName) + '">'
      + '<p class="ol-signame">' + esc(sig.name || d.candidateName) + '</p><p class="ol-sigmeta">Signed electronically on ' + esc(sig.signedAt) + '</p>'
    : '<div class="ol-sigline"></div><p class="ol-signame">' + esc(d.candidateName) + '</p><p class="ol-sigmeta">Signature and date</p>';
  const house = v.brand && v.brand.name && v.brand.name !== 'EduRankAI' ? v.brand : null;
  const word = house ? esc(house.name) : 'Edu<span>Rank</span>AI';
  const lines = (house ? house.lines || [] : [BRAND.address, 'hr@edurankai.in', 'edurankai.in']).filter(Boolean);
  const houseName = house ? esc(house.name) : 'EduRankAI';
  const runner = houseName + ' · ' + esc(d.subject) + ' · ' + esc(d.refNumber) + ' · Private and confidential';

  return '<article class="ol-doc" id="offerLetter">'
    + (v.mark ? '<p class="ol-mark">' + esc(v.mark) + '</p>' : '')
    + '<table class="ol-frame" role="presentation"><thead><tr><td><div class="ol-top"></div></td></tr></thead>'
    + '<tfoot><tr><td><div class="ol-run">' + runner + '</div></td></tr></tfoot><tbody><tr><td>'
    + '<header class="ol-head"><div><p class="ol-word">' + word + '</p><p class="ol-tag">' + esc(house ? house.tagline || '' : BRAND.tagline) + '</p></div>'
    + '<div class="ol-meta">' + lines.map((x) => '<p>' + esc(x) + '</p>').join('') + '</div></header>'
    + '<div class="ol-lead"><div><p class="ol-to">' + esc(d.candidateName || 'Candidate') + '</p>' + (contact ? '<p class="ol-contact">' + contact + '</p>' : '') + '</div>'
    + '<dl class="ol-ref"><dt>Reference</dt><dd>' + esc(d.refNumber || 'Not issued') + '</dd><dt>Date</dt><dd>' + esc(d.offerDate ? longDate(d.offerDate) : '') + '</dd></dl></div>'
    + '<p class="ol-private">Private and confidential</p>'
    + '<h1>' + esc(d.subject) + '</h1>'
    + '<p>Dear ' + esc(first) + ',</p>' + d.opening.map(para).join('')
    + '<table class="ol-facts"><tbody>' + facts + '</tbody></table>'
    + sections
    + '<section class="ol-signs"><div><p class="ol-sigfor">For ' + houseName + '</p><div class="ol-sigtype">' + esc(d.signatoryName) + '</div><p class="ol-signame">' + esc(d.signatoryName) + '</p><p class="ol-sigmeta">' + esc(d.signatoryTitle) + '</p></div>'
    + '<div><p class="ol-sigfor">Accepted by</p>' + accepted + '</div></section>'
    + (v.verifyUrl
      ? '<section class="ol-verify">' + (v.qrSvg ? '<div class="ol-qr">' + v.qrSvg + '</div>' : '')
        + '<div><p class="ol-vh">Check that this letter is genuine</p><p>' + esc(v.verifyUrl.replace(/^https?:\/\//, '')) + '</p>'
        + (d.integrityHash ? '<p>Integrity code ' + esc(d.integrityHash) + '</p>' : '') + '</div></section>'
      : '')
    + '</td></tr></tbody></table></article>';
}

/**
 * One stylesheet for the screen, the print dialog and the admin preview. The type sizes and measures
 * are the same in all three; printing only removes the page around the letter.
 */
export const OFFER_DOC_CSS = `
.ol-doc { --ol-ink:#14110d; --ol-soft:#5d554c; --ol-line:#d9d2c6; --ol-accent:#c2410c; position:relative; background:#fff; color:var(--ol-ink); max-width:210mm; margin:0 auto; padding:18mm 20mm 14mm; box-sizing:border-box; border:1px solid var(--ol-line); font-family:'Geist','DM Sans',-apple-system,'Segoe UI',Roboto,Arial,sans-serif; font-size:10.5pt; line-height:1.55; }
.ol-doc * { box-sizing:border-box; }
.ol-doc p { margin:0 0 8pt; }
.ol-frame { width:100%; border-collapse:collapse; }
.ol-frame > thead, .ol-frame > tfoot { display:none; }
.ol-frame > tbody > tr > td { padding:0; }
.ol-head { display:flex; justify-content:space-between; align-items:flex-start; gap:12mm; padding-bottom:5mm; border-bottom:1.5pt solid var(--ol-ink); }
.ol-word { font-family:'Fraunces',Georgia,serif; font-size:21pt; font-weight:600; letter-spacing:-.01em; line-height:1; margin:0 !important; }
.ol-word span { color:var(--ol-accent); }
.ol-tag { margin:4pt 0 0 !important; font-size:8.5pt; color:var(--ol-soft); }
.ol-meta { text-align:right; font-size:8.5pt; line-height:1.5; color:var(--ol-soft); }
.ol-meta p { margin:0; }
.ol-lead { display:flex; justify-content:space-between; gap:10mm; margin-top:8mm; }
.ol-to { font-weight:600; margin:0 !important; }
.ol-contact { color:var(--ol-soft); font-size:9.5pt; line-height:1.5; margin:0 !important; overflow-wrap:anywhere; }
.ol-ref { display:grid; grid-template-columns:auto auto; gap:1pt 10pt; margin:0; font-size:9.5pt; align-content:start; }
.ol-ref dt { color:var(--ol-soft); } .ol-ref dd { margin:0; text-align:right; font-variant-numeric:tabular-nums; }
.ol-private { margin:8mm 0 0 !important; font-size:9pt; color:var(--ol-accent); font-weight:600; }
.ol-doc h1 { font-family:'Fraunces',Georgia,serif; font-size:17pt; font-weight:600; line-height:1.25; letter-spacing:-.01em; margin:2mm 0 5mm; color:var(--ol-ink); text-wrap:balance; }
.ol-facts { width:100%; border-collapse:collapse; margin:5mm 0 2mm; font-size:10pt; }
.ol-facts th { width:34mm; text-align:left; font-weight:400; color:var(--ol-soft); vertical-align:top; padding:4.5pt 8pt 4.5pt 0; border-top:.5pt solid var(--ol-line); }
.ol-facts td { vertical-align:top; padding:4.5pt 0; border-top:.5pt solid var(--ol-line); font-weight:600; }
.ol-facts tr:last-child th, .ol-facts tr:last-child td { border-bottom:.5pt solid var(--ol-line); }
.ol-fnote { display:block; font-weight:400; color:var(--ol-soft); font-size:9pt; }
.ol-sec { margin-top:7mm; }
.ol-sec h2 { font-family:'Fraunces',Georgia,serif; font-size:12.5pt; font-weight:600; line-height:1.3; margin:0 0 2.5mm; color:var(--ol-ink); }
.ol-clauses { margin:0; padding:0; list-style:none; counter-reset:olc; }
.ol-clauses li { counter-increment:olc; position:relative; padding-left:9mm; margin:0 0 3.5mm; }
.ol-clauses li::before { content:counter(olc); position:absolute; left:0; top:0; color:var(--ol-soft); font-variant-numeric:tabular-nums; }
.ol-clauses h3 { font-size:10.5pt; font-weight:600; line-height:1.55; margin:0; color:var(--ol-ink); font-family:inherit; }
.ol-clauses p { margin:0 0 4pt; font-size:10pt; line-height:1.5; }
.ol-signs { display:grid; grid-template-columns:1fr 1fr; gap:14mm; margin-top:10mm; }
.ol-sigfor { color:var(--ol-soft); font-size:9pt; margin:0 0 2mm !important; }
.ol-sigtype { font-family:'Fraunces',Georgia,serif; font-style:italic; font-size:17pt; line-height:1.2; height:14mm; display:flex; align-items:flex-end; border-bottom:.75pt solid var(--ol-ink); padding-bottom:1mm; }
.ol-sigline { height:14mm; border-bottom:.75pt solid var(--ol-ink); }
.ol-sigimg { display:block; height:14mm; max-width:100%; object-fit:contain; object-position:left bottom; border-bottom:.75pt solid var(--ol-ink); }
.ol-signame { font-weight:600; margin:1.5mm 0 0 !important; } .ol-sigmeta { color:var(--ol-soft); font-size:9pt; margin:0 !important; }
.ol-verify { display:flex; gap:5mm; align-items:center; margin-top:9mm; padding-top:4mm; border-top:.5pt solid var(--ol-line); font-size:8.5pt; color:var(--ol-soft); }
.ol-verify p { margin:0; overflow-wrap:anywhere; } .ol-vh { color:var(--ol-ink); font-weight:600; }
.ol-qr { width:24mm; height:24mm; flex:none; } .ol-qr svg { width:100%; height:100%; display:block; shape-rendering:crispEdges; }
.ol-mark { position:absolute; top:6mm; left:0; right:0; text-align:center; font-size:9pt; font-weight:600; color:#b91c1c; margin:0 !important; }
@media (max-width:640px) {
  .ol-doc { padding:22px 18px 18px; font-size:15px; }
  .ol-head, .ol-lead { flex-direction:column; gap:14px; } .ol-meta { text-align:left; } .ol-ref dd { text-align:left; }
  .ol-facts { font-size:14.5px; } .ol-facts th { width:104px; } .ol-clauses p { font-size:14.5px; } .ol-signs { grid-template-columns:1fr; gap:24px; }
}
@media print {
  @page { size:A4; margin:0; }
  html, body { background:#fff !important; margin:0 !important; padding:0 !important; min-height:0 !important; height:auto !important; }
  body *:not(:has(.ol-doc)):not(.ol-doc):not(.ol-doc *) { display:none !important; }
  body *:has(.ol-doc) { display:block !important; position:static !important; margin:0 !important; padding:0 !important; border:0 !important; box-shadow:none !important; background:none !important; max-width:none !important; width:auto !important; min-height:0 !important; height:auto !important; overflow:visible !important; transform:none !important; }
  .ol-doc { max-width:none; border:0; margin:0; padding:0 18mm; font-size:10.5pt; print-color-adjust:exact; -webkit-print-color-adjust:exact; }
  .ol-frame > thead { display:table-header-group; } .ol-frame > tfoot { display:table-footer-group; }
  .ol-top { height:14mm; } .ol-run { height:14mm; padding-top:5mm; font-size:7.5pt; color:var(--ol-soft); text-align:center; }
  .ol-head, .ol-lead { flex-direction:row; } .ol-meta { text-align:right; } .ol-signs { grid-template-columns:1fr 1fr; gap:14mm; }
  .ol-facts tr, .ol-clauses li, .ol-signs, .ol-verify { break-inside:avoid; }
  .ol-sec h2, .ol-clauses h3, .ol-doc h1 { break-after:avoid; }
  .ol-doc p { orphans:3; widows:3; }
}
`;
