// What counts as the assignee's lateness, in code and in SQL, and a reader that used to keep a rule of
// its own.
//
// IS_OVERDUE in employee-tasks.ts is the one definition: a due date earlier than today, on a status
// that is not in NEVER_LATE_STATUSES (closed, handed in, or a draft nobody has been given yet).
// isOverdueForAssignee() is the same rule for a row already in hand. These tests call the function,
// render the SQL the board sends and read it back, and drive the mentor dashboard over a fake
// database. The task card's half of this is in src/lib/workforce/task-card-chips.test.ts.
//
// The database is a fake that answers by statement. Nothing here opens a connection.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

const ids = vi.hoisted(() => ({
  MENTOR_USER: 'a0000000-0000-4000-8000-000000000001',
  MENTOR_EMP: 'e0000000-0000-4000-8000-000000000000',
  ADITI: 'e0000000-0000-4000-8000-00000000000a',
  ZARA: 'e0000000-0000-4000-8000-00000000000b',
}));

const world = vi.hoisted(() => ({
  tasks: [] as { employee_id: string; status: string; due_on: string | Date }[],
  queries: [] as { text: string; params: unknown[] }[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const rendered = new PgDialect().sqlToQuery(q);
      const text = rendered.sql.replace(/\s+/g, ' ').trim();
      world.queries.push({ text, params: rendered.params });
      if (text.startsWith('SELECT employee_id::text AS employee_id, status, due_on FROM employee_tasks')) {
        return world.tasks;
      }
      // One accepted piece of evidence each, so "no evidence filed" is not what orders the cards.
      if (text.includes('FROM eims_evidence WHERE week_start')) {
        return [ids.ADITI, ids.ZARA].map((id) => ({ employee_id: id, status: 'accepted', n: 1, days: 1 }));
      }
      return [];
    },
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {} }));
vi.mock('@/lib/audit', () => ({ logAudit: async () => ({ ok: true }) }));
vi.mock('@/lib/notify', () => ({ notifyUser: async () => {} }));
vi.mock('@/lib/daily-report', () => ({ checkDriveLink: () => ({ ok: true }), SHARING_WARNING: '' }));
vi.mock('@/lib/eims-activity', () => ({ verifyActivity: async () => ({ ok: false }), getActivity: async () => null }));
vi.mock('@/lib/org-graph', () => ({
  isInitialized: async () => true,
  employeeIdForUser: async () => ids.MENTOR_EMP,
  // Zara is listed first, so a card order of Aditi then Zara can only come from the sort.
  getMentees: async () => [
    { employeeId: ids.ZARA, userId: null, fullName: 'Zara Iyer', designation: 'Intern', departmentId: null },
    { employeeId: ids.ADITI, userId: null, fullName: 'Aditi Rao', designation: 'Intern', departmentId: null },
  ],
  getDirectReports: async () => [],
  getReviewSubjects: async () => [],
  getManager: async () => null,
  getMentor: async () => null,
}));

import {
  CLOSED_STATUSES,
  HANDED_IN_STATUSES,
  NEVER_LATE_STATUSES,
  NOT_YET_GIVEN_STATUSES,
  TASK_STATUSES,
  canonicalStatus,
  canonicalStatusSql,
  isClosedSql,
  isOverdueForAssignee,
  listBoard,
  neverLateStatusSql,
  taskLoadFor,
} from './employee-tasks';
import { mentorDashboard } from './eims-evidence';

const TODAY = '2026-12-24';
const YESTERDAY = '2026-12-23';
const task = (employee_id: string, status: string, due_on: string | Date) => ({ employee_id, status, due_on });

const render = (q: SQL) => {
  const r = new PgDialect().sqlToQuery(q);
  return { text: r.sql.replace(/\s+/g, ' ').trim(), params: r.params };
};

/**
 * A rendered statement with every placeholder replaced by the value bound to it, so a fragment can be
 * looked for inside a larger statement whatever numbers its placeholders were given there.
 */
const inline = (q: { text: string; params: unknown[] }) =>
  q.text.replace(/\$(\d+)/g, (_, n) => {
    const v = q.params[Number(n) - 1];
    return typeof v === 'string' ? "'" + v + "'" : String(v);
  });

