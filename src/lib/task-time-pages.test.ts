// The time allowed on the three pages that hand out work or change it, on the form fields they share and on
// the task card, read as source: it is asked for whenever it can be recorded and never when it cannot, read
// by one reader, and written only by the engine. What the engine does with it is tested in
// src/lib/employee-tasks-time.test.ts, and against a real Postgres as TEST_EVIDENCE.md records.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { TIME_FIELDS, TIME_UNITS } from './task-duration-rule';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(resolve(root, p), 'utf8').replace(/\r\n/g, '\n');
const split = (page: string) => {
  const end = page.indexOf('\n---\n', 4);
  return { front: page.slice(0, end), markup: page.slice(end + 5) };
};

const BOARD = split(read('src/pages/portal/tasks/index.astro'));
const TASK = split(read('src/pages/portal/tasks/[id].astro'));
const PROJECT = split(read('src/pages/portal/employee/projects/[id].astro'));
const FIELDS = split(read('src/components/workforce/TimeAllowedFields.astro'));
const CARD = split(read('src/components/workforce/TaskCard.astro'));

/** Where `needle` is in `hay`, failing the test with its name when it is not there at all. */
const at = (hay: string, needle: string): number => {
  const i = hay.indexOf(needle);
  expect(i, needle).toBeGreaterThanOrEqual(0);
  return i;
};

describe('the board: Assign a task', () => {
  const f = BOARD.front;
  const post = at(f, "if (Astro.request.method === 'POST') {");

  it('declares what the handler sets before the handler, because a const or let is not hoisted', () => {
    expect(at(f, 'let assignTime: TimeFormValues = emptyTimeValues();')).toBeLessThan(post);
    expect(at(f, 'let timeReadiness: TaskTimeReadiness | null = null;')).toBeLessThan(post);
  });

  it('asks whether a time can be recorded at the write, and reads the time only when it can', () => {
    const ask = at(f, 'timeReadiness = await taskTimeReadiness();');
    const choose = at(f, "const timeChoice = timeReadiness === 'ready' ? readTimeChoice((n) => String(fd.get(n) || '')) : null;");
    const create = at(f, 'const res = await createTask({');
    expect(post).toBeLessThan(ask);
    expect(ask).toBeLessThan(choose);
    expect(choose).toBeLessThan(create);
  });

  it('refuses a time the reader refused, in its words, before anything is written', () => {
    const refuse = at(f, '} else if (timeChoice && !timeChoice.ok) {\n        assignError = timeChoice.error;\n        renderInstead = true;');
    expect(refuse).toBeLessThan(at(f, 'const res = await createTask({'));
  });

  it('hands the engine the time only when it was read and accepted', () => {
    const create = at(f, 'const res = await createTask({');
    const time = at(f, 'time: timeChoice && timeChoice.ok ? timeChoice.choice : null,');
    expect(time).toBeGreaterThan(create);
    expect(time).toBeLessThan(f.indexOf('});', create));
  });

  it('draws the fields only when a time can be recorded, and says why not otherwise', () => {
    const m = BOARD.markup;
    const cond = at(m, "{timeReadiness === 'ready' ? (\n              <TimeAllowedFields\n                idPrefix=\"asn-time\"\n                values={assignTime}");
    expect(at(m, '<p class="note" data-wf-tone="info">{timeNotice}</p>')).toBeGreaterThan(cond);
    expect(at(f, 'if (mayUse && timeReadiness === null) timeReadiness = await taskTimeReadiness();')).toBeGreaterThan(post);
  });

  it('reads the cards\' times only when they exist, and shows none rather than "Not set" when the read failed', () => {
    at(f, "if (mayUse && boardOk && timeReadiness === 'ready' && allTasks.length > 0) {");
    at(f, "if (timeReadiness !== 'ready' || !timesOk) return null;");
    at(BOARD.markup, 'timeAllowed={timeAllowedText(t.id)}');
  });
});

describe('the task page: Set the time allowed', () => {
  const f = TASK.front;

  it('reads the form with the one reader and lets the engine decide who may and when', () => {
    const action = at(f, "} else if (action === 'time') {");
    const reader = at(f, 'const read = readTimeChoice(get);');
    const refused = at(f, 'if (!read.ok) {\n        msg = read.error;\n        timeRender = true;\n      } else {');
    const write = at(f, 'const res = await setTaskTime(taskId, viewerUserId, read.choice, {\n          reason: get(TIME_FIELDS.reason),');
    expect(action).toBeLessThan(reader);
    expect(reader).toBeLessThan(refused);
    expect(refused).toBeLessThan(write);
  });

  it('reads the time only once the task itself resolved for this viewer', () => {
    at(f, 'if (detail) timeView = await getTaskTimeView(taskId, viewerUserId);');
    expect(at(f, 'let timeView: TaskTimeView | null = null;')).toBeLessThan(at(f, 'if (detail) timeView ='));
  });

  it('offers the form only to someone the engine says may change it, and asks why once something is set', () => {
    at(f, "const mayChangeTime = timeState === 'ok' && !!timeView && timeView.mayChange;");
    const m = TASK.markup;
    const gate = at(m, '{mayChangeTime && (\n                  <details class="time__edit" open={timeRender}>');
    const hidden = at(m, '<input type="hidden" name="action" value="time"/>');
    const fields = at(m, 'askChangeReason={timeAlreadySet}');
    expect(gate).toBeLessThan(hidden);
    expect(hidden).toBeLessThan(fields);
  });

  it('tells apart not switched on, a failed read, and nothing set yet', () => {
    const m = TASK.markup;
    at(m, "{timeState === 'off' && (\n              <p class=\"quiet\">Recording a time allowed is not switched on yet.</p>");
    at(m, "{timeState === 'failed' && (");
    at(m, 'The time allowed could not be read just now. Nothing has been lost. Try again in a moment.');
    at(m, '{!timeAlreadySet && (');
    at(f, "(timeView.ok && timeView.reason === 'ok' ? 'ok' : (timeView.reason === 'not-set-up' ? 'off' : 'failed'))");
  });
});

