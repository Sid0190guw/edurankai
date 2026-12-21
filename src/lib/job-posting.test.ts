// What a job page tells a search engine. The location and pay lines below are real ones from the
// live catalogue (December 2026), because every fault this module replaces was a real line read wrongly.
import { describe, it, expect } from 'vitest';
import {
  PAN_INDIA_CITIES, breadcrumbJsonLd, descriptionHtml, employmentType, jobPlaces, jobPostingJsonLd,
  ldScripts, placesLabel, statedEducation, statedExperienceMonths, statedRequirements,
  yearlyPay, type JobFacts,
} from './job-posting';
import { displayLocation, namesNoPlace, workModeSentence } from './work-mode';

const names = (location: string | null) => jobPlaces(location).map((p) => p.locality + '/' + p.region);

describe('places', () => {
  it('names a town and its state, never one inside the other', () => {
    expect(names('On-site — Kolkata, West Bengal, India')).toEqual(['Kolkata/West Bengal']);
    expect(names('On-site / Hybrid — Kolkata, West Bengal, India')).toEqual(['Kolkata/West Bengal']);
    expect(names('Dum Dum, Kolkata, West Bengal (on-site)')).toEqual(['Kolkata/West Bengal']);
    expect(names('Guwahati, Bharat')).toEqual(['Guwahati/Assam']);
  });

  it('reads several towns as several places, in the order they are written', () => {
    expect(names('Guwahati (on-site) / Hyderabad / Bangalore — hardware lab access required'))
      .toEqual(['Guwahati/Assam', 'Hyderabad/Telangana', 'Bengaluru/Karnataka']);
  });

  it('uses the company site when the line only says how the work is done', () => {
    for (const line of ['In-Person', 'Hybrid', 'On-site', 'In', '', null]) expect(names(line)).toEqual(['Kolkata/West Bengal']);
    expect(namesNoPlace('In-Person')).toBe(true);
    expect(namesNoPlace('Field (India) with travel')).toBe(false);
  });

  it('shows the same place on the page as it publishes', () => {
    expect(displayLocation('Full-Time', 'Senior', 'In-Person')).toBe('On-site — Kolkata, West Bengal, India');
    expect(displayLocation('Internship', 'Intern', 'Hybrid')).toBe('On-site / Hybrid — Kolkata, West Bengal, India');
    expect(displayLocation('Full-Time', 'Senior', 'Pan India: choose your base city')).toBe('Pan India: choose your base city');
    expect(workModeSentence('on-site', 'Full-Time', 'Pan India: choose your base city')).toMatch(/choose your base city, and work in person/);
    expect(workModeSentence('on-site', 'Full-Time', 'Pan India: choose your base city')).not.toContain('Kolkata');
  });

  it('says only "India" when the town is withheld or varies, and never publishes a stray word as a town', () => {
    for (const line of [
      'Field (India) with travel',
      'On-site: Tier 1 / Tier 2 cities (India) — operations centres',
      'On-site, India (exact location disclosed on selection)',
      'On-site — your own campus (India)',
    ]) expect(names(line)).toEqual([]);
  });

  it('turns "Pan India" into the published list of base cities', () => {
    const cities = jobPlaces('Pan India: choose your base city');
    expect(cities).toEqual([...PAN_INDIA_CITIES]);
    expect(cities.length).toBeGreaterThanOrEqual(12);
    expect(new Set(cities.map((c) => c.locality)).size).toBe(cities.length);
    for (const c of cities) { expect(c.region).toBeTruthy(); }
  });

  it('has a short label for each case', () => {
    expect(placesLabel('On-site — Kolkata, West Bengal, India')).toBe('Kolkata, West Bengal');
    expect(placesLabel('Guwahati (on-site) / Hyderabad / Bangalore')).toBe('Guwahati, Hyderabad or Bengaluru');
    expect(placesLabel('Pan India')).toBe('Pan India');
    expect(placesLabel('Field (India) with travel')).toBe('India');
  });
});