/** The values bound to a comma-separated list of placeholders, in order. */
const boundList = (list: string, params: unknown[]) =>
  list.split(',').map((p) => {
    const m = /^\s*\$(\d+)\s*$/.exec(p);
    if (!m) throw new Error('not a placeholder list: ' + list);
    return params[Number(m[1]) - 1];
  });

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The CASE canonicalStatusSql() renders, read back into a function, so the SQL can be run on a value.
 * The rendered text has to be EXACTLY the shape rebuilt here from its parts, so a branch added to the
 * SQL that this reader does not know about fails the test instead of being skipped by it.
 */
function sqlStatusReader(column: string): (stored: string | null) => string {
  const q = render(canonicalStatusSql(sql.raw(column)));
  const v = 'lower(btrim(' + column + '))';
  const known = new RegExp('^\\(CASE WHEN ' + esc(v) + ' IN \\(([^)]*)\\) THEN ' + esc(v) + ' ').exec(q.text);
  if (!known) throw new Error('unexpected shape: ' + q.text);
  const knownValues = boundList(known[1], q.params) as string[];
  const aliasRe = new RegExp('WHEN ' + esc(v) + ' = \\$(\\d+) THEN \\$(\\d+)', 'g');
  const aliases = new Map<string, string>();
  for (const m of q.text.matchAll(aliasRe)) {
    aliases.set(q.params[Number(m[1]) - 1] as string, q.params[Number(m[2]) - 1] as string);
  }
  const otherwise = /ELSE '([a-z_]+)' END\)$/.exec(q.text);
  if (!otherwise) throw new Error('no ELSE: ' + q.text);

  const rebuilt = '(CASE WHEN ' + v + ' IN (' + known[1] + ') THEN ' + v + ' '
    + Array.from(q.text.matchAll(aliasRe), (m) => m[0] + ' ').join('')
    + "ELSE '" + otherwise[1] + "' END)";
  expect(q.text).toBe(rebuilt);

  return (stored) => {
    // lower(btrim(NULL)) is NULL, and NULL is neither IN a list nor = anything, so it reaches ELSE.
    if (stored === null) return otherwise[1];
    // btrim() with no second argument strips spaces and nothing else.
    const s = stored.replace(/^ +| +$/g, '').toLowerCase();
    if (knownValues.indexOf(s) >= 0) return s;
    if (aliases.has(s)) return aliases.get(s)!;
    return otherwise[1];
  };
}

