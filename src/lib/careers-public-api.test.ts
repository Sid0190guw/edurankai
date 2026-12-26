// The two public JSON answers about postings, under the one public rule (Recruitment C2b-1):
//   /api/jobs-feed        - the feed a mirror board copies; a posting that leaves it is taken down there.
//   /api/careers/posting  - one posting for the preview dialog on the careers pages.
// The database and the posting lookup are stand-ins; what is checked is what each route decides.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const world = vi.hoisted(() => ({
  rows: [] as any[],
  fields: null as any,
  where: null as any,
  fail: null as any,
  found: null as any,
}));

vi.mock('@/lib/db', () => ({
  db: {
    select: (fields: any) => {
      world.fields = fields;
      return {
        from: () => ({
          where: async (w: any) => {
            world.where = w;
            if (world.fail) throw world.fail;
            return world.rows;
          },
        }),
      };
    },
  },
}));

vi.mock('@/lib/xscale/roles-ext', () => ({
  getOpportunityBySlug: async () => world.found,
}));

import { GET as feedGET } from '@/pages/api/jobs-feed';
import { GET as postingGET } from '@/pages/api/careers/posting';
import { liveRoleClause } from '@/lib/xscale/public-role';

const dialect = new PgDialect();
const text = (q: any) => dialect.sqlToQuery(q).sql.replace(/\s+/g, ' ').trim();

const FUTURE = new Date(Date.now() + 7 * 86400000);
const PAST = new Date(Date.now() - 86400000);

function feedRow(slug: string, over: Record<string, unknown> = {}) {
  return {
    slug, title: 'Role ' + slug, isOpen: true, applicationDeadline: null, jobStatus: null, sortOrder: 0,
    engagementType: 'Full-Time', level: 'Mid', location: 'Kolkata', about: 'About ' + slug + '.',
    responsibilities: [], skills: [], eligibility: [], departmentId: 'research', salary: null,
    ...over,
  };
}

beforeEach(() => {
  world.rows = []; world.fields = null; world.where = null; world.fail = null; world.found = null;
});

describe('/api/jobs-feed', () => {
  it('asks the shared rule, with the status read through the row', async () => {
    await feedGET({} as any);
    expect(text(world.where)).toBe(text(sql`${liveRoleClause('roles', 'row')}`));
    expect(text(sql`${world.fields.jobStatus}`)).toBe("to_jsonb(roles)->>'job_status'");
  });

  it('never lists a posting its own page calls closed, even if the read returned it', async () => {
    world.rows = [
      feedRow('live'),
      feedRow('live-published', { jobStatus: 'PUBLISHED', applicationDeadline: FUTURE }),
      feedRow('closed-but-ticked', { jobStatus: 'CLOSED' }),
      feedRow('paused', { jobStatus: 'PAUSED' }),
      feedRow('filled', { jobStatus: 'FILLED' }),
      feedRow('held', { jobStatus: 'on_hold' }),
      feedRow('unticked', { jobStatus: 'PUBLISHED', isOpen: false }),
      feedRow('expired', { applicationDeadline: PAST }),
    ];
    const res = await feedGET({} as any);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.jobs.map((j: any) => j.externalId)).toEqual(['live', 'live-published']);
    expect(body.count).toBe(2);
  });

  it('answers a failed read with a 500 that no cache keeps', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    world.fail = new Error('connection terminated');
    const res = await feedGET({} as any);
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await res.json()).count).toBe(0);
    log.mockRestore();
  });
});

function posting(row: Record<string, unknown>, jobStatus: string | null) {
  return {
    readable: true,
    division: null,
    ext: { jobStatus, researchClassification: null, careerLevel: null, scaleMinExp: null, scaleMaxExp: null },
    row: {
      slug: 'data-analyst', title: 'Data Analyst', level: 'Mid', function: 'Analytics',
      engagement_type: 'Full-Time', duration: null, location: 'Kolkata', about: 'You will analyse data.',
      responsibilities: ['Build reports'], skills: ['SQL'], eligibility: ['A degree'],
      is_open: true, application_deadline: null,
      ...row,
    },
  };
}
const ask = (slug = 'data-analyst') => postingGET({ request: new Request('https://example.org/api/careers/posting?slug=' + slug) } as any);

describe('/api/careers/posting', () => {
  it('answers 404 for a posting with no public page, and gives nothing of it away', async () => {
    for (const s of ['DRAFT', 'PENDING_APPROVAL', 'ARCHIVED', 'HELD', ' on_hold ']) {
      world.found = posting({ title: 'Secret draft title' }, s);
      const res = await ask();
      const raw = await res.text();
      expect({ s, status: res.status }).toEqual({ s, status: 404 });
      expect(JSON.parse(raw)).toEqual({ ok: false, readable: true, notFound: true, error: 'That posting is no longer listed.' });
      expect(raw).not.toContain('Secret draft title');
    }
  });

  it('still answers for a closed posting, and says it is not accepting', async () => {
    world.found = posting({}, 'CLOSED');
    const body = await (await ask()).json();
    expect(body.ok).toBe(true);
    expect(body.posting.status).toBe('CLOSED');
    expect(body.posting.accepting).toBe(false);
    expect(body.posting.applyHref).toBe(null);
  });

  it('treats a published posting with its box unticked as closed (D2)', async () => {
    world.found = posting({ is_open: false }, 'PUBLISHED');
    const body = await (await ask()).json();
    expect(body.posting.status).toBe('CLOSED');
    expect(body.posting.accepting).toBe(false);
  });

  it('offers the apply link for a posting on offer', async () => {
    world.found = posting({ application_deadline: FUTURE.toISOString() }, ' published ');
    const res = await ask();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.posting.accepting).toBe(true);
    expect(body.posting.applyHref).toBe('/apply?role=data-analyst');
    expect(res.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=300');
  });

  it('drops pay claims from an unpaid internship, as the job page and the feed do', async () => {
    world.found = posting({
      slug: 'ai-research-intern', level: 'Intern', engagement_type: 'Internship', title: 'AI Research Intern',
      about: 'You will run experiments. Stipend: INR 15,000 - 35,000 per month.',
      responsibilities: ['Run experiments', 'Stipend of up to 1,000 CHF during the internship period.'],
      eligibility: ['Currently studying', 'Up to 1,000 CHF plus a performance bonus.'],
    }, 'PUBLISHED');
    const body = await (await ask('ai-research-intern')).json();
    expect(body.posting.about).toBe('You will run experiments.');
    expect(body.posting.responsibilities).toEqual(['Run experiments']);
    expect(body.posting.eligibility).toEqual(['Currently studying']);
  });

  it('leaves the one paid programme and non-trainee roles as written', async () => {
    const about = 'You will train models. Stipend: INR 15,000 - 35,000 per month.';
    world.found = posting({ slug: 'llm-engineering-intern', level: 'Intern', engagement_type: 'Internship', about }, 'PUBLISHED');
    expect((await (await ask('llm-engineering-intern')).json()).posting.about).toBe(about);
    world.found = posting({ about }, 'PUBLISHED');
    expect((await (await ask()).json()).posting.about).toBe(about);
  });

  it('keeps a failed read apart from a missing posting', async () => {
    world.found = { readable: false, row: null, ext: {}, division: null };
    const failed = await ask();
    expect(failed.status).toBe(503);
    expect(failed.headers.get('cache-control')).toBe('no-store');
    world.found = { readable: true, row: null, ext: {}, division: null };
    expect((await ask()).status).toBe(404);
  });
});
