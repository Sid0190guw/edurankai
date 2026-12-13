// Public pages rebuilt in the editorial system: contact, FAQ, ecosystem and the credential ledger.
// What each must keep doing, and what each must no longer say.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (f: string) => readFileSync(f, 'utf8');

describe('contact', () => {
  const s = read('src/pages/contact.astro');
  it('keeps its form handling: honeypot, limits, rate limit, insert', () => {
    expect(s).toMatch(/fd\.get\('website'\)/);
    expect(s).toMatch(/message\.length > 5000/);
    expect(s).toMatch(/overPublicFormLimit\('contact', ip\)/);
    expect(s).toMatch(/INSERT INTO contact_submissions/);
  });
  it('logs the real database reason when the insert fails', () => {
    expect(s).toMatch(/console\.error\('\[contact\] insert failed:', err\?\.cause\?\.message \|\| err\?\.message\)/);
  });
  it('every visible field has a label tied to it', () => {
    for (const id of ['ctName', 'ctEmail', 'ctCategory', 'ctSubject', 'ctMessage']) {
      expect(s, id).toContain('for="' + id + '"');
      expect(s, id).toContain('id="' + id + '"');
    }
  });
  it('announces an error to assistive technology', () => {
    expect(s).toMatch(/class="ct-err" role="alert"/);
  });
});

describe('FAQ', () => {
  const s = read('src/pages/faq.astro');
  it('describes EduRankAI the way /about does, and never as a university or as having reached ASI', () => {
    expect(s).toMatch(/SITE\.description/);
    expect(s).toMatch(/Is EduRankAI a university\?', a: 'No\./);
    expect(s).toMatch(/Has EduRankAI built artificial superintelligence\?', a: 'No\./);
    expect(s).not.toMatch(/frontier AI research lab/);
  });
  it('states the internship rule as the compensation module does', () => {
    expect(s).toMatch(/unpaid, with one exception: the LLM Engineering Internship/);
  });
  it('still publishes FAQPage structured data', () => {
    expect(s).toMatch(/'@type': 'FAQPage'/);
  });
});

describe('ecosystem', () => {
  const s = read('src/pages/ecosystem.astro');
  it('keeps the explicit failure state instead of an empty list', () => {
    expect(s).toMatch(/productsReadable = false/);
    expect(s).toMatch(/not an empty portfolio/);
  });
  it('reads status words from an array, not a typed map inside JSX', () => {
    expect(s).not.toMatch(/STATUS_LABELS|STATUS_COLORS/);
  });
});

describe('credential ledger', () => {
  const s = read('src/pages/verify/index.astro');
  it('does not list holders\' names on the public, cached page', () => {
    const markup = s.slice(s.indexOf('<BaseLayout'));
    expect(markup).not.toMatch(/holder_name|user_name|holderName/);
  });
  it('makes no claim about the key or anchoring that is not true', () => {
    expect(s).not.toMatch(/never leaves EduRankAI's server/);
    expect(s).not.toMatch(/can additionally be anchored/);
  });
  it('a failed read is marked degraded, and the search works without a script', () => {
    expect(s).toMatch(/x-era-degraded/);
    expect(s).toMatch(/<form class="vf-search" action="\/verify" method="get"/);
    expect(s).not.toMatch(/<script/);
  });
});

describe('developers', () => {
  const s = read('src/pages/developers.astro');
  it('is a light editorial page, not a dark one', () => {
    expect(s).toMatch(/@\/styles\/editorial\.css/);
    expect(s).not.toMatch(/background:\s*#0a0a0c/);
  });
  it('takes the lab count from the catalogue instead of a hard-coded number', () => {
    expect(s).toMatch(/LAB_CATALOGUE\.length/);
    expect(s).not.toMatch(/36\+/);
  });
});

describe('lab catalogue', () => {
  it('lists every lab once, so the API and the authoring picker show no duplicates', async () => {
    const src = read('src/lib/aquintutor-authoring.ts');
    const body = src.slice(src.indexOf('export const LAB_CATALOGUE = ['), src.indexOf('];', src.indexOf('export const LAB_CATALOGUE = [')));
    const slugs = (body.replace(/\/\/[^\n]*/g, '').match(/'([a-z0-9-]+)'/g) || []).map((x) => x.slice(1, -1));
    expect(slugs.length).toBeGreaterThan(30);
    expect(new Set(slugs).size).toBe(slugs.length);
  });
});

describe('events', () => {
  const s = read('src/pages/events.astro');
  it('runs no DDL on a page view', () => {
    expect(s).not.toMatch(/ALTER TABLE/);
  });
  it('a failed read is marked degraded and said, not shown as "no events"', () => {
    expect(s).toMatch(/x-era-degraded/);
    expect(s).toMatch(/could not be loaded just now/);
  });
  it('names no outside platform in its copy', () => {
    expect(s).not.toMatch(/LinkedIn/);
  });
});

describe('labs', () => {
  const s = read('src/pages/labs.astro');
  it('is in the editorial system and names no other company\'s product', () => {
    expect(s).toMatch(/@\/styles\/editorial\.css/);
    expect(s).not.toMatch(/Canvas|Moodle|Blackboard/);
  });
  it('claims only the LTI version that exists', () => {
    expect(s).toMatch(/LTI 1\.1/);
    expect(s).not.toMatch(/LTI 1\.3|SSO/);
  });
});
