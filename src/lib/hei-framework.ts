// The HEI v1.0 framework as the public pages state it. One copy, so /hei, /hei/v1 and the About page
// cannot drift apart again: the About page once showed the five v0.4 dimensions and their formula
// beside a v1.0 framework page that has four metrics with different weights.
//
// The area wording is the wording of the official record ERA-PUB-2026-001
// (src/lib/public-announcements.ts, slug hei-inaugural-rankings-july-2027). If it changes there, a
// new version of that record is published first and this follows it.

export interface HeiArea {
  key: 'hdi' | 'ri' | 'excellence' | 'wellbeing';
  /** The name the record uses. */
  name: string;
  /** The short form used in the composite formula. */
  short: string;
  /** Weight in the composite, in per cent. */
  weight: number;
  text: string;
}

export const HEI_AREAS: readonly HeiArea[] = [
  { key: 'hdi', name: 'Holistic development', short: 'HDI', weight: 30, text: 'What the institution does every day for the physical, intellectual, emotional and social development of its students, as daily practice rather than occasional programmes.' },
  { key: 'ri', name: 'Research and innovation', short: 'R&I', weight: 20, text: 'What students do with that development, including original work, application and invention.' },
  { key: 'excellence', name: 'Excellence', short: 'Excellence', weight: 30, text: 'What graduates become, measured against what their starting conditions would have predicted, so an institution that transforms possibility is recognised ahead of one that only admits students who were already advantaged.' },
  { key: 'wellbeing', name: 'Student wellbeing', short: 'Wellbeing', weight: 20, text: 'A duty shared by society, government and the institution, measured in aggregate, never as data about a named individual.' },
];

/** The composite as text, built from the weights above so the two cannot disagree. */
export const HEI_FORMULA = 'HEI = ' + HEI_AREAS.map((a) => (a.weight / 100).toFixed(2) + ' ' + a.short).join(' + ');

export const HEI_FIRST_RANKINGS = 'July 2027';
export const HEI_RECORD_SLUG = 'hei-inaugural-rankings-july-2027';