describe('pay', () => {
  it('reads both ends of a range in lakh, crore and rupees', () => {
    expect(yearlyPay('INR 25 - 45 LPA')).toEqual({ min: 2500000, max: 4500000 });
    expect(yearlyPay('INR 60 LPA - 1.1 Cr base')).toEqual({ min: 6000000, max: 11000000 });
    expect(yearlyPay('INR 55 LPA - 95 LPA')).toEqual({ min: 5500000, max: 9500000 });
    expect(yearlyPay('₹12,00,000 – ₹24,00,000 per annum')).toEqual({ min: 1200000, max: 2400000 });
    expect(yearlyPay('INR 18,00,000 - 35,00,000 per annum')).toEqual({ min: 1800000, max: 3500000 });
    expect(yearlyPay('₹20,00,000 – ₹45,00,000 per annum + Performance Incentives')).toEqual({ min: 2000000, max: 4500000 });
    expect(yearlyPay('INR 10 - 18 LPA.')).toEqual({ min: 1000000, max: 1800000 });
  });

  it('reads "up to" as a ceiling, not a range', () => {
    expect(yearlyPay('up to ₹48 LPA')).toEqual({ min: null, max: 4800000 });
    expect(yearlyPay('up to ₹14.4 LPA')).toEqual({ min: null, max: 1440000 });
    expect(yearlyPay('up to ₹2.4 Cr')).toEqual({ min: null, max: 24000000 });
    expect(yearlyPay('upto  ₹15,00,000 per annum')).toEqual({ min: null, max: 1500000 });
    expect(yearlyPay('Up to ₹60 LPA + performance bonus on outcomes')).toEqual({ min: null, max: 6000000 });
  });

  it('gives no figure when the page gives none, or gives another unit', () => {
    for (const s of [null, '', 'Not Disclosed', 'Honorarium-based', 'Performance-Based Compensation | Negotiable',
      'Performance-based stipend of up to INR 2,50,000 per month (India) or CHF 25,000 per month (overseas interns)',
      'Top of the market, fixed in writing in the offer']) expect(yearlyPay(s)).toBeNull();
  });
});

describe('experience and education are stated or absent, never guessed', () => {
  it('takes the least number of years the posting asks for', () => {
    expect(statedExperienceMonths(['Experience: 2 to 5 years of relevant work, or a doctorate in the field.'])).toBe(24);
    expect(statedExperienceMonths(['Experience: 10 or more years, with results that changed how a technical area is approached.'])).toBe(120);
    expect(statedExperienceMonths(['3–40+ years of martial arts experience.'])).toBe(36);
    expect(statedExperienceMonths(['10+ years total professional experience, of which 5+ years in technical / research leadership'])).toBe(120);
    expect(statedExperienceMonths(['7+ years ML engineering or research'])).toBe(84);
  });

  it('says nothing when no minimum is asked for', () => {
    expect(statedExperienceMonths(['0–2 years of experience in product design'])).toBeNull();
    expect(statedExperienceMonths(['Experience: Up to 2 years, or a completed research degree.'])).toBeNull();
    expect(statedExperienceMonths(['3rd year students may apply', 'Curiosity and care'])).toBeNull();
    expect(statedExperienceMonths(['5+ years of experience preferred'])).toBeNull();
  });

  it('reads the least degree that must be finished', () => {
    expect(statedEducation(["Bachelor's or Master's degree in Business Administration, Engineering, or a related field."])?.category).toBe('bachelor degree');
    expect(statedEducation(["Education: Master's degree or doctorate in a relevant discipline, or equivalent demonstrated research output."]))
      .toEqual({ category: 'postgraduate degree', experienceInstead: true });
    expect(statedEducation(['PhD in AI, ML, or NLP with strong publication record'])?.category).toBe('postgraduate degree');
    expect(statedEducation(['Degree in Statistics, Mathematics, or Data Science'])?.category).toBe('bachelor degree');
    expect(statedEducation(['BS/MS in CS, AI, Mathematics, or related field'])?.category).toBe('bachelor degree');
    expect(statedEducation(['MS/PhD in Statistics, Mathematics, or related field'])?.category).toBe('postgraduate degree');
    expect(statedEducation(['Advanced degree in Sanskrit, Classical Studies, or Indology'])?.category).toBe('postgraduate degree');
  });

  it('does not read a degree out of ordinary words, preferences or student wording', () => {
    for (const line of [
      'Some experience of meeting customers', 'Good command of MS Office and MS Excel', 'Availability: 5 hrs/day, 6 days/week',
      "Bachelor's degree preferred; advanced qualifications are an advantage.", 'Ph.D. is preferred but not mandatory.',
      'Pursuing LLB or LLM', 'Pursuing or recently completed any undergraduate degree',
      'Education: Final years of an undergraduate degree, or a postgraduate student, in a relevant discipline.',
      'Institution, degree, titles, and prior affiliations are secondary to demonstrated merit and capability.',
    ]) expect(statedEducation([line]), line).toBeNull();
  });

  it('never states either for a training place', () => {
    expect(statedRequirements({ requirements: ['5+ years in engineering', "Bachelor's degree in Law"], engagementType: 'Internship', level: 'Intern', title: 'Legal Intern', slug: 'legal-intern' }))
      .toEqual({ experienceMonths: null, education: null });
  });
});

