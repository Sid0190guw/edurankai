// A learner's data export and calendar feeds never answer "nothing" for "the database did not answer".
//
// A subscribed calendar app replaces its copy with whatever a poll returns, so an empty 200 wiped the
// learner's deadlines and study sessions; on a non-2xx answer the app keeps its last good copy. The
// data export handed over a file saying the learner had no lessons or no assessments.
//
// The database is a fake that answers by statement and can fail on one. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({ failOn: null as null | string }));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const text = (typeof q === 'string' ? q : new PgDialect().sqlToQuery(q).sql).replace(/\s+/g, ' ').trim();
      if (world.failOn && text.includes(world.failOn)) {
        throw Object.assign(new Error('select ...'), { cause: { message: 'connection terminated unexpectedly' } });
      }
      if (text.includes('FROM edu_progress')) return [{ ko_id: 'k1', completed: true, seconds: 60, updated_at: '2026-12-01T00:00:00Z' }];
      if (text.includes('FROM edu_attempts')) return [{ assessment_id: 'a1', mode: 'official', pct: 80, passed: true, graded_at: '2026-12-02T00:00:00Z' }];
      if (text.includes('FROM edu_deadlines d')) return [{ id: 'd1', title: 'Essay', kind: 'assignment', due_at: '2026-12-30T10:00:00Z', course_title: 'Writing' }];
      if (text.includes('FROM aq_calendar_feed')) return [{ user_id: 'u1' }];
      if (text.includes('FROM aq_study_plan')) return [{ id: 's1', title: 'Revise', starts_at: '2026-12-28T10:00:00Z', ends_at: '2026-12-28T11:00:00Z', notes: null }];
      if (text.includes('COUNT(*)::int AS total')) return [{ total: 3, due: 1, learning: 0, next_due_at: null }];
      return [];
    },
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureBatch: async () => {}, ensureOnce: async (_k: string, fn: any) => { try { await fn(); } catch {} } }));

import { GET as myData } from '@/pages/api/aquintutor/my-data';
import { GET as deadlineFeed } from '@/pages/aquintutor/calendar/feed.ics';
import { GET as studyFeed } from '@/pages/api/aquintutor/calendar/[token].ics';
import { calToken } from '@/lib/calendar';

beforeEach(() => {
  // The deadline feed's token is signed with this; a test value, never a real one.
  vi.stubEnv('CALENDAR_TOKEN_SECRET', 'test-only-calendar-secret');
  world.failOn = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the learner data export', () => {
  const ask = () => myData({ locals: { user: { id: 'u1' } } } as any);

  it('hands over every lesson and assessment when both reads answered', async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/lesson,k1,completed/);
    expect(body).toMatch(/assessment,a1,official pass/);
  });

  it('makes no file when either read failed', async () => {
    for (const read of ['FROM edu_progress', 'FROM edu_attempts']) {
      world.failOn = read;
      const res = await ask();
      expect([read, res.status]).toEqual([read, 503]);
      expect(await res.text()).toBe('Your learning data could not be read just now, so no file was made. Please try again later.');
      expect(res.headers.get('Content-Disposition')).toBeNull();
    }
  });
});

describe('the deadlines feed', () => {
  const ask = () => deadlineFeed({ url: new URL('https://edurankai.test/aquintutor/calendar/feed.ics?u=u1&t=' + calToken('u1')) } as any);

  it('carries the deadlines when the read answered', async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/BEGIN:VEVENT[\s\S]*Essay/);
  });

  it('answers 503, not an empty calendar, when the read failed', async () => {
    world.failOn = 'FROM edu_deadlines d';
    const res = await ask();
    expect(res.status).toBe(503);
    expect(await res.text()).not.toMatch(/VCALENDAR/);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('the study-plan feed', () => {
  const ask = () => studyFeed({ params: { token: 'a'.repeat(32) } } as any);

  it('carries the planned sessions when every read answered', async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/aq-plan-s1/);
    expect(body).toMatch(/aq-daily-practice/);
  });

  it('answers 503, not a feed missing part of the plan, when a read failed', async () => {
    for (const read of ['FROM aq_study_plan', 'COUNT(*)::int AS total']) {
      world.failOn = read;
      const res = await ask();
      expect([read, res.status]).toEqual([read, 503]);
      expect(await res.text()).not.toMatch(/VCALENDAR/);
    }
  });
});
