// What public pages may claim, and what HR screens may presume.
//
// A certification is a fact somebody else attests to. None has been obtained, so no public page may
// name one. The same goes for a PIP: it is support with a record, not a step on the way to a
// decided outcome, and the screen that closes one must not offer an ending.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXED_PAGES } from './sitemap';

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(astro|ts|md)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p);
  }
  return out;
}

// Certification and audit claims. "WCAG" is not here: aiming at a standard is a fair thing to say,
// and the accessibility statement says exactly how far short of it the site is.
const CLAIM = /\bSOC ?2\b|ISO(?:\/IEC)? ?27001|\bFERPA\b|\bHIPAA\b|PCI[- ]?DSS|penetration tests?|third-party audits?/i;

describe('public pages', () => {
  it('claim no certification or audit that has not been obtained', () => {
    const files = [...walk('src/pages'), ...walk('src/components'), 'public/llms.txt']
      .filter((f) => !/[\\/](admin|api)[\\/]/.test(f));
    const hits = files.filter((f) => CLAIM.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('keep Meet, an internal staff tool, out of search and out of the sitemap', () => {
    const meet = readFileSync('src/pages/products/meet.astro', 'utf8');
    expect(meet).toMatch(/noindex=\{true\}/);
    expect(meet).not.toMatch(/pricing|SDK|per month|attendees/i);
    expect(FIXED_PAGES).not.toContain('/products/meet');
  });
});

describe('HR screens', () => {
  it('do not close a PIP by proceeding to an ending', () => {
    const page = readFileSync('src/pages/admin/hr/employees/[id].astro', 'utf8');
    const pip = page.slice(page.indexOf('id="panel-pip"'), page.indexOf('id="panel-pip"') + 20000);
    expect(pip).not.toMatch(/terminat/i);
  });

  it('do not offer an intern pay for overtime, on the form or behind it', () => {
    const page = readFileSync('src/pages/portal/employee/attendance/overtime.astro', 'utf8');
    expect(page).toMatch(/convertTo: !workspace\?\.isIntern && /);
    const form = page.slice(page.indexOf('{workspace?.isIntern ? ('));
    expect(form.indexOf('value="pay"')).toBeGreaterThan(form.indexOf(') : ('));
    // Payroll does not read overtime, so the page must not say it does.
    expect(page).not.toMatch(/for payroll to read/);
  });
});
