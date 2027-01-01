// A suggested time from finished work on the pages, read as source. The board and a project page work a suggestion
// out only when "Suggest a time" is pressed, under the scope their assignment inserts under, and write nothing
// then; the task page reads one only for the people who may set the time. All three hand the reason for leaving
// the range to the engine and render the page again, with what was typed, when it refuses. The words come from
// src/lib/task-estimate-rule.ts and the fields from TimeAllowedFields. What the engine does is tested in
// src/lib/employee-tasks-estimates.test.ts, and against a real Postgres as TEST_EVIDENCE.md records.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(resolve(root, p), 'utf8').replace(/\r\n/g, '\n');
const split = (page: string) => {
  const end = page.indexOf('\n---\n', 4);
  return { front: page.slice(0, end), markup: page.slice(end + 5) };
};

const BOARD = split(read('src/pages/portal/tasks/index.astro'));
const PROJECT = split(read('src/pages/portal/employee/projects/[id].astro'));
const TASK = split(read('src/pages/portal/tasks/[id].astro'));
const FIELDS = split(read('src/components/workforce/TimeAllowedFields.astro'));

/** Where `needle` is in `hay`, failing the test with its name when it is not there at all. */
const at = (hay: string, needle: string, from = 0): number => {
  const i = hay.indexOf(needle, from);
  expect(i, needle).toBeGreaterThanOrEqual(0);
  return i;
};
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

