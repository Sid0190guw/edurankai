// src/lib/page-owned-tables.test.ts — db/page-owned-tables.sql still says what its pages say.
//
// That file holds copies of tables and columns that only a page or an API route creates, so the
// "Create module tables" button on /admin/setup can create them too. A copy is only useful while it
// matches the page it was taken from: a page that gains a column and a copy that does not would
// create the table without it, and the page would fail on the live site exactly as before.
//
// So every statement in the file is looked for in the files its `-- src/...` heading names:
//   CREATE TABLE   the same table. Every column it lists is defined the same way there, by the
//                  page's CREATE TABLE or by an ADD COLUMN the page runs after it, and no column of
//                  the page's CREATE TABLE is left out.
//   ADD COLUMN     the same column on the same table, defined the same way.
//   CREATE INDEX   an index of the same name.
// Nothing else may appear in the file at all.
//
// A heading that says nothing creates it any more names the file that still uses the column or
// table instead. There the test asks only that the file still uses it, so a statement nobody needs
// is noticed and removed.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDdl, splitStatements, type DdlColumn } from './ddl-statements';

const ROOT = path.resolve(__dirname, '..', '..');
const SQL_FILE = path.join(ROOT, 'db', 'page-owned-tables.sql');
const ONLY_USED = /nothing creates it any more/i;

interface Block { heading: string; files: string[]; statements: string[] }

/** `a/{b,c}.ts` as `a/b.ts` and `a/c.ts`. */
function expand(name: string): string[] {
  const m = /^(.*?)\{([^}]*)\}(.*)$/.exec(name);
  if (!m) return [name];
  return m[2].split(',').flatMap((part) => expand(m[1] + part + m[3]));
}

/** The files a heading names. A bare file name sits in the folder of the path before it. */
function namedFiles(heading: string): string[] {
  const out: string[] = [];
  let folder = '';
  for (const raw of heading.replace(/^--\s*/, '').split(/\s+/)) {
    const word = raw.replace(/[.,;:]+$/, '');
    if (word.startsWith('src/')) {
      for (const f of expand(word)) {
        out.push(f);
        folder = path.posix.dirname(f);
      }
    } else if (/^[\w.[\]{},-]+\.(ts|astro)$/.test(word) && folder) {
      for (const f of expand(word)) out.push(folder + '/' + f);
    }
  }
  return out;
}

/**
 * The file cut into its headed blocks. A heading is a comment line that starts with a path and
 * follows a blank line, so a path mentioned inside a longer comment does not start a block.
 */
function blocks(text: string): Block[] {
  const out: Block[] = [];
  let cur: { heading: string; body: string[] } | null = null;
  const close = () => {
    if (!cur) return;
    const statements = splitStatements(cur.body.join('\n'));
    if (statements.length) out.push({ heading: cur.heading, files: namedFiles(cur.heading), statements });
  };
  let previous = '';
  for (const line of text.split(/\r?\n/)) {
    if (/^--\s*src\//.test(line) && !previous.trim()) {
      close();
      cur = { heading: line, body: [] };
    } else if (cur) {
      cur.body.push(line);
    }
    previous = line;
  }
  close();
  return out;
}

/** The text from `start` to the bracket that closes the first one after it. */
function throughClosingBracket(text: string, start: number): string {
  const open = text.indexOf('(', start);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return '';
}

interface Defined {
  /** CREATE TABLE column lists, by table. A table may be defined more than once. */
  tables: Map<string, DdlColumn[][]>;
  /** Every definition of a column, from a CREATE TABLE or an ADD COLUMN, by `table.column`. */
  columns: Map<string, string[]>;
  indexes: Set<string>;
}