describe('engagement', () => {
  it('uses the search engine word for each engagement', () => {
    const t = (engagementType: string, level = 'Mid', title = 'Analyst') => employmentType({ engagementType, level, title, slug: 'x' });
    expect(t('Full-Time')).toBe('FULL_TIME');
    expect(t('Part-Time')).toBe('PART_TIME');
    expect(t('Contract')).toBe('CONTRACTOR');
    expect(t('Consultant')).toBe('CONTRACTOR');
    expect(t('Volunteer')).toBe('VOLUNTEER');
    expect(t('Fellowship')).toBe('OTHER');
  });

  it('calls a training place an internship even when the engagement column says full time', () => {
    expect(employmentType({ engagementType: 'Full-Time', level: 'Intern', title: 'Aerospace Research Engineering Intern', slug: 'a' })).toBe('INTERN');
    expect(employmentType({ engagementType: 'Apprenticeship', level: 'Apprentice', title: 'Software Apprentice', slug: 'b' })).toBe('INTERN');
  });
});

const facts = (over: Partial<JobFacts> = {}): JobFacts => ({
  slug: 'strategy-lead', title: 'Strategy Lead', engagementType: 'Full-Time', level: 'Lead',
  location: 'On-site — Kolkata, West Bengal, India', pay: 'INR 25 - 45 LPA',
  hours: '5 days per week, 8 hours per day',
  requirements: ['8+ years in strategy, consulting, or corporate development', "Bachelor's degree in Economics or equivalent experience"],
  sections: [
    { heading: 'About the role', text: 'Lead strategy work for clients across several industries.\n\nYou will own the plan and the numbers.' },
    { heading: 'What you will do', items: ['Frame the question', 'Write the <answer> & defend it'] },
    { heading: 'Empty section', items: [] },
  ],
  postedAt: '2026-08-12T10:00:00Z', closesAt: null, acceptsApplications: true, ...over,
});

