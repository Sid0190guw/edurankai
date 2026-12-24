// What a task card's face says about its date. cardChips() decides it and TaskCard.astro renders what
// it returns, so these call the decision directly.
//
// The rule under test: lateness is the engine's flag and nothing else. The card's own date only picks
// the words ("2 days late" or "Overdue", "Due tomorrow" or "Due 30 Jul").
//
// employee-tasks.ts is imported for its status lists. Its database import is a fake here, and nothing
// in this file opens a connection.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ db: { execute: async () => [] } }));

import { cardChips, shortDate, shortInstant } from './task-card-chips';

const TODAY = '2026-12-24';

describe('a task the engine says is late', () => {
  it('replaces the due date with how late it is', () => {
    const c = cardChips({ status: 'in_progress', isOverdue: true, dueOn: '2026-12-22', todayIso: TODAY });
    expect(c.riskChip).toEqual({ tone: 'overdue', text: '2 days late' });
    expect(c.dueChip).toBeNull();
    expect(c.daysLeft).toBe(-2);
  });

  it('says one day in the singular', () => {
    expect(cardChips({ status: 'assigned', isOverdue: true, dueOn: '2026-12-23', todayIso: TODAY }).riskChip)
      .toEqual({ tone: 'overdue', text: '1 day late' });
  });

  it('says Overdue, not "0 days late", when the card date has not passed the due date yet', () => {
    // The engine compares against the UTC date and the card shows the India date, which can differ.
    const c = cardChips({ status: 'in_progress', isOverdue: true, dueOn: TODAY, todayIso: TODAY });
    expect(c.riskChip).toEqual({ tone: 'overdue', text: 'Overdue' });
    expect(c.dueChip).toBeNull();
  });

  it('says Overdue when there is no due date it can read', () => {
    expect(cardChips({ status: 'in_progress', isOverdue: true, dueOn: null, todayIso: TODAY }).riskChip)
      .toEqual({ tone: 'overdue', text: 'Overdue' });
  });

  it('is never drawn late once closed, whatever the flag says', () => {
    for (const status of ['completed', 'cancelled', 'archived', 'Done', ' COMPLETED ']) {
      const c = cardChips({ status, isOverdue: true, dueOn: '2026-12-01', todayIso: TODAY });
      expect([status, c.isClosed, c.riskChip]).toEqual([status, true, null]);
      expect(c.dueChip).toEqual({ tone: 'draft', text: 'Due 1 Dec', muted: true });
    }
  });
});

describe('a task the engine says is not late', () => {
  it('is never drawn late from the card own date', () => {
    for (const status of ['assigned', 'in_progress', 'accepted', 'draft']) {
      const c = cardChips({ status, isOverdue: false, dueOn: '2026-12-20', todayIso: TODAY });
      expect([status, c.riskChip]).toEqual([status, null]);
      expect(c.dueChip).toEqual({ tone: 'draft', text: 'Due 20 Dec', muted: false });
    }
  });

  it('says in the quiet tone that handed-in work past its date is with the reviewer or approved', () => {
    expect(cardChips({ status: 'under_review', isOverdue: false, dueOn: '2026-12-20', todayIso: TODAY }).dueChip)
      .toEqual({ tone: 'draft', text: 'Due 20 Dec, with the reviewer', muted: false });
    expect(cardChips({ status: ' Approved ', isOverdue: false, dueOn: '2026-12-20', todayIso: TODAY }).dueChip)
      .toEqual({ tone: 'draft', text: 'Due 20 Dec, approved', muted: false });
  });

  it('adds nothing to handed-in work that is not past its date', () => {
    expect(cardChips({ status: 'under_review', isOverdue: false, dueOn: '2026-12-30', todayIso: TODAY }).dueChip)
      .toEqual({ tone: 'draft', text: 'Due in 6 days', muted: false });
  });

  it('counts down the last week', () => {
    const due = (dueOn: string) => cardChips({ status: 'assigned', isOverdue: false, dueOn, todayIso: TODAY }).dueChip;
    expect(due(TODAY)).toEqual({ tone: 'due_soon', text: 'Due today', muted: false });
    expect(due('2026-12-25')).toEqual({ tone: 'due_soon', text: 'Due tomorrow', muted: false });
    expect(due('2026-12-26')).toEqual({ tone: 'draft', text: 'Due in 2 days', muted: false });
    expect(due('2026-12-30')).toEqual({ tone: 'draft', text: 'Due in 6 days', muted: false });
    expect(due('2026-12-31')).toEqual({ tone: 'draft', text: 'Due 31 Dec', muted: false });
    expect(due('2027-01-02')).toEqual({ tone: 'draft', text: 'Due 2 Jan 2027', muted: false });
  });

  it('keeps the due chip on blocked work, beside the blocked chip', () => {
    const c = cardChips({ status: 'Blocked', isOverdue: false, dueOn: '2026-12-25', todayIso: TODAY });
    expect(c.riskChip).toEqual({ tone: 'blocked', text: 'Blocked' });
    expect(c.dueChip).toEqual({ tone: 'due_soon', text: 'Due tomorrow', muted: false });
  });

  it('draws no due chip without a due date', () => {
    expect(cardChips({ status: 'assigned', isOverdue: false, dueOn: null, todayIso: TODAY }).dueChip).toBeNull();
    expect(cardChips({ status: 'assigned', isOverdue: false, dueOn: 'next week', todayIso: TODAY }).dueChip).toBeNull();
  });
});