beforeEach(() => {
  world.tasks = [];
  world.queries = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(TODAY + 'T06:00:00.000Z'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the lists', () => {
  it('never late is closed, handed in and not yet given, and nothing else', () => {
    expect(HANDED_IN_STATUSES).toEqual(['under_review', 'approved']);
    expect(NOT_YET_GIVEN_STATUSES).toEqual(['draft']);
    expect([...NEVER_LATE_STATUSES].sort()).toEqual([...CLOSED_STATUSES, ...HANDED_IN_STATUSES, ...NOT_YET_GIVEN_STATUSES].sort());
    expect(TASK_STATUSES.filter((s) => NEVER_LATE_STATUSES.indexOf(s) < 0)).toEqual(['assigned', 'accepted', 'in_progress', 'blocked']);
  });

  it('binds the never-late list as values, in order', () => {
    expect(render(neverLateStatusSql()).params).toEqual(NEVER_LATE_STATUSES);
  });
});

describe('isOverdueForAssignee', () => {
  const past = '2026-12-20';

  it('is late only when past due and still owed by the assignee', () => {
    const late = TASK_STATUSES.filter((s) => isOverdueForAssignee(s, past, TODAY));
    expect(late).toEqual(['assigned', 'accepted', 'in_progress', 'blocked']);
  });

  it('reads a stored status the way the board reads it', () => {
    const cases: Array<[unknown, boolean]> = [
      ['Done', false],           // legacy name for completed, in any case
      [' under_review', false],  // surrounding space
      ['APPROVED', false],
      ['draft', false],          // not given to anyone yet
      ['Draft ', false],
      ['open', true],            // legacy name for assigned
      ['OPEN', true],
      [null, true],              // an unknown or missing status is read as assigned
      [undefined, true],
      ['', true],
      ['something else', true],
      ['constructor', true],     // an Object.prototype name is not an alias
      ['__proto__', true],
    ];
    for (const [status, expected] of cases) {
      expect([status, isOverdueForAssignee(status, past, TODAY)]).toEqual([status, expected]);
    }
  });

  it('is late from the day after the due date, never on it', () => {
    expect(isOverdueForAssignee('in_progress', YESTERDAY, TODAY)).toBe(true);
    expect(isOverdueForAssignee('in_progress', TODAY, TODAY)).toBe(false);
    expect(isOverdueForAssignee('in_progress', '2026-12-25', TODAY)).toBe(false);
    // A timestamp is read by its date.
    expect(isOverdueForAssignee('in_progress', YESTERDAY + 'T23:59:59.000Z', TODAY)).toBe(true);
    expect(isOverdueForAssignee('in_progress', TODAY, TODAY + 'T05:00:00.000Z')).toBe(false);
  });

  it('is never late without two dates it can read', () => {
    expect(isOverdueForAssignee('in_progress', null, TODAY)).toBe(false);
    expect(isOverdueForAssignee('in_progress', undefined, TODAY)).toBe(false);
    expect(isOverdueForAssignee('in_progress', 'soon', TODAY)).toBe(false);
    expect(isOverdueForAssignee('in_progress', '2026-1-2', TODAY)).toBe(false);
    expect(isOverdueForAssignee('in_progress', '20/12/2026', TODAY)).toBe(false);
    expect(isOverdueForAssignee('in_progress', YESTERDAY, '')).toBe(false);
    // A today that is not a date used to compare as text, and '2026-12-23' < 'tomorrow' is true.
    expect(isOverdueForAssignee('in_progress', YESTERDAY, 'tomorrow')).toBe(false);
  });
});

describe('canonicalStatus', () => {
  it('maps own aliases only', () => {
    expect(canonicalStatus('open')).toBe('assigned');
    expect(canonicalStatus(' Done ')).toBe('completed');
    expect(canonicalStatus('constructor')).toBeNull();
    expect(canonicalStatus('__proto__')).toBeNull();
    expect(canonicalStatus('toString')).toBeNull();
  });
});

describe('the SQL reads a status the way code does', () => {
  // Every status, the legacy names, case and spaces, and values nobody knows. Not tabs or line breaks:
  // btrim() strips spaces only, and canonicalStatusSql() says so in its own comment.
  const stored: Array<string | null> = [
    ...TASK_STATUSES,
    ...TASK_STATUSES.map((s) => s.toUpperCase()),
    ...TASK_STATUSES.map((s) => '  ' + s + ' '),
    'open', 'Open', ' OPEN ', 'done', 'Done', ' DONE ',
    'Under_Review', 'In_Progress ',
    '', ' ', 'something else', 'constructor', '__proto__', 'opened', 'undone',
    null,
  ];

  it('files every stored value under the status canonicalStatus() gives it', () => {
    const read = sqlStatusReader('t.status');
    for (const s of stored) {
      expect([s, read(s)]).toEqual([s, canonicalStatus(s) || 'assigned']);
    }
  });

  it('reads whichever column it is given', () => {
    // sqlStatusReader() checks the whole rendered text, so every branch here names et.status.
    const read = sqlStatusReader('et.status');
    expect(read(' Done ')).toBe('completed');
    expect(read('Blocked')).toBe('blocked');
  });

  it('tests closed status through the same reader', () => {
    const q = render(isClosedSql(sql.raw('status')));
    const inner = inline(render(canonicalStatusSql(sql.raw('status'))));
    expect(inline(q)).toBe('(' + inner + ' IN (' + CLOSED_STATUSES.map((s) => "'" + s + "'").join(', ') + '))');
  });
});

describe('the board counts late work by the same rule', () => {
  it('sends IS_OVERDUE as past due, read canonically, outside the never-late list', async () => {
    const view = await taskLoadFor([ids.ADITI]);
    expect(view.ok).toBe(true);

    const q = world.queries.find((x) => x.text.includes('AS overdue_count'))!;
    expect(q).toBeDefined();
    const clause = /COUNT\(\*\) FILTER \(WHERE \(t\.due_on IS NOT NULL AND t\.due_on < CURRENT_DATE AND (\(CASE .*? END\)) NOT IN \(([^)]*)\)\)\)::int AS overdue_count/
      .exec(q.text);
    expect(clause).not.toBeNull();

    // The status in the clause is the canonical reader, applied to t.status, and to nothing else.
    const reader = inline({ text: clause![1], params: q.params });
    expect(reader).toBe(inline(render(canonicalStatusSql(sql.raw('t.status')))));
    // And it is compared against exactly the never-late list.
    expect(boundList(clause![2], q.params)).toEqual(NEVER_LATE_STATUSES);
  });
});

