// The time worked on the pages, read as source: the task page starts, stops, adds and voids only through the
// engine, offers each only where the engine says this viewer may, and words only what the engine returned; the
// board shows the viewer's running timer wherever it is and lets them stop it; the card carries the time
// recorded in its expansion; the hand-entry fields are named only from the rules. What the engine does is
// tested in src/lib/employee-tasks-work-time.test.ts, and against a real Postgres as TEST_EVIDENCE.md records.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { WORK_FIELDS } from './task-work-time-rule';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(resolve(root, p), 'utf8').replace(/\r\n/g, '\n');
const split = (page: string) => {
  const end = page.indexOf('\n---\n', 4);
  return { front: page.slice(0, end), markup: page.slice(end + 5) };
};

const BOARD = split(read('src/pages/portal/tasks/index.astro'));
const TASK = split(read('src/pages/portal/tasks/[id].astro'));
const FIELDS = split(read('src/components/workforce/WorkTimeFields.astro'));
const CARD = split(read('src/components/workforce/TaskCard.astro'));

/** Where `needle` is in `hay`, failing the test with its name when it is not there at all. */
const at = (hay: string, needle: string, from = 0): number => {
  const i = hay.indexOf(needle, from);
  expect(i, needle).toBeGreaterThanOrEqual(0);
  return i;
};
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

const NO_ARROW = /[\u2190-\u21FF\u27F0-\u27FF\u2900-\u297F]/;
const NO_EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const LITERAL_FIELD = /fd\.get\('(entry_id|void_reason|work_day|work_from|work_to|work_note)'\)/;

describe('the task page: the four actions', () => {
  const f = TASK.front;
  const post = at(f, "if (Astro.request.method === 'POST') {");
  const decide = at(f, "} else if (action === 'time_approve' || action === 'time_decline') {");
  const start = at(f, "} else if (action === 'work_start') {");
  const stop = at(f, "} else if (action === 'work_stop') {");
  const add = at(f, "} else if (action === 'work_add') {");
  const voidIt = at(f, "} else if (action === 'work_void') {");
  const after = at(f, "} else if (action === 'collab_add') {");
  const handlers = f.slice(start, after);

  it('sit inside the POST handler, after asking for more time and one after another', () => {
    expect(post).toBeLessThan(decide);
    expect(decide).toBeLessThan(start);
    expect(start).toBeLessThan(stop);
    expect(stop).toBeLessThan(add);
    expect(add).toBeLessThan(voidIt);
    expect(voidIt).toBeLessThan(after);
  });

  it('start and add on the task in the URL only, and stop only a timer on that task', () => {
    at(f, 'const res = await startTaskTimer(taskId, viewerUserId, { ipAddress: ip });', start);
    at(f, "const res = await stopTaskTimer(viewerUserId, String(fd.get(WORK_FIELDS.entryId) || ''), { taskId, ipAddress: ip });", stop);
    at(f, 'const res = await addHandTime(taskId, viewerUserId, read.entry, { ipAddress: ip });', add);
    at(f, "const res = await voidTimeEntry(\n        taskId,\n        viewerUserId,\n        String(fd.get(WORK_FIELDS.entryId) || ''),\n        String(fd.get(WORK_FIELDS.voidReason) || ''),\n        { ipAddress: ip },\n      );", voidIt);
    expect(count(handlers, 'task_id')).toBe(0);
  });

  it('read a hand entry with the one reader, refuse in its words, and hand the engine only what it accepted', () => {
    const reader = at(f, "const read = readHandEntryForm((n: string) => String(fd.get(n) || ''));", add);
    const refused = at(f, 'if (!read.ok) {\n        msg = read.error;\n      } else {', add);
    const write = at(f, 'const res = await addHandTime(', add);
    expect(reader).toBeLessThan(refused);
    expect(refused).toBeLessThan(write);
    expect(write).toBeLessThan(voidIt);
  });

  it('name every field from the rule, never as a literal', () => {
    expect(handlers).not.toMatch(LITERAL_FIELD);
    expect(count(handlers, 'WORK_FIELDS.entryId')).toBe(2);
    expect(count(handlers, 'WORK_FIELDS.voidReason')).toBe(1);
  });

  it('judge nothing themselves: no role, no status, no day and no clock is looked at in the handler', () => {
    expect(handlers).not.toMatch(/viewerRoles|canonicalStatus|\.status\b|todayIso|new Date|Date\.now|workView/);
  });

  it('read the time worked after the handler, once the task resolved, so the page shows what the write left', () => {
    const decl = at(f, 'let workView: TaskWorkTimeView | null = null;');
    const readIt = at(f, 'if (detail) workView = await getTaskWorkTime(taskId, viewerUserId);');
    expect(after).toBeLessThan(decl);
    expect(decl).toBeLessThan(readIt);
  });
});