describe('a risk chip the caller passes', () => {
  it('replaces the computed one, with the danger tone unless it names one', () => {
    const late = { status: 'in_progress', isOverdue: true, dueOn: '2026-12-20', todayIso: TODAY };
    expect(cardChips({ ...late, risk: { text: 'Needs a decision' } }).riskChip).toEqual({ tone: 'danger', text: 'Needs a decision' });
    expect(cardChips({ ...late, risk: { tone: 'blocked', text: 'Waiting on legal' } }).riskChip).toEqual({ tone: 'blocked', text: 'Waiting on legal' });
    // Late still replaces the due date, so the card carries one chip about the date and not two.
    expect(cardChips({ ...late, risk: { text: 'Needs a decision' } }).dueChip).toBeNull();
  });

  it('is ignored when it has no text', () => {
    const c = cardChips({ status: 'blocked', isOverdue: false, dueOn: null, todayIso: TODAY, risk: { text: '' } });
    expect(c.riskChip).toEqual({ tone: 'blocked', text: 'Blocked' });
  });
});

describe('reading the status', () => {
  it('maps the legacy names and ignores case and spaces', () => {
    expect(cardChips({ status: ' OPEN ', todayIso: TODAY }).normalisedStatus).toBe('assigned');
    expect(cardChips({ status: 'Done', todayIso: TODAY }).normalisedStatus).toBe('completed');
    expect(cardChips({ status: null, todayIso: TODAY }).normalisedStatus).toBe('');
  });
});

describe('shortDate', () => {
  it('leaves the year off in the current year and shows it otherwise', () => {
    expect(shortDate('2026-07-30', TODAY)).toBe('30 Jul');
    expect(shortDate('2027-01-02T10:00:00.000Z', TODAY)).toBe('2 Jan 2027');
    expect(shortDate('2025-12-31', TODAY)).toBe('31 Dec 2025');
  });

  it('is empty for a value that is not a date, and always shows the year when today is not one', () => {
    expect(shortDate('soon', TODAY)).toBe('');
    expect(shortDate(null, TODAY)).toBe('');
    expect(shortDate('2026-07-30', '')).toBe('30 Jul 2026');
  });
});

describe('shortInstant', () => {
  it('dates a timestamp by the day it fell on in India', () => {
    // 02:00 on 24 Dec in India is 20:30 on 23 Dec in UTC.
    expect(shortInstant('2026-12-23 20:30:00+00', TODAY)).toBe('24 Dec');
    expect(shortInstant('2026-12-23 20:30:00.123456+00', TODAY)).toBe('24 Dec');
    expect(shortInstant('2026-12-23T18:30:00.000Z', TODAY)).toBe('24 Dec');
    expect(shortInstant('2026-12-23T18:29:59.000Z', TODAY)).toBe('23 Dec');
    expect(shortInstant('2026-12-24 08:00:00+05:30', TODAY)).toBe('24 Dec');
  });

  it('reads a timestamp with no zone as UTC, whatever the server clock is set to', () => {
    expect(shortInstant('2026-12-23 20:30:00', TODAY)).toBe('24 Dec');
    expect(shortInstant('2026-12-23T10:00', TODAY)).toBe('23 Dec');
  });

  it('moves the year with the day', () => {
    expect(shortInstant('2025-12-31 19:00:00+00', TODAY)).toBe('1 Jan');
    expect(shortInstant('2026-12-31 19:00:00+00', TODAY)).toBe('1 Jan 2027');
  });

  it('keeps a bare date as that date, and gives up on anything else as shortDate does', () => {
    expect(shortInstant('2026-12-23', TODAY)).toBe('23 Dec');
    expect(shortInstant('not a time', TODAY)).toBe('');
    expect(shortInstant('', TODAY)).toBe('');
    expect(shortInstant(null, TODAY)).toBe('');
  });
});

describe('the card', () => {
  // A wiring check, not a behaviour test: the card renders cardChips() and keeps no date rule of its
  // own. The behaviour is everything above.
  const card = readFileSync('src/components/workforce/TaskCard.astro', 'utf8');
  const frontmatter = card.slice(0, card.indexOf('\n---', 4));
  const code = frontmatter.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  it('takes its chips from cardChips(), on the India date', () => {
    expect(code).toContain('const todayIso = civilToday();');
    expect(code).toContain('cardChips({ status, isOverdue, dueOn, todayIso, risk })');
    expect(code).not.toMatch(/daysLeft|getUTCDate|tone: 'overdue'/);
  });

  it('dates what happened to the task with shortInstant()', () => {
    for (const f of ['createdAt', 'statusChangedAt', 'completedAt']) {
      expect(card).toContain('shortInstant(' + f + ', todayIso)');
    }
    expect(card).not.toContain('shortDate(');
  });
});
