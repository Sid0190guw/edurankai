// src/lib/job-posting.ts — WHAT A JOB PAGE TELLS A SEARCH ENGINE.
//
// Google's job search reads one JobPosting object from each job page, compares it with what the page
// shows, and leaves the job out when the two disagree. Until 2026-12-21 every page here failed that
// comparison in several ways at once: the town was published as "Kolkata West Bengal" or "Hybrid", an
// internship open to any graduate was published as needing a postgraduate degree, the closing date
// moved forward by a day every day, and a closed posting still said it was open.
//
// So one rule: EVERY FACT IN THE OBJECT IS A FACT ON THE PAGE. Both are built from the same
// JobFacts, and a fact that nobody stated (a degree, a number of years, a pay range, a closing date)
// is left out rather than guessed. Google's own guidance is that an omitted recommended field costs
// a little reach, while a wrong one can remove the site from job search altogether.
//
// Pure: no database, no environment, no clock except the one passed in. Tested in job-posting.test.ts.
import { SITE } from '@/lib/site';
import { PRIMARY_SITE, isPanIndia, namesNoPlace } from '@/lib/work-mode';
import { isTraineeRole } from '@/lib/compensation-text';

/* ------------------------------------------------------------------------------------- places */

export interface JobPlace { locality: string; region: string }

const HOME: JobPlace = { locality: PRIMARY_SITE.locality, region: PRIMARY_SITE.region };

/** Every spelling a stored location line uses, and the town and state it means. */
const TOWNS: readonly { names: readonly string[]; place: JobPlace }[] = [
  { names: ['kolkata', 'calcutta', 'dum dum', 'salt lake', 'new town'], place: HOME },
  { names: ['siliguri'], place: { locality: 'Siliguri', region: 'West Bengal' } },
  { names: ['guwahati'], place: { locality: 'Guwahati', region: 'Assam' } },
  { names: ['hyderabad'], place: { locality: 'Hyderabad', region: 'Telangana' } },
  { names: ['bengaluru', 'bangalore'], place: { locality: 'Bengaluru', region: 'Karnataka' } },
  { names: ['chennai'], place: { locality: 'Chennai', region: 'Tamil Nadu' } },
  { names: ['coimbatore'], place: { locality: 'Coimbatore', region: 'Tamil Nadu' } },
  { names: ['mumbai', 'navi mumbai'], place: { locality: 'Mumbai', region: 'Maharashtra' } },
  { names: ['pune'], place: { locality: 'Pune', region: 'Maharashtra' } },
  { names: ['nagpur'], place: { locality: 'Nagpur', region: 'Maharashtra' } },
  { names: ['new delhi', 'delhi'], place: { locality: 'New Delhi', region: 'Delhi' } },
  { names: ['gurugram', 'gurgaon'], place: { locality: 'Gurugram', region: 'Haryana' } },
  { names: ['noida'], place: { locality: 'Noida', region: 'Uttar Pradesh' } },
  { names: ['lucknow'], place: { locality: 'Lucknow', region: 'Uttar Pradesh' } },
  { names: ['ahmedabad'], place: { locality: 'Ahmedabad', region: 'Gujarat' } },
  { names: ['jaipur'], place: { locality: 'Jaipur', region: 'Rajasthan' } },
  { names: ['chandigarh'], place: { locality: 'Chandigarh', region: 'Chandigarh' } },
  { names: ['bhubaneswar'], place: { locality: 'Bhubaneswar', region: 'Odisha' } },
  { names: ['kochi', 'cochin'], place: { locality: 'Kochi', region: 'Kerala' } },
  { names: ['thiruvananthapuram', 'trivandrum'], place: { locality: 'Thiruvananthapuram', region: 'Kerala' } },
  { names: ['indore'], place: { locality: 'Indore', region: 'Madhya Pradesh' } },
  { names: ['bhopal'], place: { locality: 'Bhopal', region: 'Madhya Pradesh' } },
  { names: ['patna'], place: { locality: 'Patna', region: 'Bihar' } },
  { names: ['ranchi'], place: { locality: 'Ranchi', region: 'Jharkhand' } },
  { names: ['visakhapatnam', 'vizag'], place: { locality: 'Visakhapatnam', region: 'Andhra Pradesh' } },
];

/**
 * The base cities a "Pan India" position may be held from. The person chooses one of them; the page
 * prints this same list, so what a search engine is told and what a candidate reads are one thing.
 */
export const PAN_INDIA_CITIES: readonly JobPlace[] = [
  'kolkata', 'new delhi', 'gurugram', 'noida', 'mumbai', 'pune', 'ahmedabad', 'bengaluru',
  'hyderabad', 'chennai', 'kochi', 'jaipur', 'lucknow', 'chandigarh', 'bhubaneswar', 'guwahati',
].map((name) => {
  const hit = TOWNS.find((t) => t.names.includes(name));
  if (!hit) throw new Error('PAN_INDIA_CITIES names a town that is not in TOWNS: ' + name);
  return hit.place;
});

