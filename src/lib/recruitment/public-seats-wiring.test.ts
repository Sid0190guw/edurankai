// Where the seats are shown and where Apply decides (Recruitment C2b-3), pinned in the pages themselves.
// The pages are .astro files the unit tests cannot render, so their wiring is read as text: each pin
// names a line whose absence would show a number the count does not support, or tell a candidate
// something that was not written.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('@/lib/db', () => ({ db: { execute: async () => [] } }));
vi.mock('@/lib/schema-bootstrap', () => ({ operatorRun: () => false }));

import { FLAG_CATALOG } from '@/lib/feature-flags';
import { isPublicCacheable } from '@/lib/edge-cache';

const file = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf8');
const code = (p: string) => file(p).replace(/^\s*\/\/.*$/gm, '');

describe('the switch', () => {
  it('ships off, in the Recruitment group, with an environment fallback', () => {
    const f = FLAG_CATALOG.find((x) => x.key === 'recruitmentPublicSeats');
    expect(f).toBeTruthy();
    expect(f).toMatchObject({ def: false, group: 'Recruitment', env: 'RECRUITMENT_PUBLIC_SEATS' });
    expect(f!.desc).toMatch(/never who holds them/);
  });

  it('the careers pages read it as a display switch, Apply and the preview read it strictly', () => {
    for (const p of ['src/pages/careers/[slug].astro', 'src/pages/careers/opportunities.astro']) {
      expect(code(p), p).toContain("isFeatureEnabled('recruitmentPublicSeats')");
      expect(code(p), p).not.toContain("featureSwitchState('recruitmentPublicSeats')");
    }
    expect(code('src/lib/recruitment/apply-waitlist.ts')).toContain('featureSwitchState(APPLY_WAITLIST_SWITCH)');
    expect(code('src/lib/recruitment/apply-waitlist.ts')).not.toContain('isFeatureEnabled');
    expect(code('src/pages/admin/recruitment/seats.astro')).toContain("featureSwitchState('recruitmentPublicSeats')");
  });
});

describe('the job page', () => {
  const page = code('src/pages/careers/[slug].astro');

  it('no longer shows the AICTE intern figure as a second number of positions', () => {
    expect(page).not.toMatch(/k: 'Positions'/);
    expect(page).not.toMatch(/noOfInterns/);
    expect(page).toContain("{ k: 'Seats', v: seatsFact }");
  });

  it('reads its own seats, only for a posting taking applications, and keeps a failed count out of the CDN', () => {
    expect(page).toContain("acceptsApplications ? isFeatureEnabled('recruitmentPublicSeats') : Promise.resolve(false)");
    expect(page).toContain("readListedSeats([String(r.id)], civilToday(), 'careers/job')");
    expect(page).toContain("if (seatsUnknown || waitlistReady === 'unknown') Astro.response.headers.set('x-era-degraded', '1');");
    // Declared before the facts that print it: const is not hoisted.
    expect(page.indexOf('const seatsFact =')).toBeGreaterThan(-1);
    expect(page.indexOf('const seatsFact =')).toBeLessThan(page.indexOf('const facts: Fact[] = ['));
    // Shown beside the facts with the moment it was counted, and the waitlist notice beside Apply.
    expect(page).toContain('{seatsAsOf && <p class="ed-small jb-asof">{seatsAsOf}</p>}');
    expect(page).toContain('{seatsFullNotice && <p class="jb-wait" role="note">{seatsFullNotice}</p>}');
  });

  it('promises a waitlist place only when the waitlist can take one from Apply', () => {
    // Asked only for a role whose every seat is held, and the promise only on the second shape.
    expect(page).toContain('const waitlistReady = seatsShown && seatsShown.full ? await waitlistShape() : null;');
    expect(page).toContain("waitlistReady === 'second' ? SEATS_FULL_NOTICE : SEATS_FULL_NOTICE_NO_PLACE");
    expect(page.match(/SEATS_FULL_NOTICE\b(?!_)/g)).toHaveLength(2); // the import and the one guarded use
  });

  it('puts no seat number in the structured data', () => {
    const ld = page.slice(page.indexOf('const jobFacts: JobFacts = {'), page.indexOf('const ldHtml'));
    expect(ld.length).toBeGreaterThan(100);
    expect(ld).not.toMatch(/seat/i);
  });
});

