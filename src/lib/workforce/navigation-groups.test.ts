// The workspace drawer's bands. A band is a heading, not a gate: these tests pin that moving an
// entry between bands changes where it is listed and never who is offered it.
import { describe, expect, it } from 'vitest';
import { NAV_DESTINATIONS, NAV_GROUP_LABELS, buildWorkspaceNav } from './navigation';
import { MINIMAL_WIDGETS, WIDGETS } from './widgets';

const groupOf = (key: string) => NAV_DESTINATIONS.find((d) => d.key === key)?.group;

/** A person the composer admitted to everything: every widget kept, every capability held. */
function everything(): any {
  return {
    ok: true,
    degraded: false,
    reason: 'ok',
    denial: null,
    quickActions: [],
    widgets: WIDGETS.map((w) => ({ key: w.key })),
    context: { hasEmployeeRecord: true, holds: () => true, scopeDepartmentId: 'dept-1' },
  };
}

describe('the drawer bands', () => {
  it('every destination sits in a band that has a heading', () => {
    const known = new Set(NAV_GROUP_LABELS.map((g) => g.group));
    for (const d of NAV_DESTINATIONS) expect(known.has(d.group), d.key).toBe(true);
  });

  it('no band is a dumping ground: none holds more than nine destinations', () => {
    for (const g of NAV_GROUP_LABELS) {
      const n = NAV_DESTINATIONS.filter((d) => d.group === g.group).length;
      expect(n, g.label).toBeLessThanOrEqual(9);
    }
  });

  it('the HR tools have their own band, second after Workspace', () => {
    expect(NAV_GROUP_LABELS.map((g) => g.group).slice(0, 2)).toEqual(['workspace', 'hr']);
    for (const k of ['hr-desk', 'hr-workbench', 'hr', 'analytics']) expect(groupOf(k), k).toBe('hr');
  });

  it('pay, growth and people each have a band of their own', () => {
    for (const k of ['payslips', 'loans', 'wallet', 'expenses']) expect(groupOf(k), k).toBe('money');
    for (const k of ['learning', 'mylearning', 'performance', 'feedback']) expect(groupOf(k), k).toBe('growth');
    for (const k of ['team', 'organization', 'directory']) expect(groupOf(k), k).toBe('people');
    for (const k of ['documents', 'contract', 'intelligence', 'horizon', 'fusion', 'id-card', 'assets', 'library']) {
      expect(groupOf(k), k).toBe('record');
    }
  });

  it('the page where a person edits their own details opens the Your record band', () => {
    expect(groupOf('employee-profile')).toBe('record');
    const nav = buildWorkspaceNav(everything());
    const record = nav.drawer.find((g) => g.group === 'record')!;
    expect(record.entries[0].key).toBe('employee-profile');
    expect(record.entries[0].href).toBe('/portal/employee/profile');
  });

  it('the drawer lists every offered entry exactly once, under its band, in band order', () => {
    const nav = buildWorkspaceNav(everything());
    // The fixture must really admit everything, or the checks below quietly cover less.
    expect(nav.entries.length).toBe(NAV_DESTINATIONS.length);
    const listed = nav.drawer.flatMap((g) => g.entries.map((e) => e.key));
    expect(listed.slice().sort()).toEqual(nav.entries.map((e) => e.key).slice().sort());
    expect(new Set(listed).size).toBe(listed.length);
    const order = NAV_GROUP_LABELS.map((g) => g.group);
    const drawn = nav.drawer.map((g) => g.group);
    expect(drawn).toEqual(order.filter((g) => drawn.includes(g)));
    for (const g of nav.drawer) for (const e of g.entries) expect(e.group).toBe(g.group);
  });

  it('a person with no HR tools gets no HR band at all, not an empty heading', () => {
    const base = everything();
    const hrWidgets = new Set(['hr.desk', 'hr.workbench', 'headcount.summary']);
    const nav = buildWorkspaceNav({
      ...base,
      widgets: base.widgets.filter((w: any) => !hrWidgets.has(w.key)),
      context: { ...base.context, holds: (c: string) => c !== 'analytics.view' },
    });
    expect(nav.drawer.map((g) => g.group)).not.toContain('hr');
    expect(nav.drawer.find((g) => g.group === 'money')?.entries.length).toBeGreaterThan(0);
  });

  it('the bar is chosen by rank, not by band, so the regroup leaves the four tabs alone', () => {
    const nav = buildWorkspaceNav(everything());
    expect(nav.bar.map((e) => e.key)).toEqual(['home', 'tasks', 'timesheet']);
  });

  it('an entry that moved band still takes its bar slot when it ranks high enough', () => {
    // A degraded composition keeps only the minimal widgets, so Learning (moved to 'growth') and
    // Profile reach the bar. Same three tabs as before the regroup.
    const nav = buildWorkspaceNav({
      ok: false,
      degraded: true,
      reason: 'degraded',
      denial: null,
      quickActions: [],
      widgets: MINIMAL_WIDGETS.map((w) => ({ key: w.key })),
      context: { hasEmployeeRecord: false, holds: () => false, scopeDepartmentId: null },
    } as any);
    expect(nav.bar.map((e) => e.key)).toEqual(['home', 'learning', 'profile']);
    expect(nav.degraded).toBe(true);
  });
});