describe('a project page: Put work on somebody\'s list', () => {
  const f = PROJECT.front;

  it('asks at the write, refuses in the reader\'s words, and hands the engine only an accepted time', () => {
    const ask = at(f, "const timeReady = (await taskTimeReadiness()) === 'ready';");
    const choose = at(f, 'const timeChoice = timeReady ? readTimeChoice(get) : null;');
    const refuse = at(f, '} else if (timeChoice && !timeChoice.ok) {\n      assignRender = true;\n      assignError = timeChoice.error;\n    } else {');
    const create = at(f, 'const r = await createProjectTask({');
    const time = at(f, 'time: timeChoice && timeChoice.ok ? timeChoice.choice : null,');
    expect(ask).toBeLessThan(choose);
    expect(choose).toBeLessThan(refuse);
    expect(refuse).toBeLessThan(create);
    expect(create).toBeLessThan(time);
  });

  it('draws the fields only when a time can be recorded, and reads the list\'s times only then', () => {
    at(PROJECT.markup, "{timeReadiness === 'ready' ? (\n              <TimeAllowedFields\n                idPrefix=\"t-time\"");
    at(f, "const taskTimes = detail && tasks && tasks.ok && timeReadiness === 'ready' && tasks.tasks.length > 0");
    at(f, 'const timesById: any = taskTimes && taskTimes.ok ? taskTimes.byId : null;');
    at(PROJECT.markup, '{timeMeta(t.id)}');
  });
});

describe('the fields every one of those forms draws', () => {
  const m = FIELDS.markup;

  it('name their inputs only from the rule, so the reader and the form cannot drift apart', () => {
    expect(m.split('name={TIME_FIELDS.mode}').length - 1).toBe(2);
    at(m, 'name={TIME_FIELDS.exception}');
    at(m, 'name={TIME_FIELDS.reason}');
    expect(m.split('name={p.field}').length - 1).toBe(2);
    // No input names a field by hand.
    expect(m).not.toMatch(/name="time_/);
    for (const v of Object.values(TIME_FIELDS)) expect(m).not.toContain('"' + v + '"');
    for (const u of TIME_UNITS) expect(m).not.toContain('"' + u.field + '"');
  });

  it('cover every unit the reader accepts, and no other', () => {
    const f = FIELDS.front;
    at(f, "const coarse = rowsFor(['days', 'hours', 'minutes']);");
    at(f, "const fine = rowsFor(['seconds', 'milliseconds', 'microseconds']);");
    expect(TIME_UNITS.map((u) => u.key).sort()).toEqual(['days', 'hours', 'microseconds', 'milliseconds', 'minutes', 'seconds']);
    at(f, "max: u.key === 'days' ? String(MAX_ALLOWED_DAYS) : null,");
  });

  it('take whole numbers only, and ask why it is changing only where the page asks', () => {
    expect(m.split('type="number" inputmode="numeric" min="0" step="1"').length - 1).toBe(2);
    const ask = at(m, '{askChangeReason && (');
    const req = at(m, 'required placeholder="The person doing the work will see this"');
    expect(ask).toBeLessThan(req);
    // The reason for No set time is not required by the browser: it is required only when that choice is made,
    // which the server decides.
    const exc = m.slice(at(m, 'name={TIME_FIELDS.exception}'), at(m, '{askChangeReason && ('));
    expect(exc).not.toContain('required');
  });

  it('work without script, and carry no emoji and no arrow', () => {
    const whole = FIELDS.front + FIELDS.markup;
    expect(whole).not.toMatch(/<script/i);
    expect(whole).not.toMatch(/[\u2190-\u21FF\u27F0-\u27FF\u2900-\u297F]/);
    expect(whole).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});

describe('the task card', () => {
  it('keeps the time allowed in the expansion, never on the face', () => {
    const m = CARD.markup;
    const fact = at(m, '{timeAllowed && (\n            <div class="wf-card__fact"><dt>Time allowed</dt><dd>{timeAllowed}</dd></div>');
    expect(fact).toBeGreaterThan(at(m, '<details'));
    at(CARD.front, "const hasEffort = typeof estimateHours === 'number' || typeof loggedHours === 'number' || !!timeAllowed;");
  });
});