describe('the opportunities list and its card', () => {
  const page = code('src/pages/careers/opportunities.astro');
  const card = code('src/components/careers/OpportunityCard.astro');

  it('counts the whole page in one read, and passes each card its own view', () => {
    expect(page).toContain("const seatsSwitch = result.rows.length > 0 ? await isFeatureEnabled('recruitmentPublicSeats') : false;");
    expect(page).toContain("readListedSeats(result.rows.map((x) => x.id), civilToday(), 'careers/opportunities')");
    expect(page).toContain('<OpportunityCard role={r} seats={seatsFor(r.id)} />');
    expect(page.match(/readListedSeats\(/g)).toHaveLength(1);
    expect(page).toContain("if (seatsUnknown) Astro.response.headers.set('x-era-degraded', '1');");
    expect(page).toContain("if (unreadable) Astro.response.headers.set('x-era-degraded', '1');");
  });

  it('the card prints a seat line only from a view that has seats; the team and division pages pass none', () => {
    expect(card).toContain("seats?: PublicSeatView | null;");
    expect(card).toContain("const seatLine = seats && seats.show === 'seats' ? seatsText(seats, 'card') : '';");
    for (const p of ['src/pages/careers/department/[id].astro', 'src/pages/careers/division/[slug].astro']) {
      expect(code(p), p).toMatch(/<OpportunityCard /);
      expect(code(p), p).not.toMatch(/<OpportunityCard[^>]*seats=/);
    }
  });
});

describe('Apply', () => {
  const step6 = code('src/pages/apply/step-6.astro');
  const confirmation = code('src/pages/apply/confirmation.astro');

  it('step 6 decides on the server after the application exists and before the confirmation page, and cannot fail the submission', () => {
    const made = step6.indexOf('const newAppId = await materialiseFromIntent(intentId');
    const placed = step6.indexOf('await placeAtApply({ applicationId: String(newAppId), todayIso: civilToday() });');
    const sent = step6.indexOf("return Astro.redirect('/apply/confirmation?id=' + newAppId);");
    expect(made).toBeGreaterThan(-1);
    expect(placed).toBeGreaterThan(made);
    expect(sent).toBeGreaterThan(placed);
    const between = step6.slice(made, sent);
    expect(between).toMatch(/try \{\s*const \{ placeAtApply \} = await import\('@\/lib\/recruitment\/apply-waitlist'\);/);
    expect(between).toMatch(/\} catch \(e: any\) \{\s*console\.error\('\[apply\/step-6\] waitlist place:'/);
    expect(step6.match(/placeAtApply\(/g)).toHaveLength(1);
  });

  it('the confirmation page tells the candidate only from the place itself, and drops the five-day promise for it', () => {
    expect(confirmation).toContain('role_id::text AS "roleId"');
    // Only a place Apply made, and only while the application is open.
    expect(confirmation).toContain("(await waitingApplyPlace(String(appInfo.roleId), String(appInfo.id))) === 'waiting'");
    expect(confirmation).toContain('const onWaitlist = appInfo.roleId && applicationIsOpen(appInfo.status)');
    expect(confirmation).not.toMatch(/waitingPlace\(/);
    expect(confirmation).toContain('{onWaitlist && (');
    expect(confirmation).toMatch(/\{onWaitlist \? \(\s*<span>A person reads your application as usual\./);
    expect(confirmation).toContain('{!onWaitlist && (');
    // Its own application only: the read is keyed to the signed-in applicant, as before.
    expect(confirmation).toContain('WHERE id = ${appId} AND applicant_user_id = ${user.id}');
  });
});

describe('the cached careers pages', () => {
  it('stay cacheable and read nobody', () => {
    for (const [path, p] of [['/careers/x', 'src/pages/careers/[slug].astro'], ['/careers/opportunities', 'src/pages/careers/opportunities.astro']]) {
      expect(isPublicCacheable(path), path).toBe(true);
      expect(code(p), p).not.toMatch(/Astro\.locals/);
    }
    expect(code('src/components/careers/OpportunityCard.astro')).not.toMatch(/Astro\.locals/);
  });
});

describe('the vacancy desks', () => {
  it('say Apply gives a place only once the waitlist is up to date, and only where the careers page shows every seat held', () => {
    expect(code('src/pages/admin/recruitment/seats/[id].astro').replace(/\s+/g, ' ')).toContain(
      'While seats are shown on the careers pages, and once Create module tables has brought the waitlist up to date, Apply also gives a place to an application made while the careers page of its role shows every seat held; it shows as added by Apply, and the seats page says whether Apply can add one now.');
    expect(code('src/pages/portal/hr/postings/[id].astro').replace(/\s+/g, ' ')).toContain(
      'While seats are shown on the careers pages, and once an administrator has brought the waitlist up to date from the admin console, Apply also gives a place to an application made while the careers page of its role shows every seat held; it shows as added by Apply.');
    for (const p of ['src/pages/admin/recruitment/seats/[id].astro', 'src/pages/portal/hr/postings/[id].astro']) {
      expect(code(p).replace(/\s+/g, ' '), p).not.toMatch(/Apply also gives a place to an application made while every seat is held/);
    }
  });
});

describe('the admin preview', () => {
  it('reads every role through the view the careers pages use, and claims nothing on a partial count', () => {
    const page = code('src/pages/admin/recruitment/seats.astro');
    expect(page).toContain('publicSeatView({ live: v.liveToday, counts: v.counts, finishedJoiners: v.finishedJoiners })');
    expect(page).toContain("value: readsComplete ? publicShown : 'Unknown'");
    expect(page).toContain("value: readsComplete ? publicFull : 'Unknown'");
    expect(page).toContain("case 'public': return readsComplete && publicById.get(v.role.id)?.show === 'seats';");
    // Each role's line, the filter's empty list and the note's count say unknown on a partial count.
    expect(page).toContain("if (!readsComplete) return 'Unknown: the count is incomplete';");
    expect(page).toContain("const publicListUnknown = show === 'public' && !readsComplete;");
    expect(page).toContain(": publicListUnknown ? 'The seats could not be counted completely just now, so which roles would show seats on the careers pages is unknown.'");
    expect(page).toContain("({readsComplete ? publicShown + ', ' + publicFull + ' of them with every seat held' : 'unknown just now'})");
  });

  it('says what Apply does from the switch and the waitlist\u2019s shape, in one set of words for the lead, each line and the tile', () => {
    const page = code('src/pages/admin/recruitment/seats.astro');
    expect(page).toContain('const waitlistReady = await waitlistShape();');
    expect(page).toContain('const applyPreview = applyPlacePreview(publicSwitch, waitlistReady);');
    expect(page).toContain('const publicLead = applyPreview.lead;');
    expect(page).toContain('const fullClause = applyPreview.clause;');
    expect(page).toContain("return seatsText(p, 'fact') + (p.full ? fullClause : '');");
    expect(page).toContain('label: applyPreview.tile,');
    expect(page).toContain('<strong>{publicLead}.</strong>');
    // The note states Apply's rule only with its conditions, and the lead after it says what holds now.
    expect(page.replace(/\s+/g, ' ')).toContain(
      "While the switch is on and the waitlist is up to date, an application made while its role's careers page shows every seat held is stored as usual and also given a place on the role's waitlist, decided again when it is submitted; the candidate is told on the confirmation page and in their thread, and only when the place was written.");
    // No second wording of its own: every sentence about what Apply does comes from the preview. The
    // page names Apply only in the desks' "Apply takes" label.
    expect(page).not.toMatch(/Apply (adds|would add) (a waitlist place|no place)/);
    expect(page.replace('<dt>Apply takes</dt>', '')).not.toMatch(/\bApply\b/);
  });
});
