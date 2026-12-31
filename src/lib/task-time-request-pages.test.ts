// Asking for more time on the pages, read as source: the task page asks, withdraws, approves and declines
// only through the engine, offers each only where the engine says this viewer may, and shows a request's
// reason only as the engine returned it; the board lists what waits on a decider; the form's fields are
// named only from the rules. What the engine does is tested in src/lib/employee-tasks-time-requests.test.ts,
// and against a real Postgres as TEST_EVIDENCE.md records.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { TIME_UNITS } from './task-duration-rule';
import { ASK_FIELDS } from './task-time-request-rule';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(resolve(root, p), 'utf8').replace(/\r\n/g, '\n');
const split = (page: string) => {
  const end = page.indexOf('\n---\n', 4);
  return { front: page.slice(0, end), markup: page.slice(end + 5) };
};

const BOARD = split(read('src/pages/portal/tasks/index.astro'));
const TASK = split(read('src/pages/portal/tasks/[id].astro'));
const FIELDS = split(read('src/components/workforce/MoreTimeFields.astro'));

/** Where `needle` is in `hay`, failing the test with its name when it is not there at all. */
const at = (hay: string, needle: string, from = 0): number => {
  const i = hay.indexOf(needle, from);
  expect(i, needle).toBeGreaterThanOrEqual(0);
  return i;
};
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

const NO_ARROW = /[\u2190-\u21FF\u27F0-\u27FF\u2900-\u297F]/;
const NO_EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

describe('the task page: the four actions', () => {
  const f = TASK.front;
  const post = at(f, "if (Astro.request.method === 'POST') {");
  const ask = at(f, "} else if (action === 'time_ask') {");
  const withdraw = at(f, "} else if (action === 'time_withdraw') {");
  const decide = at(f, "} else if (action === 'time_approve' || action === 'time_decline') {");
  const after = at(f, "} else if (action === 'collab_add') {");
  const handlers = f.slice(ask, after);

  it('sit inside the POST handler, one after another', () => {
    expect(post).toBeLessThan(ask);
    expect(ask).toBeLessThan(withdraw);
    expect(withdraw).toBeLessThan(decide);
    expect(decide).toBeLessThan(after);
  });

  it('read the request with the one reader, refuse in its words, and hand the engine only what it accepted', () => {
    const reader = at(f, 'const read = readTimeAskForm(get);', ask);
    const refused = at(f, 'if (!read.ok) {\n        msg = read.error;\n      } else {', ask);
    const write = at(f, 'const res = await askForMoreTime(taskId, viewerUserId, read.ask, { ipAddress: ip });', ask);
    expect(reader).toBeLessThan(refused);
    expect(refused).toBeLessThan(write);
    expect(write).toBeLessThan(withdraw);
  });

  it('name the request and the note from the rule, and let the engine decide approve or decline', () => {
    at(f, "const res = await withdrawTimeRequest(taskId, viewerUserId, String(fd.get(ASK_FIELDS.requestId) || ''), { ipAddress: ip });", withdraw);
    at(f, "String(fd.get(ASK_FIELDS.requestId) || ''),\n        action === 'time_approve' ? 'approve' : 'decline',\n        { note: String(fd.get(ASK_FIELDS.note) || ''), ipAddress: ip },", decide);
    expect(handlers).not.toMatch(/fd\.get\('(request_id|decide_note|ask_due_on|ask_reason)'\)/);
  });

  it('judge nothing themselves: no role, no date and no status is looked at in the handler', () => {
    // Today is the engine's to work out: the page's todayIso is declared after the handler.
    expect(handlers).not.toContain('todayIso');
    expect(handlers).not.toMatch(/viewerRoles|canonicalStatus|\.status\b/);
    expect(at(f, 'const todayIso = civilToday();')).toBeGreaterThan(after);
  });

  it('read the requests after the handler, once the task resolved, so the page shows what the write left', () => {
    const decl = at(f, 'let timeAsks: TaskTimeRequestsView | null = null;');
    const readIt = at(f, 'if (detail) timeAsks = await getTaskTimeRequests(taskId, viewerUserId);');
    expect(after).toBeLessThan(decl);
    expect(decl).toBeLessThan(readIt);
  });
});