describe('the board reads open work first', () => {
  it('so its row limit drops finished work before open or late work', async () => {
    const board = await listBoard(ids.MENTOR_USER, { limit: 600 });
    expect(board.ok).toBe(true);
    const q = world.queries.find((x) => x.text.includes('FROM employee_tasks t') && x.text.includes(' ORDER BY '))!;
    expect(q).toBeDefined();
    const closedKey = inline(render(isClosedSql(sql.raw('t.status'))));
    expect(inline(q)).toContain(' ORDER BY ' + closedKey + ', (t.due_on IS NULL), t.due_on ASC,');
    expect(inline(q)).toMatch(/ LIMIT 600$/);
  });
});

describe("a mentor's view of an intern's work", () => {
  const cardOf = async (employeeId: string) => {
    const dash = await mentorDashboard(ids.MENTOR_USER);
    expect(dash.ok).toBe(true);
    return { dash, card: dash.interns.find((c) => c.person.employeeId === employeeId)! };
  };

  it('does not rank an intern as at risk for the mentor own unreviewed queue', async () => {
    world.tasks = [
      task(ids.ZARA, 'under_review', '2026-12-20'),
      // A Date, as postgres-js hands back a date column.
      task(ids.ZARA, 'approved', new Date('2026-12-19T00:00:00.000Z')),
      task(ids.ZARA, ' Under_Review ', '2026-12-01'),
    ];
    const { dash, card: zara } = await cardOf(ids.ZARA);
    const aditi = dash.interns.find((c) => c.person.employeeId === ids.ADITI)!;

    expect(zara.work.assigned).toBe(3);
    expect(zara.work.overdue).toBe(0);
    expect(zara.risks.join(' ')).not.toContain('past the due date');
    expect(zara.riskScore).toBe(aditi.riskScore);
    // Equal risk falls back to the name, so Aditi comes first even though Zara was listed first.
    expect(dash.interns.map((c) => c.person.fullName)).toEqual(['Aditi Rao', 'Zara Iyer']);
  });

  it('does not count a draft, or finished work under its old name, as late', async () => {
    world.tasks = [
      task(ids.ZARA, 'draft', '2026-12-01'),
      task(ids.ZARA, 'Done', '2026-12-01'),
      task(ids.ZARA, ' DONE', '2026-12-02'),
    ];
    const { card: zara } = await cardOf(ids.ZARA);
    expect(zara.work.overdue).toBe(0);
    expect(zara.work.completed).toBe(2);
    expect(zara.risks.join(' ')).not.toContain('past the due date');
  });

  it('still counts work that is late and still with the intern', async () => {
    world.tasks = [
      task(ids.ZARA, 'in_progress', '2026-12-20'),
      task(ids.ZARA, 'open', '2026-12-21'),          // legacy name for assigned
      task(ids.ZARA, 'Blocked', YESTERDAY),
      task(ids.ZARA, 'under_review', '2026-12-20'),  // handed in: not counted
      task(ids.ZARA, 'assigned', TODAY),             // due today: not late yet
      task(ids.ZARA, 'done', '2026-12-01'),          // legacy name for completed
      task(ids.ZARA, 'cancelled', '2026-12-01'),
    ];
    const { dash, card: zara } = await cardOf(ids.ZARA);
    const aditi = dash.interns.find((c) => c.person.employeeId === ids.ADITI)!;

    expect(zara.work.overdue).toBe(3);
    expect(zara.risks).toContain('3 pieces of work past the due date and still with the intern.');
    expect(zara.riskScore - aditi.riskScore).toBe(12);
    expect(dash.interns[0].person.employeeId).toBe(ids.ZARA);
  });

  it('leaves cancelled and archived work out of the hours allocated this week', async () => {
    await mentorDashboard(ids.MENTOR_USER);
    const q = world.queries.find((x) => x.text.includes('SUM(allocated_hours)'))!;
    expect(q).toBeDefined();
    const status = inline(render(canonicalStatusSql(sql.raw('status'))));
    expect(inline(q)).toContain('AND ' + status + " NOT IN ('cancelled', 'archived') GROUP BY employee_id");
  });

  it('reads open work first, so the row limit drops finished work before open work', async () => {
    await mentorDashboard(ids.MENTOR_USER);
    const q = world.queries.find((x) => x.text.startsWith('SELECT employee_id::text AS employee_id, status, due_on FROM employee_tasks'))!;
    expect(q).toBeDefined();
    const closedFirstKey = inline(render(isClosedSql(sql.raw('status'))));
    expect(inline(q)).toMatch(new RegExp(' ORDER BY ' + esc(closedFirstKey) + ', due_on ASC NULLS LAST LIMIT \\d+$'));
  });
});