describe('the task page: what it shows', () => {
  const f = TASK.front;
  const m = TASK.markup;
  const open = at(m, "{(workState === 'ok' || workConcernsViewer) && (");
  const close = at(m, '{/* --------------------------- collaborators -------------------------- */}');
  const block = m.slice(open, close);

  it('tells apart not switched on and a failed read, and says either only to the people it concerns', () => {
    at(f, "const workState: 'ok' | 'off' | 'failed' = !workView\n  ? 'failed'\n  : (workView.ok && workView.reason === 'ok' ? 'ok' : (workView.reason === 'not-set-up' ? 'off' : 'failed'));");
    at(f, "const work: TaskWorkTimeView | null = workState === 'ok' ? workView : null;");
    at(f, 'const workConcernsViewer = asksConcernViewer;');
    at(block, "{workState === 'failed' && (");
    at(block, "{workState === 'off' && (\n                <p class=\"quiet\">Recording time worked is not switched on yet.</p>");
  });

  it('sits after the time allowed and before the people, at the anchor the board links to', () => {
    const time = at(m, '<section class="block" id="time">');
    const worked = at(m, '<section class="block" id="worked">');
    const people = at(m, '<section class="block" id="people">');
    expect(time).toBeLessThan(open);
    expect(open).toBeLessThan(worked);
    expect(worked).toBeLessThan(people);
    expect(count(m, 'id="worked"')).toBe(1);
    at(BOARD.front, "? '/portal/tasks/' + encodeURIComponent(myTimer.taskId) + '#worked'");
    at(f, "? '/portal/tasks/' + encodeURIComponent(workElsewhere.taskId) + '#worked'");
  });

  it('offers each action only where the engine said this viewer may, each form carrying its own action', () => {
    at(f, 'const mayStartTimer = !!work && work.mayRecord && !workHere && !workElsewhere;');
    at(f, 'const mayAddByHand = !!work && work.mayRecord;');
    at(f, 'mayVoid: e.mine && !!e.endedAt && !e.voidedAt,');
    const gates: [string, string][] = [
      ['{workHere && (', 'work_stop'],
      ['{mayStartTimer && (', 'work_start'],
      ['{mayAddByHand && (', 'work_add'],
      ['{e.mayVoid && (', 'work_void'],
    ];
    for (const [gate, action] of gates) {
      const g = at(block, gate);
      const hidden = at(block, '<input type="hidden" name="action" value="' + action + '"/>');
      expect(g, action).toBeLessThan(hidden);
      // Nothing else opens between the gate and its form.
      expect(block.slice(g + gate.length, hidden), action).not.toMatch(/\{(may\w+|work\w+|e\.\w+)\s*&&/);
      expect(count(m, 'value="' + action + '"'), action).toBe(1);
    }
  });

  it('stops the timer the engine said is running here, and voids the entry it listed, by their ids from the rule', () => {
    at(block, '<input type="hidden" name={WORK_FIELDS.entryId} value={workHere.entryId}/>');
    at(block, '<input type="hidden" name={WORK_FIELDS.entryId} value={e.id}/>');
    expect(count(block, 'name={WORK_FIELDS.entryId}')).toBe(2);
    expect(block).not.toMatch(/name="(entry_id|void_reason|work_day|work_from|work_to|work_note)"/);
  });

  it('needs a reason to void, and says the entry stays in the record', () => {
    const v = block.slice(at(block, '{e.mayVoid && ('), at(block, '{work.entriesMore && ('));
    at(v, 'name={WORK_FIELDS.voidReason}');
    at(v, 'required');
    at(v, 'It stays in the record, struck through, with your reason, and no longer counts.');
  });

  it('strikes a voided entry through and keeps it, with who voided it and why', () => {
    at(block, '{e.voided\n                              ? <s class="work__main">');
    at(block, '{e.voided && <span class="time__note">{e.voidLine}</span>}');
    at(f, "+ ' at ' + atWords(e.voidedAt, workToday) + '.' + (e.voidReason ? ' Why: ' + e.voidReason : '')");
  });

  it('says where a timer running elsewhere is on one line, so no space falls before the full stop', () => {
    // A line break between the link and the words after it renders as a space: "Two hours allowed . Only".
    at(block, '<p class="quiet">{workElsewhereLead}<a class="link wf-focusable" href={workElsewhereHref}>{workElsewhereLink}</a>{workElsewhereTail}</p>');
    at(f, "    : 'Your timer is running on another task, since ' + workElsewhereSince + ': ');");
    at(f, "    : '. Only one timer runs at a time, so stop that one before you start one here.');");
  });

  it('hands the fields the days the engine judged by', () => {
    at(block, '<WorkTimeFields idPrefix="work" today={work.today} firstDay={work.firstDay} />');
  });

  it('shows the time per person only from what the engine returned to the people who govern the task', () => {
    at(f, 'const workPeople = (work && work.seesEveryone ? work.byPerson : []).map((p: WorkPerson) => (');
    at(f, "const workEntriesTitle = (work && work.seesEveryone ? 'All entries' : 'Your entries')");
    at(f, "const who = work && work.seesEveryone ? workWho(e.whoName, e.mine) : '';");
  });

  it('says what the time left is only from the time allowed and the total the engine read', () => {
    at(f, 'const workLeft = work ? timeLeft(work.allocatedUs, work.totalUs) : null;');
    at(f, "const workLeftLine = workLeft ? leftWords(workLeft) : '';");
    // More than allowed is a fact with a way forward, never a warning: the link is to asking for more time.
    at(block, '{workOver && mayAskMore && (');
    at(block, 'href="#more-time">Ask for more time</a>');
  });

  it('says that being signed in or having the page open records nothing, and that nothing follows on its own', () => {
    at(block, 'Being signed in or having this page open records nothing. Nothing happens automatically');
    at(block, 'Closing this page\n                        does not stop it.');
  });

  it('carries no script, no emoji and no arrow in what it added', () => {
    expect(block).not.toMatch(/<script/i);
    expect(block).not.toMatch(NO_ARROW);
    expect(block).not.toMatch(NO_EMOJI);
    const words = f.slice(at(f, "const workState: 'ok' | 'off' | 'failed' = !workView"), at(f, 'const pageTitle = task'));
    expect(words).not.toMatch(NO_ARROW);
    expect(words).not.toMatch(NO_EMOJI);
  });
});

describe('the board: your running timer, and the time recorded on each card', () => {
  const f = BOARD.front;
  const m = BOARD.markup;
  const post = at(f, "if (Astro.request.method === 'POST') {");
  const move = at(f, "if (action === 'move') {");
  const stop = at(f, "} else if (action === 'timer_stop') {");
  const rest = at(f, '} else if (!renderInstead) {');

  it('stops a timer inside the POST handler, after a move and before anything else is turned away', () => {
    expect(post).toBeLessThan(move);
    expect(move).toBeLessThan(stop);
    expect(stop).toBeLessThan(rest);
  });

  it('stops the viewer\'s own timer by its id alone, wherever it runs, through the engine', () => {
    const h = f.slice(stop, rest);
    at(h, "const res = await stopTaskTimer(viewerUserId, String(fd.get(WORK_FIELDS.entryId) || ''), {\n        ipAddress: Astro.clientAddress,\n      });");
    expect(h).not.toContain('taskId');
    expect(h).not.toMatch(LITERAL_FIELD);
    expect(h).not.toMatch(/viewerRoles|canonicalStatus|\.status\b|new Date|Date\.now/);
  });

  it('reads the running timer and the totals only once the time allowed is set up, after the board knows that', () => {
    const settle = at(f, 'if (mayUse && timeReadiness === null) timeReadiness = await taskTimeReadiness();');
    const timer = at(f, "if (mayUse && timeReadiness === 'ready') {\n  const mine = await getMyRunningTimer(viewerUserId);");
    const totals = at(f, "if (mayUse && boardOk && timeReadiness === 'ready' && allTasks.length > 0) {\n  const wv = await readTaskWorkTotals(viewerUserId, allTasks.map((t) => t.id));");
    expect(settle).toBeLessThan(timer);
    expect(settle).toBeLessThan(totals);
    expect(rest).toBeLessThan(settle);
  });

  it('says a failed read of the timer, and says nothing for a database that has no time worked yet', () => {
    at(f, 'myTimer = mine.ok ? mine.running : null;');
    at(f, "myTimerUnread = !mine.ok && mine.reason === 'lookup-failed';");
    at(m, '{myTimerUnread && (\n    <p class="note" data-wf-tone="info">Whether a timer of yours is running could not be read just now.</p>');
  });

  it('draws the panel only for a running timer, with its own Stop, and links to the task only where it is visible', () => {
    const panel = at(m, '{myTimer && (\n    <section class="panel running" aria-labelledby="running-title">');
    const hidden = at(m, '<input type="hidden" name="action" value="timer_stop"/>', panel);
    at(m, '<input type="hidden" name={WORK_FIELDS.entryId} value={myTimer.entryId}/>', panel);
    expect(count(m, 'value="timer_stop"')).toBe(1);
    expect(hidden).toBeGreaterThan(panel);
    at(f, 'const myTimerHref = myTimer && myTimer.title !== null');
    at(m, '<a class="link wf-focusable" href={myTimerHref}>{myTimer.title}</a>');
  });

  it('shows no time recorded on any card when the read failed, and None only when it worked', () => {
    at(f, 'if (!workedOk) return null;');
    at(f, "return us ? workedWords(us) : 'None';");
    at(m, 'timeRecorded={timeRecordedText(t.id)}');
  });

  it('carries no script, no emoji and no arrow in what it added', () => {
    const added = m.slice(at(m, '{myTimer && ('), at(m, '{waitingRows.length > 0 && ('));
    expect(added).not.toMatch(/<script/i);
    expect(added).not.toMatch(NO_ARROW);
    expect(added).not.toMatch(NO_EMOJI);
  });
});

describe('the task card', () => {
  it('keeps the time recorded in the expansion beside the time allowed, never on the face', () => {
    const m = CARD.markup;
    const allowed = at(m, '{timeAllowed && (\n            <div class="wf-card__fact"><dt>Time allowed</dt><dd>{timeAllowed}</dd></div>');
    const recorded = at(m, '{timeRecorded && (\n            <div class="wf-card__fact"><dt>Time recorded</dt><dd>{timeRecorded}</dd></div>');
    expect(recorded).toBeGreaterThan(at(m, '<details'));
    expect(recorded).toBeGreaterThan(allowed);
    at(CARD.front, 'const hasRecorded = !!timeRecorded;');
    at(CARD.front, 'hasLabels || hasEffort || hasRecorded || hasCounts');
    at(CARD.front, '  timeRecorded = null,');
  });
});

describe('the hand-entry fields', () => {
  const f = FIELDS.front;
  const m = FIELDS.markup;

  it('name every field from the rule, and only the four a hand entry has', () => {
    for (const k of ['day', 'from', 'to', 'note'] as const) {
      expect(count(m, 'name={WORK_FIELDS.' + k + '}'), k).toBe(1);
    }
    expect(m).not.toMatch(/name="/);
    expect(Object.keys(WORK_FIELDS).sort()).toEqual(['day', 'entryId', 'from', 'note', 'to', 'voidReason']);
    at(f, "import { WORK_FIELDS } from '@/lib/task-work-time-rule';");
  });

  it('bounds the calendar by the first day the rules accept and today, and starts on today', () => {
    at(m, '<input class="wt__field" type="date" id={dayId} name={WORK_FIELDS.day} min={firstDay} max={today} value={today}\n      required />');
  });

  it('asks for both times as times of day, and keeps the note optional and as long as any note about time', () => {
    at(m, '<input class="wt__field" type="time" id={fromId} name={WORK_FIELDS.from} step="60" required />');
    at(m, '<input class="wt__field" type="time" id={toId} name={WORK_FIELDS.to} step="60" required />');
    const note = m.slice(at(m, '<textarea'), at(m, '</textarea>'));
    expect(note).toContain('maxlength={TIME_REASON_MAX}');
    expect(note).not.toContain('required');
  });

  it('says the times are India time, and how to enter work that ran past midnight', () => {
    at(m, 'In India time. Work that ran past midnight is two entries, one for each day.');
  });

  it('work without script, and carry no emoji and no arrow', () => {
    const whole = f + m;
    expect(whole).not.toMatch(/<script/i);
    expect(whole).not.toMatch(NO_ARROW);
    expect(whole).not.toMatch(NO_EMOJI);
  });
});