describe('the task page: what it shows', () => {
  const f = TASK.front;
  const m = TASK.markup;
  const block = m.slice(at(m, '{showAsks && ('), at(m, '{pastAsks.length > 0 && ('));

  it('tells apart not switched on and a failed read, and says either only to whoever would ask or decide', () => {
    at(f, "const askState: 'ok' | 'off' | 'failed' = !timeAsks\n  ? 'failed'\n  : (timeAsks.ok && timeAsks.reason === 'ok' ? 'ok' : (timeAsks.reason === 'not-set-up' ? 'off' : 'failed'));");
    at(f, "const asksConcernViewer = viewerRoles.some((r) => r === 'assignee' || r === 'co_assignee' || r === 'assigner' || r === 'lead');");
    at(m, "{askState === 'off' && asksConcernViewer && (\n                  <p class=\"quiet\">Asking for more time is not switched on yet.</p>");
    at(m, "{askState === 'failed' && asksConcernViewer && (\n                  <p class=\"quiet\">Requests for more time could not be read just now. Nothing has been lost.</p>");
  });

  it('sits inside the time allowed block, at the anchor the board links to', () => {
    const ok = at(m, "{timeState === 'ok' && (");
    const show = at(m, '{showAsks && (\n                  <div class="ask form--sep" id="more-time">');
    expect(ok).toBeLessThan(show);
    expect(at(BOARD.front, "href: '/portal/tasks/' + encodeURIComponent(w.taskId) + '#more-time',")).toBeGreaterThan(0);
  });

  it('shows a reason only as the engine returned it, never from anywhere else', () => {
    at(f, "const openAskReason = openAsk && openAsk.reason ? openAsk.reason : '';");
    at(f, "  reason: q.reason || '',\n  outcome: askOutcome(q),\n  note: q.note || '',");
    at(block, '{openAskReason && (');
    // In the markup a reason is read only off a precomputed earlier request, never off what the engine
    // returned directly.
    const part = m.slice(at(m, "{askState === 'off' && asksConcernViewer && ("), at(m, '{pastAsks.length > 0 && (') + 1200);
    expect(part.match(/[\w.]+\.reason\b/g)).toEqual(['q.reason', 'q.reason']);
    expect(m).toContain("{q.reason && <span class=\"time__note\">{'Why: ' + q.reason}</span>}");
    expect(m).not.toMatch(/(openAsk|asks|timeAsks)\.(open|past)?\.?reason/);
  });

  it('offers each action only where the engine said this viewer may, each form carrying its own action and the request', () => {
    at(f, 'const mayAskMore = !!asks && asks.mayAsk;');
    at(f, 'const mayWithdrawAsk = !!asks && !!openAsk && asks.mayWithdraw;');
    at(f, 'const mayApproveAsk = !!asks && !!openAsk && asks.mayApprove;');
    at(f, 'const mayDeclineAsk = !!asks && !!openAsk && asks.mayDecline;');
    const gates: [string, string][] = [
      ['{mayWithdrawAsk && (', 'time_withdraw'],
      ['{mayApproveAsk && (', 'time_approve'],
      ['{mayDeclineAsk && (', 'time_decline'],
      ['{mayAskMore && (', 'time_ask'],
    ];
    for (const [gate, action] of gates) {
      const g = at(m, gate);
      const hidden = at(m, '<input type="hidden" name="action" value="' + action + '"/>');
      expect(g, action).toBeLessThan(hidden);
      // Nothing else opens between the gate and its form.
      expect(m.slice(g + gate.length, hidden), action).not.toMatch(/\{(may\w+|showAsks)\s*&&/);
      expect(count(m, 'value="' + action + '"'), action).toBe(1);
    }
    expect(count(block, '<input type="hidden" name={ASK_FIELDS.requestId} value={openAsk.id}/>')).toBe(3);
  });

  it('needs a reason to decline and none to approve, and names the note from the rule', () => {
    const approve = m.slice(at(m, '{mayApproveAsk && ('), at(m, '{mayDeclineAsk && ('));
    const decline = m.slice(at(m, '{mayDeclineAsk && ('), at(m, '{askRefusalNote && <p class="quiet">{askRefusalNote}</p>}'));
    expect(approve).toContain('name={ASK_FIELDS.note}');
    expect(approve).not.toContain('required');
    expect(decline).toContain('name={ASK_FIELDS.note}');
    expect(decline).toContain('required');
    expect(block).not.toMatch(/name="(request_id|decide_note|ask_due_on|ask_reason)"/);
  });

  it('tells the person waiting who decides, and tells a decider nothing they are about to do themselves', () => {
    at(block, '{!mayDeclineAsk && (\n                          <p class="quiet">Waiting for the person who assigned this task or the department lead to decide.</p>');
    at(block, '{approveAskNote && <p class="quiet">{approveAskNote}</p>}');
  });

  it('hands the form what the task carries and the calendar the rules\' bounds', () => {
    at(f, 'const askDayAfterDue = askNowDue ? addDays(askNowDue, 1) : null;');
    at(f, 'const askMinDue = askDayAfterDue ? (askDayAfterDue > todayIso ? askDayAfterDue : todayIso) : null;');
    at(f, 'const askMaxDue = asks ? asks.latestDueOn : null;');
    at(m, '<MoreTimeFields\n                            idPrefix="ask"\n                            nowUs={askNowUs}\n                            nowDueOn={askNowDue}\n                            minDueOn={askMinDue}\n                            maxDueOn={askMaxDue}\n                          />');
  });

  it('carries no script, no emoji and no arrow in what it added', () => {
    const added = m.slice(at(m, "{askState === 'off' && asksConcernViewer && ("), at(m, '{pastAsks.length > 0 && (') + 1200);
    expect(added).not.toMatch(/<script/i);
    expect(added).not.toMatch(NO_ARROW);
    expect(added).not.toMatch(NO_EMOJI);
  });
});

describe('the board: requests waiting on this viewer', () => {
  const f = BOARD.front;
  const m = BOARD.markup;

  it('reads them only once the time allowed is set up, after the board knows that', () => {
    const settle = at(f, 'if (mayUse && timeReadiness === null) timeReadiness = await taskTimeReadiness();');
    const gate = at(f, "if (mayUse && timeReadiness === 'ready') {\n  const waiting = await listTimeRequestsWaitingOn(viewerUserId);");
    expect(settle).toBeLessThan(gate);
  });

  it('says a failed read, and says nothing for a database that has no requests yet', () => {
    at(f, "waitingUnread = !waiting.ok && waiting.reason === 'lookup-failed';");
    at(f, 'waitingAsks = waiting.ok ? waiting.items : [];');
    at(m, '{waitingUnread && (\n    <p class="note" data-wf-tone="info">Requests for more time waiting on you could not be read just now.</p>');
  });

  it('lists them only when there are some, links each to its request, and says when the list was cut', () => {
    const panel = at(m, '{waitingRows.length > 0 && (\n    <section class="panel waiting" aria-labelledby="waiting-title">');
    const link = at(m, '<a class="link wf-focusable" href={w.href}>{w.title}</a>', panel);
    expect(link).toBeGreaterThan(panel);
    at(m, '{waitingMore && <p class="panel__body">The 50 that have waited longest are listed.</p>}');
    // The reason is never on the board: the reader does not even select it.
    expect(f.slice(at(f, 'const waitingRows = waitingAsks.map('), at(f, 'const waitingRows = waitingAsks.map(') + 400)).not.toContain('reason');
  });

  it('carries no script, no emoji and no arrow in what it added', () => {
    const added = m.slice(at(m, '{waitingRows.length > 0 && ('), at(m, '{denial && ('));
    expect(added).not.toMatch(/<script/i);
    expect(added).not.toMatch(NO_ARROW);
    expect(added).not.toMatch(NO_EMOJI);
  });
});

describe('the More time fields', () => {
  const f = FIELDS.front;
  const m = FIELDS.markup;

  it('name their inputs only from the rules, so the reader and the form cannot drift apart', () => {
    expect(count(m, 'name={p.field}')).toBe(2);
    expect(count(m, 'name={ASK_FIELDS.dueOn}')).toBe(1);
    expect(count(m, 'name={ASK_FIELDS.reason}')).toBe(1);
    expect(m).not.toMatch(/name="/);
    for (const v of Object.values(ASK_FIELDS)) expect(m).not.toContain('"' + v + '"');
    for (const u of TIME_UNITS) expect(m).not.toContain('"' + u.field + '"');
  });

  it('cover every unit the reader accepts, and no other', () => {
    at(f, "const coarse = rowsFor(['days', 'hours', 'minutes']);");
    at(f, "const fine = rowsFor(['seconds', 'milliseconds', 'microseconds']);");
    expect(TIME_UNITS.map((u) => u.key).sort()).toEqual(['days', 'hours', 'microseconds', 'milliseconds', 'minutes', 'seconds']);
    at(f, "max: u.key === 'days' ? String(MAX_ALLOWED_DAYS) : null,");
  });

  it('draw the longer time only where there is one to extend, and the date only where there is one to move', () => {
    at(f, "const nowWords = nowUs ? formatTimeAllowed(nowUs) : '';");
    at(f, "const dueWordsNow = nowDueOn ? dayWords(nowDueOn) : '';");
    const dur = at(m, '{nowWords && (');
    const due = at(m, '{dueWordsNow && (');
    expect(dur).toBeLessThan(at(m, 'name={p.field}'));
    expect(due).toBeLessThan(at(m, 'name={ASK_FIELDS.dueOn}'));
    at(m, 'type="date" id={dueId} name={ASK_FIELDS.dueOn} min={minDueOn} max={maxDueOn}');
  });

  it('require a reason from the browser, and leave which half to fill to the server', () => {
    const why = m.slice(at(m, 'name={ASK_FIELDS.reason}'));
    expect(why).toContain('required');
    const halves = m.slice(0, at(m, '<div class="mt__why">'));
    expect(halves).not.toContain('required');
    expect(m.split('type="number" inputmode="numeric" min="0" step="1"').length - 1).toBe(2);
  });

  it('work without script, and carry no emoji and no arrow', () => {
    const whole = f + m;
    expect(whole).not.toMatch(/<script/i);
    expect(whole).not.toMatch(NO_ARROW);
    expect(whole).not.toMatch(NO_EMOJI);
  });
});