/**
 * The towns a stored location line names, in the order it names them.
 *
 * An empty list means "in India, town not stated", which is a complete and valid answer: a campus
 * programme, a field role and a posting that withholds its site on purpose all mean exactly that.
 * An unknown word is never published as a town. That is how "Hybrid" became a city.
 */
export function jobPlaces(location: unknown): JobPlace[] {
  const text = String(location ?? '').toLowerCase();
  if (isPanIndia(text)) return PAN_INDIA_CITIES.slice();
  const found: { at: number; place: JobPlace }[] = [];
  for (const town of TOWNS) {
    for (const name of town.names) {
      const at = text.search(new RegExp('\\b' + name.replace(/\s+/g, '\\s+') + '\\b'));
      if (at >= 0) { found.push({ at, place: town.place }); break; }
    }
  }
  if (found.length) {
    const seen = new Set<string>();
    return found.sort((a, b) => a.at - b.at)
      .map((f) => f.place)
      .filter((p) => (seen.has(p.locality) ? false : (seen.add(p.locality), true)));
  }
  // Nothing but "in person" or "hybrid": the company has one site, and that is where it is.
  return namesNoPlace(location) ? [HOME] : [];
}

/** "Kolkata, West Bengal", "Guwahati, Hyderabad or Bengaluru", "Pan India" or "India". */
export function placesLabel(location: unknown): string {
  if (isPanIndia(location)) return 'Pan India';
  const places = jobPlaces(location);
  if (places.length === 0) return 'India';
  if (places.length === 1) return places[0].locality + ', ' + places[0].region;
  const names = places.map((p) => p.locality);
  return names.slice(0, -1).join(', ') + ' or ' + names[names.length - 1];
}

function postalAddress(p: JobPlace | null) {
  return p
    ? { '@type': 'PostalAddress', addressLocality: p.locality, addressRegion: p.region, addressCountry: PRIMARY_SITE.countryCode }
    : { '@type': 'PostalAddress', addressCountry: PRIMARY_SITE.countryCode };
}

/* ---------------------------------------------------------------------------------------- pay */

export interface JobPay { min: number | null; max: number }

const MULTIPLIER: Record<string, number> = { lpa: 1e5, lakh: 1e5, lakhs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 };
const AMOUNT = '(\\d[\\d,]*(?:\\.\\d+)?)\\s*(lpa|lakhs?|crores?|cr)?\\b';
const SANE_MIN = 1e5;
const SANE_MAX = 1e8;

/**
 * A yearly pay range in rupees, read from the pay line on the page. Null when the line gives no
 * figure ("Not Disclosed", "Honorarium-based"), gives another currency, or is a rate per month.
 *
 * `min` is null for "up to" pay: that is a ceiling, not a range.
 */
export function yearlyPay(text: unknown): JobPay | null {
  const s = String(text ?? '').replace(/[–—]/g, '-').replace(/[₹]|\bINR\b|\bRs\.?/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!s || /\bmonth|\bper\s+(?:day|week|hour)|\bhour|\bchf\b|\busd\b|\beur\b|\bgbp\b|[$€£]/.test(s)) return null;
  const rupees = (n: string, unit: string | undefined): number => Math.round(parseFloat(n.replace(/,/g, '')) * (unit ? MULTIPLIER[unit] || 1 : 1));
  const sane = (v: number) => Number.isFinite(v) && v >= SANE_MIN && v <= SANE_MAX;

  const range = s.match(new RegExp(AMOUNT + '\\s*(?:-|to)\\s*' + AMOUNT));
  if (range) {
    // "25 - 45 LPA": the unit after the second figure belongs to both.
    const min = rupees(range[1], range[2] || (range[1].includes(',') ? undefined : range[4]));
    const max = rupees(range[3], range[4]);
    return sane(min) && sane(max) && min <= max ? { min, max } : null;
  }
  const one = s.match(new RegExp(AMOUNT));
  if (!one) return null;
  const v = rupees(one[1], one[2]);
  if (!sane(v)) return null;
  return /\bup\s?to\b/.test(s) ? { min: null, max: v } : { min: v, max: v };
}

/* -------------------------------------------------------------------- experience and education */

const OPTIONAL = /\b(?:preferred|preferably|desirable|not mandatory|not required|an? advantage|nice to have|a plus|secondary to|welcome)\b/i;

