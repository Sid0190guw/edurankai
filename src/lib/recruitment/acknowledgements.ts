// src/lib/recruitment/acknowledgements.ts — WHAT A CANDIDATE ACKNOWLEDGES, ONE THING AT A TIME.
//
// Before an application is submitted the candidate acknowledges, separately, the schedule, the duties,
// the compensation, the possibility of zero variable pay (only where the role has variable pay), what
// evidence they will provide, and how their data is used. Each box starts unticked, each has a
// versioned text, and each tick is stored with the version and the moment it was ticked. There is no
// "I agree to everything": a blanket consent is refused, because a person cannot be taken to have read
// six different things by ticking one box.
//
// When the text of a topic changes, its version changes, and an acknowledgement of the old version no
// longer counts for a new submission.

export type AckTopic = 'schedule' | 'duties' | 'compensation' | 'zero-incentive' | 'evidence' | 'data-use';

export interface AckText { topic: AckTopic; version: string; label: string; text: string }

export const ACK_TEXTS: Readonly<Record<AckTopic, AckText>> = Object.freeze({
  schedule: { topic: 'schedule', version: '2026-12-25.1', label: 'Schedule',
    text: 'I have read the working schedule for this role, and the weekly slots and joining date I gave are ones I can keep.' },
  duties: { topic: 'duties', version: '2026-12-25.1', label: 'Duties',
    text: 'I have read the responsibilities and the acceptance criteria that my work will be reviewed against.' },
  compensation: { topic: 'compensation', version: '2026-12-25.1', label: 'Compensation',
    text: 'I have read what this role pays, or that it is unpaid, as stated on the listing before I applied.' },
  'zero-incentive': { topic: 'zero-incentive', version: '2026-12-25.1', label: 'Variable pay can be zero',
    text: 'I understand that the variable part of the pay depends on qualifying delivery under rules set in advance, and can be zero. It never reduces fixed pay or pay for time worked.' },
  evidence: { topic: 'evidence', version: '2026-12-25.1', label: 'Evidence',
    text: 'I understand that what I state may be checked against evidence I provide, and that I will never be asked for a password.' },
  'data-use': { topic: 'data-use', version: '2026-12-25.1', label: 'Use of my data',
    text: 'I understand that my application is used to assess it for this role and, only if I opt in, for other roles, and is kept and deleted as the privacy policy says.' },
});

export function requiredTopics(ctx: { variablePay: boolean }): AckTopic[] {
  const all: AckTopic[] = ['schedule', 'duties', 'compensation', 'zero-incentive', 'evidence', 'data-use'];
  return ctx.variablePay ? all : all.filter((t) => t !== 'zero-incentive');
}

/** One tick as stored. */
export interface AckRecord {
  topic: string;
  version: string;
  acknowledgedAt: string;
}

export interface AckCheck { complete: boolean; missing: AckTopic[]; outdated: AckTopic[]; problems: string[] }

/**
 * Check the acknowledgements given for a submission. `formShownAt` is when the boxes were shown,
 * unticked: a tick timestamped before that moment was not given on this form.
 */
export function checkAcknowledgements(records: AckRecord[], ctx: { variablePay: boolean }, formShownAt: string): AckCheck {
  const problems: string[] = [];
  const shown = Date.parse(formShownAt);
  const known = new Set<string>(Object.keys(ACK_TEXTS));
  for (const r of records) {
    if (!known.has(r.topic)) problems.push('"' + r.topic + '" is not something a candidate acknowledges here. Each topic is acknowledged on its own; there is no blanket consent.');
  }
  const missing: AckTopic[] = [], outdated: AckTopic[] = [];
  for (const t of requiredTopics(ctx)) {
    const r = records.filter((x) => x.topic === t).sort((a, b) => Date.parse(b.acknowledgedAt) - Date.parse(a.acknowledgedAt))[0];
    if (!r || Number.isNaN(Date.parse(r.acknowledgedAt))) { missing.push(t); continue; }
    if (r.version !== ACK_TEXTS[t].version) { outdated.push(t); continue; }
    if (!Number.isNaN(shown) && Date.parse(r.acknowledgedAt) < shown) problems.push(ACK_TEXTS[t].label + ' was ticked before the form was shown, so it was not given on this form.');
  }
  for (const t of missing) problems.push(ACK_TEXTS[t].label + ' has not been acknowledged.');
  for (const t of outdated) problems.push('The ' + ACK_TEXTS[t].label.toLowerCase() + ' text has changed since it was acknowledged. Read and acknowledge the current version.');
  return { complete: problems.length === 0, missing, outdated, problems };
}
