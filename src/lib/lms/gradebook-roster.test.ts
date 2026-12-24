// Who is on a gradebook, and whether it says so honestly.
//
// A section roster is read through its course, so a section id from another course is an empty
// roster rather than that course's students. A whole-course roster that stops at the limit says it
// stopped. A read that failed says it failed, instead of passing for an empty or unweighted course.
// One learner's grade is never worked out on part of the record: a failed read throws, nothing is
// frozen from it, and the transcript names the course it could not grade.
//
// The database is a fake that answers by statement. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  enrolled: 0,
  sectionFound: true,
  failOn: null as null | string,
  scoreRows: [] as any[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      const text = r.sql.replace(/\s+/g, ' ').trim();
      world.queries.push({ text, params: r.params });
      if (world.failOn && text.includes(world.failOn)) {
        throw Object.assign(new Error('select ...'), { cause: { message: 'connection terminated unexpectedly' } });
      }
      if (text.startsWith('SELECT 1 AS ok FROM lms_sections')) return world.sectionFound ? [{ ok: 1 }] : [];
      // One learner's scores, for gradeForLearner.
      if (text.includes('FROM lms_assignments a LEFT JOIN lms_submissions s')) return world.scoreRows;
      // The transcript's courses in progress: one.
      if (text.includes('FROM training_enrollments te JOIN training_courses c')) {
        return [{ course_id: 'c0000000-0000-4000-8000-000000000003', course_title: 'Essays', course_slug: 'essays', credit_hours: 3 }];
      }
      if (text.includes('FROM lms_assignments WHERE course_id')) {
        return [{ id: 'a1', title: 'Essay', points: 10, category_id: null, due_at: null }];
      }
      if (text.includes('FROM training_enrollments te')) {
        // As Postgres would: no more rows than the LIMIT, which is the last value bound.
        const limit = Number(r.params[r.params.length - 1]);
        return Array.from({ length: Math.min(world.enrolled, limit) }, (_, i) => ({
          user_id: 'u' + i, name: 'Learner ' + String(i).padStart(4, '0'), email: 'l' + i + '@example.org',
        }));
      }
      if (text.includes('FROM lms_section_members m')) return [{ user_id: 'u1', name: 'Asha', email: 'asha@example.org' }];
      return [];
    },
  },
}));
vi.mock('./schema', () => ({
  ensureLmsSchema: async () => {},
  rows: (r: any) => (Array.isArray(r) ? r : (r?.rows || [])),
}));

import { COURSE_ROSTER_LIMIT, gradeForLearner, gradebookMatrix, postFinalGrade, sectionInCourse } from './gradebook';
import { transcriptFor } from './transcript';

const COURSE = 'c0000000-0000-4000-8000-000000000003';
const SECTION = 'd0000000-0000-4000-8000-000000000004';
const LEARNER = 'e0000000-0000-4000-8000-000000000005';
const STAFF = 'f0000000-0000-4000-8000-000000000006';

/** The three reads a learner's grade is worked out from: their scores, the categories, the scale. */
const GRADE_READS = ['FROM lms_assignments a', 'FROM lms_grade_categories', 'FROM lms_grade_scales'];
/** Eight out of ten on the one piece of work, posted. */
const EIGHT_OF_TEN = [{ assignment_id: 'a1', title: 'Essay', total: 10, category_id: null, points: 8, pct: 80, excused: false, posted: true }];
const REFUSED = { ok: false, error: 'The grade could not be worked out in full just now, so nothing was frozen. Try again in a moment.' };