const NO_ARROW = /[\u2190-\u21FF\u27F0-\u27FF\u2900-\u297F]/;
const NO_EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
/** The two new fields are read only through the rule module, never by a name typed into a page. */
const LITERAL_FIELD = /['"]time_(override|suggest)['"]/;

describe('the board: Assign a task', () => {
  const f = BOARD.front;
  const m = BOARD.markup;
  const post = at(f, "if (Astro.request.method === 'POST') {");

  it('declares everything the handler sets before the handler: const is not hoisted', () => {
    for (const d of ["let assignOverride = '';", 'let assignSuggestion: TimeSuggestion | null = null;', 'let assignSuggestionDept: string | null = null;',
      "let assignSuggestionNote = '';", 'const cannotAssignWords = ', 'const timeNotSetUpWords = ']) {
      expect(at(f, d), d).toBeLessThan(post);
    }
  });

  it('works a suggestion out only on Suggest a time, under the scope createTask() inserts under, and writes nothing then', () => {
    const branch = at(f, "if (action === 'assign') {");
    const suggest = at(f, 'if (suggestOnly) {', branch);
    const title = at(f, '} else if (assignTitle.length < 3) {', suggest);
    const create = at(f, 'const res = await createTask({', title);
    const body = f.slice(suggest, title);
    at(f, 'const suggestOnly = wantsSuggestion((n) => String(fd.get(n) || \'\'));', branch);
    expect(body).toContain('renderInstead = true;');
    expect(body).toContain('const sv = await suggestTimeForAssignee({\n            employeeId: assignWho,\n            assignedByUserId: viewerUserId,\n            actor: user,\n            scopeDepartmentId,\n          });');
    expect(body).toContain('assignTime = prefillWithSuggestion(assignTime, sv.suggestion);');
    expect(body).toContain("} else if (sv.reason !== 'ok') {\n            assignSuggestionNote = noSuggestionWords(sv.reason, sv.tasks, sv.departmentName);");
    // Not set up says so, and somebody this person may not give work to is refused in the assignment's own words.
    expect(body).toContain("renderInstead = true;\n        if (timeReadiness !== 'ready') {\n          assignError = timeNotSetUpWords;\n        } else if (!assignWho) {");
    expect(body).toContain("if (sv.reason === 'not-available') {\n            assignError = cannotAssignWords;\n          } else if (sv.suggestion) {");
    expect(body).not.toMatch(/createTask|logAudit|checkAssignable/);
    expect(create).toBeGreaterThan(title);
  });

  it('hands the reason to the engine, and shows the suggestion again when the engine refuses for want of one', () => {
    const create = at(f, 'const res = await createTask({');
    at(f, 'overrideReason: assignOverride,', create);
    const refused = at(f, "assignError = res.error || 'Could not create that task.';", create);
    at(f, 'if (res.suggestion) {\n            assignSuggestion = res.suggestion;\n            assignSuggestionDept = res.departmentName || null;\n          }', refused);
  });

  it('passes the suggestion to the fields, asks for the reason only beside one, and puts Suggest after Assign', () => {
    const fields = at(m, '<TimeAllowedFields\n                idPrefix="asn-time"');
    for (const p of ['values={assignTime}', 'suggestion={assignSuggestion}', 'suggestionDepartment={assignSuggestionDept}',
      'suggestionNote={assignSuggestionNote || null}', 'askOverride={!!assignSuggestion}', 'overrideReason={assignOverride}']) {
      at(m, p, fields);
    }
    const go = at(m, '<button class="asn__go wf-focusable" type="submit">Assign it</button>');
    const button = at(m, '<button class="asn__suggest wf-focusable" type="submit" name={ESTIMATE_FIELDS.suggest} value="1" formnovalidate>', go);
    expect(m.lastIndexOf("{timeReadiness === 'ready' && (", button)).toBeGreaterThan(go);
    expect(count(m, 'name={ESTIMATE_FIELDS.suggest}')).toBe(1);
  });
});

describe('a project page: Put work on somebody\'s list', () => {
  const f = PROJECT.front;
  const m = PROJECT.markup;
  const post = at(f, "if (Astro.request.method === 'POST') {");
  const branch = at(f, "} else if (action === 'assign-task') {");
  const next = at(f, "} else if (action === 'move-task') {", branch);
  const body = f.slice(branch, next);

  it('declares the echo before the handler', () => {
    for (const d of ["const ASSIGN_ANCHOR = 'assign-work';", 'const PRIORITY_OPTIONS = [', 'let assignRender = false;', "let assignError = '';",
      "let assignTitle = '';", "let assignWho = '';", 'let assignTime: TimeFormValues = emptyTimeValues();', "let assignOverride = '';",
      'let assignSuggestion: TimeSuggestion | null = null;']) {
      expect(at(f, d), d).toBeLessThan(post);
    }
  });

  it('keeps everything typed, and works a suggestion out under the project scope with no session actor', () => {
    expect(body).toContain('assignTime = timeFormValues(get);');
    expect(body).toContain('assignOverride = readOverrideReason(get);');
    const suggest = at(body, 'if (wantsSuggestion(get)) {');
    const create = at(body, 'const r = await createProjectTask({');
    expect(suggest).toBeLessThan(create);
    const suggestBody = body.slice(suggest, create);
    // The suggest branch renders the form itself: its first statement, not the time-choice refusal after it.
    expect(suggestBody).toContain('assignRender = true;\n      if (!timeReady) {');
    expect(count(body, 'assignRender = true;')).toBe(3);
    expect(suggestBody).toContain("if (sv.reason === 'not-available') {\n          assignError = ");
    expect(suggestBody).toContain('assignSuggestion = sv.suggestion;\n          assignSuggestionDept = sv.departmentName;\n          assignTime = prefillWithSuggestion(assignTime, sv.suggestion);');
    expect(suggestBody).toContain('const sv = await suggestTimeForAssignee({\n          employeeId: assignWho,\n          assignedByUserId: String(user.id),\n          scopeDepartmentId: gate.ok ? gate.scopeDepartmentId : null,\n          projectId,\n        });');
    expect(suggestBody).not.toMatch(/actor:|await createProjectTask|logAudit/);
  });

  it('hands the reason to the engine and renders the form again on any refusal, redirecting only after a write', () => {
    const create = at(body, 'const r = await createProjectTask({');
    at(body, 'overrideReason: assignOverride,', create);
    const refused = at(body, "if (r.ok) {\n        flash = 'Task assigned.';\n      } else {\n        assignRender = true;", create);
    at(body, 'if (r.suggestion) {\n          assignSuggestion = r.suggestion;\n          assignSuggestionDept = r.departmentName || null;\n        }', refused);
    at(body, '} else if (timeChoice && !timeChoice.ok) {\n      assignRender = true;\n      assignError = timeChoice.error;');
    at(f, "if (!assignRender) {\n    return Astro.redirect(PAGE + '?' + (ok ? 'msg=' : 'err=') + encodeURIComponent(flash) + (action === 'assign-task' ? '#top' : ''));\n  }");
  });

  it('comes back at the form, open, with what was typed and the refusal in it', () => {
    const details = at(m, '<details id={ASSIGN_ANCHOR} open={assignRender}>');
    at(m, "<form method=\"POST\" action={PAGE + '#' + ASSIGN_ANCHOR}>", details);
    at(m, '{assignError && <div class="bad" role="alert">{assignError}</div>}', details);
    at(m, 'selected={m.employeeId === assignWho}', details);
    at(m, 'value={assignTitle}', details);
    at(m, 'value={assignDue}', details);
    at(m, 'selected={p.value === assignPriority}', details);
    at(m, '<textarea id="t-desc" name="description">{assignDescription}</textarea>', details);
    for (const p of ['values={assignTime}', 'suggestion={assignSuggestion}', 'askOverride={!!assignSuggestion}', 'overrideReason={assignOverride}']) {
      at(m, p, details);
    }
    const go = at(m, '<button class="btn" type="submit">Assign</button>', details);
    at(m, '<button class="btn btn-thin" type="submit" name={ESTIMATE_FIELDS.suggest} value="1" formnovalidate>Suggest a time</button>', go);
  });
});

describe('the task page: Set the time allowed', () => {
  const f = TASK.front;
  const m = TASK.markup;
  const post = at(f, "if (Astro.request.method === 'POST') {");
  const branch = at(f, "} else if (action === 'time') {");
  const next = at(f, "} else if (action === 'time_ask') {", branch);
  const body = f.slice(branch, next);

  it('declares the echo before the handler', () => {
    for (const d of ['let timeRender = false;', "let timeError = '';", 'let timeEcho: TimeFormValues | null = null;', "let timeOverrideEcho = '';",
      'let timeRefusedSuggestion: TimeSuggestion | null = null;']) {
      expect(at(f, d), d).toBeLessThan(post);
    }
  });

  it('hands the reason to the engine and renders the form again on a refusal, redirecting only after a write or a failure', () => {
    expect(body).toContain('timeOverrideEcho = readOverrideReason(get);');
    expect(body).toContain('overrideReason: timeOverrideEcho,');
    expect(body).toContain('if (res.suggestion) timeRefusedSuggestion = res.suggestion;');
    expect(count(body, 'timeRender = true;')).toBe(2);
    at(f, "msg = 'Something went wrong saving that. Nothing was changed. Try again in a moment.';\n    timeRender = false;");
    at(f, "if (!timeRender) return Astro.redirect(detailUrl({ msg, bad: bad ? 1 : 0 }) + (timeEcho ? '#top' : ''));");
  });

  it('reads a suggestion only for the people who may set the time, and starts the form with it only when nothing is set', () => {
    at(f, 'const timeSuggestionView = mayChangeTime && !timeRefusedSuggestion ? await suggestTimeForTask(taskId, viewerUserId) : null;');
    // After a refusal the form shows the suggestion the setting was judged against, not a fresh one.
    at(f, 'const timeSuggestion: TimeSuggestion | null = timeRefusedSuggestion || (timeSuggestionView ? timeSuggestionView.suggestion : null);');
    // Why there is none is said only for the four reasons a person setting the time can act on.
    at(f, "const noteReason = timeSuggestionView && !timeSuggestion ? timeSuggestionView.reason : 'ok';");
    at(f, "const timeSuggestionNote = noteReason === 'too-few' || noteReason === 'no-department' || noteReason === 'not-set-up' || noteReason === 'lookup-failed'\n  ? noSuggestionWords(noteReason, timeSuggestionView ? timeSuggestionView.tasks : null, timeSuggestionDept)\n  : '';");
    expect(at(f, 'const mayChangeTime = ')).toBeLessThan(at(f, 'const timeSuggestionView = '));
    at(f, 'const timeFormShown = !timeEcho && !timeAlreadySet ? prefillWithSuggestion(timeFormStart, timeSuggestion) : timeFormStart;');
    at(f, 'const timeAskOverride = !timeAlreadySet && !!timeSuggestion;');
    at(f, "const timeSuggestionDept = detail && detail.department ? (detail.department.name || null) : null;");
  });

  it('comes back at the block, open, with the refusal shown whatever the block can read', () => {
    const section = at(m, '<section class="block" id="time">');
    const error = at(m, '{timeError && (', section);
    expect(error).toBeLessThan(at(m, "{timeState === 'failed' && (", section));
    at(m, '<details class="time__edit" open={timeRender}>', section);
    at(m, "<form method=\"POST\" action={selfUrl + '#time'} class=\"form\">", section);
    for (const p of ['values={timeFormShown}', 'suggestion={timeSuggestion}', 'suggestionDepartment={timeSuggestionDept}',
      'suggestionNote={timeSuggestionNote || null}', 'askOverride={timeAskOverride}', 'overrideReason={timeOverrideEcho}']) {
      at(m, p, section);
    }
  });

  it('shows everybody who can see the task what the current setting was made with, and every setting in the record', () => {
    at(f, 'const timeLatest = timeState === \'ok\' && timeView && timeAlreadySet && timeView.changes.length > 0 ? timeView.changes[0] : null;');
    at(f, "const timeOverrideLine = timeLatest && timeLatest.overrideReason ? timeLatest.overrideReason : '';");
    at(m, '{timeSuggestedLine && <p class="quiet">{timeSuggestedLine}</p>}');
    at(m, '<p class="time__because"><span class="time__label">Why not the suggested time</span> {timeOverrideLine}</p>');
    at(m, '{c.suggested && <span class="time__note">{c.suggested}</span>}');
    at(m, "{c.override && <span class=\"time__note\">{'Why not the suggested time: ' + c.override}</span>}");
    // Outside the mayChangeTime gate: the person doing the work reads it too.
    expect(at(m, '{timeSuggestedLine &&')).toBeLessThan(at(m, '{mayChangeTime && ('));
  });
});

describe('the fields', () => {
  const m = FIELDS.markup;
  const f = FIELDS.front;

  it('say the suggestion only in the rule module\'s words, above the choice', () => {
    at(f, 'const suggestHead = suggestion ? suggestionHeadline(suggestion) : \'\';');
    at(f, 'const suggestWhy = suggestion ? suggestionBasis(suggestion, suggestionDepartment) : \'\';');
    at(f, "const suggestRule = suggestion ? suggestionRangeRule(suggestion) + ' The person doing the work will see it.' : '';");
    expect(at(m, '<div class="tf__suggest">')).toBeLessThan(at(m, 'name={TIME_FIELDS.mode} value="set"'));
    // The headline and where it comes from, together: a number without its basis is not shown.
    at(m, '<div class="tf__suggest">\n      <p class="tf__suggesthead">{suggestHead}</p>\n      <p class="tf__suggestwhy">{suggestWhy}</p>\n    </div>');
    at(m, '{!suggestion && suggestionNote && <p class="tf__hint">{suggestionNote}</p>}');
  });

  it('ask for the reason only with a suggestion and only when asked to, named from the rule module, capped like every reason', () => {
    at(f, 'const showOverride = askOverride && !!suggestion;');
    const box = at(m, '{showOverride && (');
    at(m, '<textarea class="tf__area" id={overrideId} name={ESTIMATE_FIELDS.override} rows="2" maxlength={TIME_REASON_MAX}', box);
    at(m, ">{overrideReason || ''}</textarea>", box);
    expect(count(m, 'name={ESTIMATE_FIELDS.override}')).toBe(1);
    // Not required: inside the range it is not needed, and the engine is what decides.
    const textarea = m.slice(at(m, 'name={ESTIMATE_FIELDS.override}'), at(m, '</textarea>', box));
    expect(textarea).not.toContain('required');
  });
});

describe('every surface', () => {
  it('reads the two new fields only through the rule module, and says nothing with an arrow or an emoji', () => {
    for (const [name, page] of [['board', BOARD], ['project', PROJECT], ['task', TASK], ['fields', FIELDS]] as const) {
      const all = page.front + page.markup;
      expect(all, name).not.toMatch(LITERAL_FIELD);
      expect(all, name).not.toMatch(NO_EMOJI);
      expect(page.markup, name).not.toMatch(NO_ARROW);
    }
  });

  it('never puts a script on the forms: the suggestion and the reason work with the bundle blocked', () => {
    expect(FIELDS.markup).not.toMatch(/<script/);
    const pm = PROJECT.markup;
    const details = pm.slice(at(pm, '<details id={ASSIGN_ANCHOR}'), at(pm, '</details>', at(pm, '<details id={ASSIGN_ANCHOR}')));
    expect(details).not.toMatch(/<script|onclick|onsubmit/);
  });
});
