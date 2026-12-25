// src/lib/ddl-statements.ts — read a module's own CREATE TABLE and ADD COLUMN text well enough to
// tell whether the database already has what it asks for.
//
// WHY. The button on /admin/setup runs every module's own setup, and between them they send about
// three thousand statements. On a database that is nearly complete almost all of those are no-ops,
// but a no-op is not free: ALTER TABLE takes an exclusive lock before it looks at IF NOT EXISTS, and
// every schema command makes Supabase reload its schema cache. So the statements are read first and
// only the ones with something left to do are sent (src/lib/schema-repair.ts).
//
// THE OTHER THING IT IS FOR. `CREATE TABLE IF NOT EXISTS` does nothing at all when the table is
// already there in an older shape, and says so nowhere. The missing column surfaces later as a
// failed page. Reading the column list out of the statement is what lets the button add the columns
// an older table lacks.
//
// CONSERVATIVE IN ONE DIRECTION. A statement this does not recognise is reported as 'other', and
// 'other' is always sent. It can never decide that something it did not understand is unnecessary.
//
// Pure: no database, no imports. Tested against every statement the modules send.

export interface DdlColumn {
  name: string;
  /**
   * The definition that is safe to add to a table that already holds rows, or '' when there is none.
   * NOT NULL is kept only together with a default. Foreign keys and checks are left out, because
   * they are judged against rows that were written before the column existed.
   */
  add: string;
}

export type Ddl =
  | { kind: 'table'; table: string; columns: DdlColumn[] }
  | { kind: 'columns'; table: string; columns: DdlColumn[] }
  | { kind: 'index'; name: string; table: string }
  | { kind: 'other' };

/** The end of the quoted, dollar-quoted or commented run that starts at i, or i when none does. */
function skipOpaque(text: string, i: number): number {
  const c = text[i];
  if (c === "'" || c === '"') {
    let j = i + 1;
    while (j < text.length) {
      if (text[j] === c && text[j + 1] === c) { j += 2; continue; }
      if (text[j] === c) return j + 1;
      j += 1;
    }
    return text.length;
  }
  if (c === '-' && text[i + 1] === '-') {
    const j = text.indexOf('\n', i);
    return j < 0 ? text.length : j;
  }
  if (c === '/' && text[i + 1] === '*') {
    const j = text.indexOf('*/', i + 2);
    return j < 0 ? text.length : j + 2;
  }
  if (c === '$') {
    const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 64));
    if (tag) {
      const j = text.indexOf(tag[0], i + tag[0].length);
      return j < 0 ? text.length : j + tag[0].length;
    }
  }
  return i;
}

const isComment = (text: string, i: number): boolean =>
  (text[i] === '-' && text[i + 1] === '-') || (text[i] === '/' && text[i + 1] === '*');

/** Split at top level on one character, leaving quotes, function bodies and brackets alone. */
function splitTop(text: string, on: ';' | ','): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const j = skipOpaque(text, i);
    if (j > i) {
      // Comments are dropped here so nothing further down has to know about them.
      cur += isComment(text, i) ? ' ' : text.slice(i, j);
      i = j;
      continue;
    }
    const c = text[i];
    if (c === '(' || c === '[') depth += 1;
    if (c === ')' || c === ']') depth -= 1;
    if (c === on && depth <= 0) { out.push(cur); cur = ''; } else cur += c;
    i += 1;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** A block of SQL as separate statements, without comments. */
export function splitStatements(text: string): string[] {
  return splitTop(String(text || ''), ';');
}

/** `public."Name"` or `name` as Postgres stores it. '' when it is in another schema or unreadable. */
function identifier(raw: string): string {
  const m = /^(?:"?public"?\.)?(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_$]*))$/.exec(raw.trim());
  if (!m) return '';
  return m[1] !== undefined ? m[1] : m[2].toLowerCase();
}

const NAME = '(?:"?public"?\\.)?(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)';
const TABLE_HEAD = new RegExp('^CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+(' + NAME + ')\\s*(\\(|PARTITION\\s+OF\\b)', 'i');
const ALTER_HEAD = new RegExp('^ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(' + NAME + ')\\s+(?=ADD\\s+COLUMN\\b)', 'i');
const ADD_HEAD = /^ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+/i;
const INDEX_HEAD = new RegExp('^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+IF\\s+NOT\\s+EXISTS\\s+(' + NAME + ')\\s+ON\\s+(?:ONLY\\s+)?(' + NAME + ')', 'i');

/** A table constraint, not a column. None of these words can name a column without quotes. */
const CONSTRAINT = /^(?:CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|EXCLUDE|LIKE)\b/i;

