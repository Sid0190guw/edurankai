// src/lib/schema-repair.ts — what the button on /admin/setup does with the modules' statements.
//
// Every module still describes its own tables, in its own setup function. This stands between those
// functions and the database during one press of the button, compares each statement with what the
// database already has, and sends only the part that is missing:
//
//   CREATE TABLE IF NOT EXISTS   sent when the table is absent. When it is there in an older shape,
//                                the columns it lacks are added instead, which plain Postgres would
//                                skip without a word.
//   ADD COLUMN IF NOT EXISTS     sent when one of the columns is absent.
//   CREATE INDEX IF NOT EXISTS   sent when no index has that name.
//   anything else                always sent.
//
// So the first press does the work and every later one is nearly free, and a table people are using
// is locked only when there is really something to add to it.
//
// ADDITIVE ONLY. Nothing this file writes drops anything, changes a type or touches a row. What a
// module itself sends besides the three kinds above (a trigger, a function, a DO block) is sent as
// the module wrote it.
//
// THE THREE KINDS ABOVE ARE HELD BACK AND SENT TOGETHER. A module sends its statements one call at a
// time, each a round trip of about 135ms from bom1, and every schema command makes Supabase's
// event trigger ask PostgREST to reload its schema cache. Sent as one message they cost one round
// trip and one reload. They are sent when anything else is about to run: any other query (it may
// read or fill what they create), any statement of another kind, and the end of each module.
//
// EVERYTHING ELSE IS SENT AT ONCE, ON ITS OWN, AFTER WHAT WAS HELD BACK. A module may decide its
// next step from whether a statement worked. src/lib/attendance-schema.ts drops a narrow unique
// index only once the wider one exists, so the table is never left without either: the DROP waits
// for the held-back CREATE, and if that fails the DROP is refused with the same reason and never
// sent. A batch a module wrote as one block is sent as one block when it holds anything beyond the
// three kinds, and is never taken apart, because its author may be relying on all or nothing.
//
// THE RESULT IS READ BACK FROM THE DATABASE. What a module "wanted" is compared with a fresh reading
// taken after it ran, so a statement that was refused, rolled back or swallowed shows as missing.

import { quoteName, readDdl, splitStatements } from '@/lib/ddl-statements';
import { sendBoundedDdl } from '@/lib/ensure-once';
import type { DdlApplier } from '@/lib/schema-bootstrap';

export interface LiveShape {
  /** Every table in the public schema with the names of its columns. */
  tables: Map<string, Set<string>>;
  /** Views and foreign tables: they answer to a name, but nothing may be added to them. */
  fixed: Set<string>;
  indexes: Set<string>;
}

/** Tables, columns and indexes of the public schema, in one read of the catalogue. */
export async function readLiveShape(): Promise<LiveShape> {
  const { db } = await import('@/lib/db');
  const { sql } = await import('drizzle-orm');
  const r: any = await db.execute(sql`
    SELECT c.relname AS name, c.relkind::text AS kind,
           CASE WHEN c.relkind IN ('i', 'I') THEN NULL ELSE (
             SELECT string_agg(a.attname::text, chr(10)) FROM pg_attribute a
              WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) END AS columns
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'i', 'I')`);
  const rows: any[] = Array.isArray(r) ? r : (r?.rows || []);
  return shapeFrom(rows);
}

export function shapeFrom(rows: { name: string; kind: string; columns: string | null }[]): LiveShape {
  const shape: LiveShape = { tables: new Map(), fixed: new Set(), indexes: new Set() };
  for (const row of rows) {
    if (row.kind === 'i' || row.kind === 'I') { shape.indexes.add(row.name); continue; }
    shape.tables.set(row.name, new Set(String(row.columns || '').split('\n').filter(Boolean)));
    if (row.kind !== 'r' && row.kind !== 'p') shape.fixed.add(row.name);
  }
  // AN EMPTY ANSWER IS A FAILED READING, NOT AN EMPTY DATABASE. Whoever is signed in was read out of
  // a table a moment ago. Treating it as empty would send every statement and call it progress.
  if (!shape.tables.size) throw new Error('The database did not list its tables.');
  return shape;
}

const copy = (s: LiveShape): LiveShape => ({
  tables: new Map(Array.from(s.tables, ([t, c]) => [t, new Set(c)] as [string, Set<string>])),
  fixed: new Set(s.fixed),
  indexes: new Set(s.indexes),
});

/** The real Postgres reason. `e.message` alone is often only the statement that failed. */
export const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || e || 'unknown error').slice(0, 400);

const LIMIT = /^SET\s+LOCAL\b/i;

export class SchemaRepair implements DdlApplier {
  /** What the database has, kept up to date as statements are planned. */
  private now: LiveShape;
  /** Tables and columns asked for since takeWanted() was last called. */
  private wanted = new Map<string, Set<string>>();
  /** Statements of the three additive kinds held back, as written, and the part of them to send. */
  private held: { statements: string[]; todo: string[] } = { statements: [], todo: [] };
  /** Reasons statements failed since takeFailures() was last called. */
  private failures: string[] = [];
  /** How many statements were sent, and how many had nothing left to do. */
  sent = 0;
  skipped = 0;
  /** Set when the database could not be read after a failure. Nothing is sent after that. */
  broken = '';

  constructor(
    live: LiveShape,
    private readonly send: (ddl: string) => Promise<void> = sendBoundedDdl,
    private readonly reread: () => Promise<LiveShape> = readLiveShape,
  ) {
    this.now = copy(live);
  }

  /** The tables and columns asked for since the last call. */
  takeWanted(): Map<string, Set<string>> {
    const w = this.wanted;
    this.wanted = new Map();
    return w;
  }

