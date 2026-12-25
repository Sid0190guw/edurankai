// src/lib/hrms/hr-workbench.test.ts — the HR workbench as data: which calculators belong to which of
// the seventeen HR specialisations, and the duty card each one carries.
import { describe, expect, it } from 'vitest';
import {
  WORKBENCH_TOOLS, SPECIALISATION_TOOLS, SPECIALISATIONS_WITHOUT_A_CORE_TOOL,
  runWorkbenchTool, specialisationForSlug, specialisationCard, toolKeysFor, toolsToShow,
} from './hr-workbench';
import { TOOLS as HRMS_TOOLS } from './workbench';
import { TOOLS as RECRUITMENT_TOOLS } from '@/lib/recruitment/workbench';
import { HR_SPECIALISATION_LISTINGS } from '@/lib/recruitment/internship-terms';
import { TITLES_REQUIRING_VALIDATION } from './catalogue';

const KEYS = Array.from({ length: 17 }, (_, i) => 'R' + String(i + 1).padStart(2, '0'));
const input = (values: Record<string, string>) => ({
  get: (n: string) => values[n] ?? '',
  has: (n: string) => n in values,
});

describe('the calculators', () => {
  it('are both benches, HRMS first, 27 in all, and no key is used twice', () => {
    expect(WORKBENCH_TOOLS.length).toBe(HRMS_TOOLS.length + RECRUITMENT_TOOLS.length);
    expect(WORKBENCH_TOOLS.length).toBe(27);
    const keys = WORKBENCH_TOOLS.map((t) => t.key);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    expect(keys.slice(0, HRMS_TOOLS.length)).toEqual(HRMS_TOOLS.map((t) => t.key));
  });

  it('run on the bench each key belongs to, and an unknown key is an error line, not a throw', () => {
    const recruitmentKey = RECRUITMENT_TOOLS[0].key;
    const hrmsKey = HRMS_TOOLS[0].key;
    // Empty input: each bench answers with its own sentence; neither throws.
    expect(() => runWorkbenchTool(recruitmentKey, input({}))).not.toThrow();
    expect(() => runWorkbenchTool(hrmsKey, input({}))).not.toThrow();
    const nope = runWorkbenchTool('no-such-tool', input({}));
    expect(nope.ok).toBe(false);
    expect(nope.error).toBeTruthy();
  });
});

describe('the specialisations', () => {
  it('are exactly R01 to R17', () => {
    expect(Object.keys(SPECIALISATION_TOOLS).sort()).toEqual(KEYS);
  });

  it('start only with calculators that exist, each at most once', () => {
    const known = new Set(WORKBENCH_TOOLS.map((t) => t.key));
    for (const k of KEYS) {
      const list = SPECIALISATION_TOOLS[k];
      expect(list.length, k).toBeGreaterThan(0);
      expect(list.filter((t) => !known.has(t)), k).toEqual([]);
      expect(list.filter((t, i) => list.indexOf(t) !== i), k).toEqual([]);
    }
  });

  it('name the ones with no core calculator, and those are real keys', () => {
    for (const k of SPECIALISATIONS_WITHOUT_A_CORE_TOOL) expect(KEYS).toContain(k);
  });

  it('each has a duty card from the directive seed', () => {
    for (const k of KEYS) {
      const c = specialisationCard(k);
      expect(c, k).not.toBeNull();
      expect(c!.key).toBe(k);
      for (const field of ['name', 'skill', 'evidenceTest', 'fixedDuty', 'trigger', 'response', 'proof', 'fallback'] as const) {
        expect(String(c![field] || '').trim(), k + ' ' + field).not.toBe('');
      }
      expect(c!.needsTitleValidation).toBe(TITLES_REQUIRING_VALIDATION.includes(k));
      expect(c!.noCoreTool).toBe(SPECIALISATIONS_WITHOUT_A_CORE_TOOL.includes(k));
    }
    expect(specialisationCard('R18')).toBeNull();
    expect(specialisationCard('')).toBeNull();
    expect(specialisationCard(null)).toBeNull();
    expect(specialisationCard(' r02 ')!.key).toBe('R02');
  });

  it('read from the one reviewed listing map, so a listing slug always finds its specialisation', () => {
    for (const [key, listing] of Object.entries(HR_SPECIALISATION_LISTINGS)) {
      if (!listing) {
        // No listing yet: nothing maps to it, and nothing else claims it.
        continue;
      }
      const m = specialisationForSlug(listing.slug);
      expect(m, key).not.toBeNull();
      expect(m!.key).toBe(key);
      expect(m!.match).toBe(listing.match);
      expect(specialisationForSlug('  ' + listing.slug.toUpperCase() + ' ')!.key).toBe(key);
    }
    expect(specialisationForSlug('llm-engineering-intern')).toBeNull();
    expect(specialisationForSlug('')).toBeNull();
    expect(specialisationForSlug(null)).toBeNull();
  });

  it('carry no emoji in anything a person reads', () => {
    const PICTO = /\p{Extended_Pictographic}/u;
    for (const k of KEYS) {
      const c = specialisationCard(k)!;
      const text = Object.values(c).filter((v) => typeof v === 'string').join(' ');
      expect(PICTO.test(text), k).toBe(false);
    }
    for (const t of WORKBENCH_TOOLS) expect(PICTO.test(JSON.stringify(t)), t.key).toBe(false);
  });
});

describe('which tools are shown', () => {
  it('starts with the specialisation, in its own order', () => {
    const shown = toolsToShow(toolKeysFor('R04'), false).map((t) => t.key);
    expect(shown).toEqual([...SPECIALISATION_TOOLS.R04]);
  });

  it('adds every other tool after them when all are asked for', () => {
    const shown = toolsToShow(toolKeysFor('R04'), true).map((t) => t.key);
    expect(shown.length).toBe(27);
    expect(shown.slice(0, SPECIALISATION_TOOLS.R04.length)).toEqual([...SPECIALISATION_TOOLS.R04]);
  });

  it('shows everything when there is no specialisation, rather than an empty page', () => {
    expect(toolKeysFor('R99')).toEqual([]);
    expect(toolsToShow([], false).length).toBe(27);
  });

  it('always includes the tool that was just submitted, so its result lands on its own card', () => {
    const outside = WORKBENCH_TOOLS.map((t) => t.key).find((k) => !SPECIALISATION_TOOLS.R07.includes(k))!;
    const shown = toolsToShow(toolKeysFor('R07'), false, outside).map((t) => t.key);
    expect(shown).toContain(outside);
    expect(shown.filter((k) => k === outside)).toHaveLength(1);
    // An unknown submitted key adds nothing.
    expect(toolsToShow(toolKeysFor('R07'), false, 'no-such-tool').map((t) => t.key)).toEqual([...SPECIALISATION_TOOLS.R07]);
  });
});