const same = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** What the named source files define, read straight out of their SQL text. */
function definedIn(files: string[]): Defined {
  const d: Defined = { tables: new Map(), columns: new Map(), indexes: new Set() };
  const note = (table: string, c: DdlColumn) => {
    const key = table + '.' + c.name;
    d.columns.set(key, (d.columns.get(key) || []).concat(same(c.add)));
  };
  for (const f of files) {
    const text = readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of text.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+/gi)) {
      const r = readDdl(throughClosingBracket(text, m.index!));
      if (r.kind !== 'table') continue;
      d.tables.set(r.table, (d.tables.get(r.table) || []).concat([r.columns]));
      for (const c of r.columns) note(r.table, c);
    }
    // The pages write their SQL in template strings, so an ALTER runs to the closing backtick or
    // to a semicolon. A quote is part of it: DEFAULT 'pending' is SQL, not the end of a string.
    for (const m of text.matchAll(/ALTER\s+TABLE\s+[^`;]*?ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS[^`;]*/gi)) {
      const r = readDdl(m[0]);
      if (r.kind === 'columns') for (const c of r.columns) note(r.table, c);
    }
    for (const m of text.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+"?([A-Za-z_][A-Za-z0-9_]*)"?/gi)) {
      d.indexes.add(m[1].toLowerCase());
    }
  }
  return d;
}

/** Where a copy differs from what the named files define. */
function driftFrom(statement: string, src: Defined): string[] {
  const drift: string[] = [];
  const d = readDdl(statement);
  const compare = (table: string, c: DdlColumn) => {
    const there = src.columns.get(table + '.' + c.name);
    if (!there) drift.push(table + '.' + c.name + ': not created or added in the named files');
    else if (!there.includes(same(c.add))) drift.push(table + '.' + c.name + ': "' + same(c.add) + '" here, "' + there.join('" or "') + '" there');
  };
  if (d.kind === 'table') {
    const versions = src.tables.get(d.table);
    if (!versions) return [d.table + ': no CREATE TABLE in the named files'];
    for (const c of d.columns) compare(d.table, c);
    const mine = new Set(d.columns.map((c) => c.name));
    if (!versions.some((v) => v.every((c) => mine.has(c.name)))) {
      const left = versions[0].filter((c) => !mine.has(c.name)).map((c) => c.name);
      drift.push(d.table + ': leaves out ' + left.join(', '));
    }
  } else if (d.kind === 'columns') {
    for (const c of d.columns) compare(d.table, c);
  } else if (d.kind === 'index') {
    if (!src.indexes.has(d.name.toLowerCase())) drift.push(d.name + ': no index of that name in the named files');
  }
  return drift;
}

/** For a statement nothing creates any more: the names it adds that the files no longer use. */
function unusedIn(statement: string, files: string[]): string[] {
  const text = files.map((f) => readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  const d = readDdl(statement);
  const names = d.kind === 'table' || d.kind === 'columns' ? d.columns.map((c) => d.table + '.' + c.name) : [];
  return names.filter((n) => !new RegExp('\\b' + n.split('.')[1] + '\\b').test(text));
}

const all = blocks(readFileSync(SQL_FILE, 'utf8'));

describe('db/page-owned-tables.sql', () => {
  it('is cut into headed blocks, each naming at least one file', () => {
    expect(all.length).toBeGreaterThan(20);
    expect(all.filter((b) => !b.files.length).map((b) => b.heading)).toEqual([]);
  });

  it('names only files that exist', () => {
    const gone = all.flatMap((b) => b.files.filter((f) => !existsSync(path.join(ROOT, f))).map((f) => b.heading + '  ->  ' + f));
    expect(gone).toEqual([]);
  });

  it('holds nothing but CREATE TABLE, ADD COLUMN and CREATE INDEX, all IF NOT EXISTS', () => {
    const others = all.flatMap((b) => b.statements.filter((s) => readDdl(s).kind === 'other' || !/IF\s+NOT\s+EXISTS/i.test(s)));
    expect(others).toEqual([]);
  });

  for (const b of all) {
    it('matches ' + b.heading.replace(/^--\s*/, '').slice(0, 110), () => {
      const files = b.files.filter((f) => existsSync(path.join(ROOT, f)));
      const drift = ONLY_USED.test(b.heading)
        ? b.statements.flatMap((s) => unusedIn(s, files).map((n) => n + ': no longer used by the named files'))
        : b.statements.flatMap((s) => driftFrom(s, definedIn(files)));
      // Spelled out in the message, because a failure here is read as the list of copies to update.
      expect(drift, drift.join('\n')).toEqual([]);
    });
  }
});