  /** Why statements failed since the last call, whatever the module did with the error. */
  takeFailures(): string[] {
    const f = this.failures;
    this.failures = [];
    return f;
  }

  private want(table: string, columns: string[]): void {
    const w = this.wanted.get(table) || new Set<string>();
    for (const c of columns) w.add(c);
    this.wanted.set(table, w);
  }

  private fail(why: string): void {
    if (!this.failures.includes(why)) this.failures.push(why);
  }

  private refuseIfBroken(): void {
    if (this.broken) throw new Error('Nothing more was sent, because the database could not be read: ' + this.broken);
  }

  /** Read the catalogue again after a failure. If even that fails, stop sending anything. */
  private async refresh(): Promise<void> {
    try {
      // A copy, because planning writes into it: a reader that hands back the same object each time
      // would otherwise be told that statements which failed had worked.
      this.now = copy(await this.reread());
    } catch (e: any) {
      this.broken = reasonOf(e);
      this.fail(this.broken);
      this.refuseIfBroken();
    }
  }

  /** The part of one statement that still has something to do. Assumes it will succeed. */
  private missing(statement: string): string[] {
    const d = readDdl(statement);
    if (d.kind === 'table') {
      this.want(d.table, d.columns.map((c) => c.name));
      const have = this.now.tables.get(d.table);
      if (!have) {
        this.now.tables.set(d.table, new Set(d.columns.map((c) => c.name)));
        return [statement];
      }
      if (this.now.fixed.has(d.table)) return [];
      // An older table. The columns that cannot be added safely stay missing and are reported.
      const add = d.columns.filter((c) => c.add && !have.has(c.name));
      if (!add.length) return [];
      for (const c of add) have.add(c.name);
      return ['ALTER TABLE public.' + quoteName(d.table) + ' '
        + add.map((c) => 'ADD COLUMN IF NOT EXISTS ' + quoteName(c.name) + ' ' + c.add).join(', ')];
    }
    if (d.kind === 'columns') {
      this.want(d.table, d.columns.map((c) => c.name));
      const have = this.now.tables.get(d.table);
      if (have && d.columns.every((c) => have.has(c.name))) return [];
      if (have) for (const c of d.columns) have.add(c.name);
      return [statement];
    }
    if (d.kind === 'index') {
      if (this.now.indexes.has(d.name)) return [];
      this.now.indexes.add(d.name);
      return [statement];
    }
    return [statement];
  }

  private plan(statements: string[]): string[] {
    return statements.flatMap((s) => {
      const m = this.missing(s);
      if (!m.length) this.skipped += 1;
      return m;
    });
  }

  /**
   * Take one statement or one batch from a module.
   *
   * Statements of the three additive kinds are held back. Anything else first sends what was held
   * back, then goes at once and rejects with its own failure, so the module sees what it would have
   * seen without this file in the way.
   */
  async apply(ddl: string): Promise<void> {
    this.refuseIfBroken();
    // The limits are set by the sender, once per message.
    const statements = splitStatements(ddl).filter((s) => !LIMIT.test(s));
    if (!statements.length) return;
    if (statements.every((s) => readDdl(s).kind !== 'other')) {
      this.held.todo.push(...this.plan(statements));
      this.held.statements.push(...statements);
      return;
    }
    await this.flush();
    const todo = this.plan(statements);
    if (!todo.length) return;
    try {
      await this.send(todo.join(';\n'));
      this.sent += todo.length;
    } catch (e: any) {
      // All or nothing, as written: a block holding a trigger, a function or a DROP is never taken
      // apart. The reading is refreshed because the plan above assumed it would work.
      this.fail(reasonOf(e));
      await this.refresh();
      throw e;
    }
  }

  /**
   * Send everything held back, as one message.
   *
   * If any statement in it fails Postgres undoes them all, so the catalogue is read again and they
   * are sent one at a time: a single bad index must not cost a module its tables. That is safe only
   * because everything held back is one of the three additive kinds, each of which stands on its
   * own. The error thrown at the end names every statement that did not work.
   */
  async flush(): Promise<void> {
    this.refuseIfBroken();
    const { statements, todo } = this.held;
    this.held = { statements: [], todo: [] };
    if (!todo.length) return;
    try {
      await this.send(todo.join(';\n'));
      this.sent += todo.length;
      return;
    } catch (e: any) {
      await this.refresh();
      if (todo.length === 1) {
        this.fail(reasonOf(e));
        throw e;
      }
    }
    const reasons: string[] = [];
    for (const s of statements) {
      for (const part of this.missing(s)) {
        try {
          await this.send(part);
          this.sent += 1;
        } catch (e: any) {
          const why = reasonOf(e);
          if (!reasons.includes(why)) reasons.push(why);
          this.fail(why);
          await this.refresh();
        }
      }
    }
    if (reasons.length) throw new Error(reasons.join('; ').slice(0, 400));
  }
}

/** What one module asked for, compared with the database before and after the run. */
export interface RepairComparison {
  /** Tables that did not exist before and do now. */
  created: string[];
  /** `table.column` that did not exist before and does now. */
  added: string[];
  /** Tables, and `table.column`, that still do not exist. */
  missing: string[];
}

/** One module's wishes compared with the database as it is after the run. */
export function compareWithLive(
  wanted: Map<string, Set<string>>, before: LiveShape, after: LiveShape,
): RepairComparison {
  const created: string[] = [];
  const added: string[] = [];
  const missing: string[] = [];
  for (const [table, columns] of wanted) {
    const had = before.tables.get(table);
    const has = after.tables.get(table);
    if (!has) { missing.push(table); continue; }
    if (!had) created.push(table);
    for (const c of columns) {
      if (!has.has(c)) missing.push(table + '.' + c);
      else if (had && !had.has(c)) added.push(table + '.' + c);
    }
  }
  return { created, added, missing };
}