/** The least experience the posting asks for, in months, or null when it does not ask for any. */
export function statedExperienceMonths(lines: readonly string[]): number | null {
  for (const raw of lines) {
    const line = String(raw || '');
    if (OPTIONAL.test(line)) continue;
    const m = line.match(/(\d{1,2})\s*(?:\+|(?:-|–|—|to)\s*\d{1,2}\s*\+?|or more)?\s*years?\b/i);
    if (!m) continue;
    // "Up to 2 years" is a ceiling, and "3rd year students" is not work.
    if (/\bup to\s+\d/i.test(line) || /\d(?:st|nd|rd|th)\s+year/i.test(line)) continue;
    if (!/experience|years?\s+(?:in|of|as|total|working|leading|building|managing|with|ml\b)/i.test(line)) continue;
    const years = parseInt(m[1], 10);
    if (years >= 1 && years <= 40) return years * 12;
  }
  return null;
}

export interface StatedEducation { category: 'bachelor degree' | 'postgraduate degree'; experienceInstead: boolean }

/**
 * The least education the posting asks a person to have FINISHED, or null when it asks for none.
 *
 * Case-sensitive for the abbreviations on purpose: the previous pattern for "M.E." ignored case and
 * matched the letters "me" inside ordinary words, which published every internship here as needing a
 * postgraduate degree.
 */
export function statedEducation(lines: readonly string[]): StatedEducation | null {
  for (const raw of lines) {
    const line = String(raw || '');
    if (OPTIONAL.test(line)) continue;
    // Still studying: the posting asks for a student, not for a finished degree.
    if (/\b(?:pursuing|enrolled|students?|final years?|currently in|recent graduates?|yet to graduate)\b/i.test(line)) continue;
    const bachelor = /\bbachelor|\bundergraduate degree|\bgraduate degree|\buniversity degree/i.test(line) || /\bB\.?\s?Tech\b|\bB\.E\.|\bB\.?Sc\b|\bBCA\b|\bLL\.?B\b|\bB\.?S\.?(?=\s*\/|\s+(?:in|or)\b|\s+degree)/.test(line);
    const post = /\bmaster'?s?\b(?! class)|\bdoctorate|\bpost[\s-]?graduate degree|\badvanced degree/i.test(line) || /\bPh\.?\s?D\b|\bM\.?\s?Tech\b|\bM\.E\.|\bM\.?Sc\b|\bMCA\b|\bMBA\b|\bM\.?S\.?(?=\s*\/|\s+(?:in|or)\b|\s+degree)/.test(line);
    const plain = /^\s*(?:an?\s+)?degree\b|\bdegree (?:in|from)\b/i.test(line);
    if (!bachelor && !post && !plain) continue;
    return {
      category: post && !bachelor ? 'postgraduate degree' : 'bachelor degree',
      experienceInstead: /\bor (?:an? )?(?:equivalent|comparable|demonstrated)|equivalent (?:practice|experience|demonstrated)/i.test(line),
    };
  }
  return null;
}

/* -------------------------------------------------------------------------------- engagement */

const EMPLOYMENT: Record<string, string> = {
  'full-time': 'FULL_TIME', 'part-time': 'PART_TIME', contract: 'CONTRACTOR', freelance: 'CONTRACTOR',
  consultant: 'CONTRACTOR', internship: 'INTERN', apprenticeship: 'INTERN', fellowship: 'OTHER', volunteer: 'VOLUNTEER',
};

/** Google's word for the engagement. A training place is INTERN whatever the engagement column says. */
export function employmentType(role: { engagementType?: unknown; level?: unknown; title?: unknown; slug?: unknown }): string {
  if (isTraineeRole(role)) return 'INTERN';
  return EMPLOYMENT[String(role.engagementType ?? '').trim().toLowerCase()] || 'FULL_TIME';
}

/* ------------------------------------------------------------------------------- the description */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tidy = (s: unknown) => String(s ?? '').replace(/[ \t]+/g, ' ').trim();

export interface JobSection { heading: string; text?: string; items?: readonly string[] }

/**
 * The whole advert as HTML, using only the tags Google reads: p, ul and li. A heading is its own
 * paragraph, because h3 and strong are ignored and their words would run into the next sentence.
 */
export function descriptionHtml(sections: readonly JobSection[]): string {
  const out: string[] = [];
  for (const s of sections) {
    const paras = tidy(s.text) ? String(s.text).split(/\n+/).map(tidy).filter(Boolean) : [];
    const items = (s.items || []).map(tidy).filter(Boolean);
    if (!paras.length && !items.length) continue;
    if (s.heading) out.push('<p>' + esc(s.heading) + '</p>');
    for (const p of paras) out.push('<p>' + esc(p) + '</p>');
    if (items.length) out.push('<ul>' + items.map((i) => '<li>' + esc(i) + '</li>').join('') + '</ul>');
  }
  return out.join('');
}