beforeEach(() => {
  world.queries = [];
  world.enrolled = 3;
  world.sectionFound = true;
  world.failOn = null;
  world.scoreRows = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('a section roster', () => {
  it('is read through the course the caller was checked on', async () => {
    const m = await gradebookMatrix(COURSE, SECTION);
    expect(m.students.map((s) => s.name)).toEqual(['Asha']);

    const q = world.queries.find((x) => x.text.includes('FROM lms_section_members m'))!;
    const join = /JOIN lms_sections s ON s\.id = m\.section_id AND s\.course_id = \$(\d+)/.exec(q.text);
    expect(join).not.toBeNull();
    expect(q.params[Number(join![1]) - 1]).toBe(COURSE);
    expect(m.truncated).toBe(false);
  });
});

describe('a whole-course roster', () => {
  it('reads one row past the limit to know whether it stopped', async () => {
    await gradebookMatrix(COURSE, null);
    const q = world.queries.find((x) => x.text.includes('FROM training_enrollments te'))!;
    expect(q.text).toMatch(/ORDER BY u\.name LIMIT \$\d+$/);
    expect(q.params[q.params.length - 1]).toBe(COURSE_ROSTER_LIMIT + 1);
  });

  it('is not cut short at exactly the limit', async () => {
    world.enrolled = COURSE_ROSTER_LIMIT;
    const m = await gradebookMatrix(COURSE, null);
    expect(m.students).toHaveLength(COURSE_ROSTER_LIMIT);
    expect(m.truncated).toBe(false);
  });

  it('says it stopped when the course has more, and hands back the limit and no more', async () => {
    world.enrolled = COURSE_ROSTER_LIMIT + 40;
    const m = await gradebookMatrix(COURSE, null);
    expect(m.students).toHaveLength(COURSE_ROSTER_LIMIT);
    expect(m.truncated).toBe(true);
  });
});

describe('a read that failed', () => {
  it('is reported, whichever read it was', async () => {
    for (const read of ['FROM lms_assignments', 'FROM training_enrollments', 'FROM lms_grades', 'FROM lms_grade_categories', 'FROM lms_grade_scales']) {
      world.failOn = read;
      const m = await gradebookMatrix(COURSE, null);
      expect([read, m.failed]).toEqual([read, true]);
    }
  });

  it('is not reported when every read answered', async () => {
    const m = await gradebookMatrix(COURSE, null);
    expect(m.failed).toBe(false);
    expect(m.students).toHaveLength(3);
  });
});

describe('sectionInCourse', () => {
  it('asks for the section and the course together', async () => {
    expect(await sectionInCourse(COURSE, SECTION)).toBe(true);
    const q = world.queries.find((x) => x.text.startsWith('SELECT 1 AS ok FROM lms_sections'))!;
    expect(q.text).toMatch(/WHERE id = \$1 AND course_id = \$2 LIMIT 1$/);
    expect(q.params).toEqual([SECTION, COURSE]);
  });

  it('is false for a section of another course', async () => {
    world.sectionFound = false;
    expect(await sectionInCourse(COURSE, SECTION)).toBe(false);
  });

  it('is false for anything that is not a UUID, without asking', async () => {
    expect(await sectionInCourse(COURSE, 'not-a-section')).toBe(false);
    expect(await sectionInCourse(COURSE, '')).toBe(false);
    expect(world.queries).toEqual([]);
  });

  it('throws when the read fails, so a failure is never a refusal', async () => {
    world.failOn = 'FROM lms_sections';
    await expect(sectionInCourse(COURSE, SECTION)).rejects.toThrow('select ...');
  });
});

describe("one learner's grade", () => {
  it('is worked out from the record when every read answered', async () => {
    world.scoreRows = EIGHT_OF_TEN;
    const g = await gradeForLearner(COURSE, LEARNER);
    expect(g.pct).toBe(80);
    expect(g.rows).toHaveLength(1);
  });

  it('is never worked out on part of the record: whichever read failed, it throws', async () => {
    world.scoreRows = EIGHT_OF_TEN;
    for (const read of GRADE_READS) {
      world.failOn = read;
      await expect(gradeForLearner(COURSE, LEARNER), read).rejects.toThrow('select ...');
    }
  });
});

describe('freezing a final grade', () => {
  it('freezes the grade when it was worked out in full', async () => {
    world.scoreRows = EIGHT_OF_TEN;
    expect(await postFinalGrade(COURSE, null, LEARNER, STAFF)).toEqual({ ok: true });
    const insert = world.queries.find((x) => x.text.startsWith('INSERT INTO lms_final_grades'));
    expect(insert).toBeDefined();
    expect(insert!.params.slice(0, 4)).toEqual([COURSE, null, LEARNER, 80]);
  });

  it('freezes nothing when a read behind the grade failed, and says so', async () => {
    world.scoreRows = EIGHT_OF_TEN;
    for (const read of GRADE_READS) {
      world.queries = [];
      world.failOn = read;
      expect([read, await postFinalGrade(COURSE, null, LEARNER, STAFF)]).toEqual([read, REFUSED]);
      expect([read, world.queries.some((x) => x.text.includes('lms_final_grades'))]).toEqual([read, false]);
    }
  });
});

describe('the transcript', () => {
  it('shows the grade so far in a course in progress', async () => {
    world.scoreRows = EIGHT_OF_TEN;
    const t = await transcriptFor(LEARNER);
    expect(t.entries).toEqual([expect.objectContaining({ courseId: COURSE, status: 'in_progress', pct: 80 })]);
    expect(t.readFailures).toEqual([]);
  });

  it('names a course whose grade so far could not be worked out, rather than showing it ungraded', async () => {
    world.scoreRows = EIGHT_OF_TEN;
    for (const read of GRADE_READS) {
      world.failOn = read;
      const t = await transcriptFor(LEARNER);
      expect([read, t.entries]).toEqual([read, [expect.objectContaining({ courseId: COURSE, status: 'in_progress', pct: null, letter: null })]]);
      expect([read, t.readFailures]).toEqual([read, ['the grade so far in Essays']]);
    }
  });
});