describe('the JobPosting object', () => {
  const ld = jobPostingJsonLd(facts()) as any;

  it('carries the four required facts', () => {
    expect(ld['@type']).toBe('JobPosting');
    expect(ld.title).toBe('Strategy Lead');
    expect(ld.datePosted).toBe('2026-08-12');
    expect(ld.hiringOrganization.name).toBe('EduRankAI');
    expect(ld.jobLocation).toEqual({ '@type': 'Place', address: { '@type': 'PostalAddress', addressLocality: 'Kolkata', addressRegion: 'West Bengal', addressCountry: 'IN' } });
  });

  it('names the address the site is served on, and a logo Google can use', () => {
    expect(ld.url).toBe('https://www.edurankai.in/careers/strategy-lead');
    expect(ld.hiringOrganization.sameAs).toBe('https://www.edurankai.in');
    expect(ld.hiringOrganization.logo).toMatch(/\.png$/);
  });

  it('describes the job with the tags Google reads, and escapes everything else', () => {
    expect(ld.description).toContain('<p>What you will do</p><ul><li>Frame the question</li>');
    expect(ld.description).toContain('Write the &lt;answer&gt; &amp; defend it');
    expect(ld.description).not.toContain('Empty section');
    expect(ld.description.replace(/<\/?(?:p|ul|li)>/g, '')).not.toMatch(/<[a-z]/i);
  });

  it('publishes a real range as a salary, and a ceiling as nothing', () => {
    expect(ld.baseSalary.value).toEqual({ '@type': 'QuantitativeValue', minValue: 2500000, maxValue: 4500000, unitText: 'YEAR' });
    expect((jobPostingJsonLd(facts({ pay: 'up to ₹48 LPA' })) as any).baseSalary).toBeUndefined();
    expect((jobPostingJsonLd(facts({ pay: 'Not Disclosed' })) as any).baseSalary).toBeUndefined();
    expect((jobPostingJsonLd(facts({ pay: '₹12 LPA' })) as any).baseSalary.value).toEqual({ '@type': 'QuantitativeValue', value: 1200000, unitText: 'YEAR' });
  });

  it('never gives a training place a salary, a degree or years of experience', () => {
    const t = jobPostingJsonLd(facts({ slug: 'legal-intern', title: 'Legal Intern', engagementType: 'Internship', level: 'Intern', pay: 'INR 3 - 4 LPA' })) as any;
    expect(t.employmentType).toBe('INTERN');
    expect(t.baseSalary).toBeUndefined();
    expect(t.educationRequirements).toBeUndefined();
    expect(t.experienceRequirements).toBeUndefined();
  });

  it('states a closing date only when there is one, and never the claim of a one-step application', () => {
    expect(ld.validThrough).toBeUndefined();
    expect(ld.directApply).toBeUndefined();
    expect(ld.jobLocationType).toBeUndefined();
    const dated = jobPostingJsonLd(facts({ closesAt: '2027-01-31T18:29:00Z' }), Date.parse('2026-12-21T00:00:00Z')) as any;
    expect(dated.validThrough).toBe('2027-01-31T18:29:00.000Z');
  });

  it('is absent when the job is closed, past its date, undated or has nothing to say', () => {
    expect(jobPostingJsonLd(facts({ acceptsApplications: false }))).toBeNull();
    expect(jobPostingJsonLd(facts({ closesAt: '2026-01-01T00:00:00Z' }), Date.parse('2026-12-21T00:00:00Z'))).toBeNull();
    expect(jobPostingJsonLd(facts({ postedAt: null }))).toBeNull();
    expect(jobPostingJsonLd(facts({ sections: [] }))).toBeNull();
  });

  it('lists every place of a job that has several', () => {
    const many = jobPostingJsonLd(facts({ location: 'Pan India' })) as any;
    expect(Array.isArray(many.jobLocation)).toBe(true);
    expect(many.jobLocation.length).toBe(PAN_INDIA_CITIES.length);
    expect((jobPostingJsonLd(facts({ location: 'Field (India) with travel' })) as any).jobLocation.address)
      .toEqual({ '@type': 'PostalAddress', addressCountry: 'IN' });
  });

  it('allows experience in place of a degree only when the posting says so and asks for experience', () => {
    expect(ld.experienceInPlaceOfEducation).toBe(true);
    expect(ld.experienceRequirements.monthsOfExperience).toBe(96);
    expect((jobPostingJsonLd(facts({ requirements: ["Bachelor's degree or equivalent experience"] })) as any).experienceInPlaceOfEducation).toBeUndefined();
  });
});

describe('writing it into the page', () => {
  it('cannot be ended early by text that contains a closing tag', () => {
    const html = ldScripts({ '@type': 'Thing', name: '</script><script>alert(1)</script>' });
    expect(html.match(/<\/script>/g)?.length).toBe(1);
    expect(JSON.parse(html.slice(html.indexOf('>') + 1, html.lastIndexOf('<')))).toEqual({ '@type': 'Thing', name: '</script><script>alert(1)</script>' });
  });

  it('writes nothing at all when there is no object', () => {
    expect(ldScripts(null, undefined)).toBe('');
  });

  it('builds the breadcrumb with full addresses', () => {
    const b = breadcrumbJsonLd([{ name: 'Careers', path: '/careers' }, { name: 'Strategy Lead', path: '/careers/strategy-lead' }]) as any;
    expect(b.itemListElement[1]).toEqual({ '@type': 'ListItem', position: 2, name: 'Strategy Lead', item: 'https://www.edurankai.in/careers/strategy-lead' });
  });

  it('keeps headings readable in plain paragraphs', () => {
    expect(descriptionHtml([{ heading: 'A', text: 'one\ntwo' }])).toBe('<p>A</p><p>one</p><p>two</p>');
  });
});