/* ----------------------------------------------------------------------------------- the object */

export interface JobFacts {
  slug: string;
  title: string;
  engagementType: string;
  level: string;
  /** The location line exactly as the page prints it. */
  location: string;
  /** The pay line exactly as the page prints it, or null when it prints none. */
  pay: string | null;
  /** The working-hours sentence printed on the page. */
  hours: string;
  /** The lines that state who may apply, in page order. */
  requirements: readonly string[];
  /** Every section of the advert, in page order. */
  sections: readonly JobSection[];
  postedAt: Date | string | null;
  /** A real closing date, or null. Never invented: without one the job is open until it is filled. */
  closesAt: Date | string | null;
  acceptsApplications: boolean;
  /** The field of work, when the posting belongs to one with a plain name. */
  industry?: string | null;
}

const asDate = (d: Date | string | null | undefined): Date | null => {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(d);
  return Number.isFinite(x.getTime()) ? x : null;
};

/** What the page and the structured data both say about experience and education. */
export function statedRequirements(f: Pick<JobFacts, 'requirements' | 'engagementType' | 'level' | 'title' | 'slug'>) {
  // A training place never carries either: its requirements describe a student.
  if (isTraineeRole(f)) return { experienceMonths: null, education: null };
  return { experienceMonths: statedExperienceMonths(f.requirements), education: statedEducation(f.requirements) };
}

/**
 * The JobPosting object, or null when this page must not carry one: the job is closed or paused, its
 * closing date has passed, or it has no text to describe it. An expired job that still carries the
 * markup is a listed reason for a manual action against a whole site.
 */
export function jobPostingJsonLd(f: JobFacts, now: number = Date.now()): Record<string, unknown> | null {
  if (!f.acceptsApplications) return null;
  const closes = asDate(f.closesAt);
  if (closes && closes.getTime() <= now) return null;
  const posted = asDate(f.postedAt);
  const description = descriptionHtml(f.sections);
  const title = tidy(f.title);
  if (!posted || !title || description.length < 80) return null;

  const places = jobPlaces(f.location);
  const pay = f.pay ? yearlyPay(f.pay) : null;
  const { experienceMonths, education } = statedRequirements(f);

  const ld: Record<string, unknown> = {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title,
    description,
    identifier: { '@type': 'PropertyValue', name: SITE.name, value: f.slug },
    url: SITE.url + '/careers/' + f.slug,
    datePosted: posted.toISOString().slice(0, 10),
    employmentType: employmentType(f),
    hiringOrganization: {
      '@type': 'Organization', name: SITE.name, sameAs: SITE.url, logo: SITE.url + '/icon-512.png',
    },
    jobLocation: places.length > 1
      ? places.map((p) => ({ '@type': 'Place', address: postalAddress(p) }))
      : { '@type': 'Place', address: postalAddress(places[0] || null) },
  };
  if (closes) ld.validThrough = closes.toISOString();
  if (tidy(f.hours)) ld.workHours = tidy(f.hours);
  if (tidy(f.industry)) ld.industry = tidy(f.industry);
  if (experienceMonths) ld.experienceRequirements = { '@type': 'OccupationalExperienceRequirements', monthsOfExperience: experienceMonths };
  if (education) {
    ld.educationRequirements = { '@type': 'EducationalOccupationalCredential', credentialCategory: education.category };
    if (education.experienceInstead && experienceMonths) ld.experienceInPlaceOfEducation = true;
  }
  // "Up to" pay is a ceiling. Only a real range, or one real figure, is a salary.
  if (pay && pay.min !== null && !isTraineeRole(f)) {
    ld.baseSalary = {
      '@type': 'MonetaryAmount',
      currency: 'INR',
      value: pay.min === pay.max
        ? { '@type': 'QuantitativeValue', value: pay.max, unitText: 'YEAR' }
        : { '@type': 'QuantitativeValue', minValue: pay.min, maxValue: pay.max, unitText: 'YEAR' },
    };
  }
  return ld;
}

/** The trail shown at the top of the page, for the breadcrumb line in search results. */
export function breadcrumbJsonLd(items: readonly { name: string; path: string }[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: items.map((i, n) => ({ '@type': 'ListItem', position: n + 1, name: i.name, item: SITE.url + i.path })),
  };
}

/**
 * Script elements for structured data, or an empty string. Text that contains a closing tag cannot
 * end the element: every "less than" is written as its escape, which keeps the JSON identical.
 */
export function ldScripts(...objects: (Record<string, unknown> | null | undefined)[]): string {
  return objects.filter(Boolean)
    .map((o) => '<script type="application/ld+json">' + JSON.stringify(o).replace(/</g, '\\u003c') + '</script>')
    .join('');
}