/** Defaults that are worked out row by row. Adding one rewrites the whole table under a lock. */
const PER_ROW_DEFAULT = /\b(?:gen_random_uuid|uuid_generate_v[0-9]\w*|random|clock_timestamp|timeofday|nextval|gen_random_bytes)\s*\(/i;

/** The words that end a type or a default at the top level of a column definition. */
const CLAUSE = /^(?:NOT|NULL|DEFAULT|PRIMARY|UNIQUE|REFERENCES|CHECK|GENERATED|CONSTRAINT|COLLATE|ON|DEFERRABLE|INITIALLY)$/i;

/** Words, quoted strings and bracketed groups, in order: `VARCHAR`, `(80)`, `DEFAULT`, `'x'`. */
function tokens(def: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < def.length) {
    if (/\s/.test(def[i])) { i += 1; continue; }
    const start = i;
    let depth = 0;
    while (i < def.length) {
      const j = skipOpaque(def, i);
      if (j > i) { i = j; continue; }
      // `CHECK(x > 0)` is two words: the clause ends where its bracket starts.
      if (def[i] === '(' && depth === 0 && CLAUSE.test(def.slice(start, i))) break;
      if (depth === 0 && /\s/.test(def[i])) break;
      if (def[i] === '(' || def[i] === '[') depth += 1;
      if (def[i] === ')' || def[i] === ']') depth -= 1;
      i += 1;
    }
    out.push(def.slice(start, i));
  }
  return out;
}

/** What of a column definition may be added to a table that already has rows. See DdlColumn.add. */
function addable(def: string): string {
  const t = tokens(def);
  let i = 0;
  const type: string[] = [];
  while (i < t.length && !CLAUSE.test(t[i])) { type.push(t[i]); i += 1; }
  const typeText = type.join(' ');
  if (!typeText || /^(?:small|big)?serial\b/i.test(typeText)) return '';
  let dflt = '';
  let notNull = false;
  let unique = false;
  while (i < t.length) {
    const word = t[i].toUpperCase();
    if (word === 'PRIMARY' || word === 'GENERATED') return '';
    if (word === 'UNIQUE') unique = true;
    if (word === 'NOT' && /^NULL$/i.test(t[i + 1] || '')) { notNull = true; i += 2; continue; }
    // `ON DELETE SET DEFAULT` belongs to a foreign key, not to the column.
    if (word === 'DEFAULT' && !/^SET$/i.test(t[i - 1] || '')) {
      // The first word after DEFAULT is always part of the value, even when it is NULL.
      const value = [t[i + 1] || ''];
      i += 2;
      while (i < t.length && !CLAUSE.test(t[i])) { value.push(t[i]); i += 1; }
      dflt = value.join(' ').trim();
      continue;
    }
    i += 1;
  }
  if (PER_ROW_DEFAULT.test(dflt)) return '';
  const hasDefault = dflt !== '' && !/^NULL\b/i.test(dflt);
  // A unique column with one shared default could not be added to more than one row.
  if (unique && hasDefault) return '';
  return typeText
    + (hasDefault ? ' DEFAULT ' + dflt : '')
    + (notNull && hasDefault ? ' NOT NULL' : '')
    + (unique ? ' UNIQUE' : '');
}

function column(part: string): DdlColumn | null {
  const m = /^("[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)\s+([\s\S]+)$/.exec(part.trim());
  if (!m) return null;
  const name = identifier(m[1]);
  return name ? { name, add: addable(m[2]) } : null;
}

/** What one statement asks for. Anything not understood completely is 'other'. */
export function readDdl(statement: string): Ddl {
  const s = splitStatements(statement)[0] || '';

  const table = TABLE_HEAD.exec(s);
  if (table) {
    const name = identifier(table[1]);
    if (!name) return { kind: 'other' };
    if (table[2] !== '(') return { kind: 'table', table: name, columns: [] };
    const open = table[0].length;
    let depth = 1;
    let i = open;
    while (i < s.length && depth > 0) {
      const j = skipOpaque(s, i);
      if (j > i) { i = j; continue; }
      if (s[i] === '(') depth += 1;
      if (s[i] === ')') depth -= 1;
      i += 1;
    }
    if (depth !== 0) return { kind: 'other' };
    const columns: DdlColumn[] = [];
    for (const part of splitTop(s.slice(open, i - 1), ',')) {
      if (CONSTRAINT.test(part)) continue;
      const c = column(part);
      if (!c) return { kind: 'other' };
      columns.push(c);
    }
    return { kind: 'table', table: name, columns };
  }

  const alter = ALTER_HEAD.exec(s);
  if (alter) {
    const name = identifier(alter[1]);
    if (!name) return { kind: 'other' };
    const columns: DdlColumn[] = [];
    for (const part of splitTop(s.slice(alter[0].length), ',')) {
      const head = ADD_HEAD.exec(part);
      const c = head ? column(part.slice(head[0].length)) : null;
      if (!c) return { kind: 'other' };
      columns.push(c);
    }
    return { kind: 'columns', table: name, columns };
  }

  const index = INDEX_HEAD.exec(s);
  if (index) {
    const name = identifier(index[1]);
    const on = identifier(index[2]);
    if (name && on) return { kind: 'index', name, table: on };
  }
  return { kind: 'other' };
}

/** A name as it has to be written in SQL. */
export function quoteName(name: string): string {
  return /^[a-z_][a-z0-9_$]*$/.test(name) ? name : '"' + name.replace(/"/g, '""') + '"';
}
