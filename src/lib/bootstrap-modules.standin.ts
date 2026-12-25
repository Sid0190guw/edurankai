// src/lib/bootstrap-modules.standin.ts — a recording stand-in for @/lib/db, for the tests of the
// module list behind the "Create module tables" button. Test support only: nothing imports it but
// the bootstrap-modules*.test.ts files, through vi.mock.
//
// There is no database here. Every statement a module sends is recorded against the entry that sent
// it, and the stand-in routes it the way src/lib/db/index.ts does (src/lib/db/guarded-execute.test.ts
// tests that routing itself): DDL refused outside an operator run in production, DDL handed to the
// applier inside a run that has one, and any other query sent only after the applier has flushed.
//
// A module asking whether a table exists is told yes for any table a recorded statement created, or,
// when a test sets `catalogue`, for the tables in that.
import { PgDialect } from 'drizzle-orm/pg-core';

export interface Recorded {
  /** The entry of BOOTSTRAP_MODULE_LIST that was running. */
  module: string;
  /** execute: run through db.execute. refused: DDL a visitor's request was not allowed to send.
   *  client: through sqlClient(), which runGuardedDdl uses when there is no applier. */
  how: 'execute' | 'refused' | 'client' | 'builder';
  text: string;
}

export const standIn = {
  module: '',
  log: [] as Recorded[],
  /** Tables created by recorded statements. */
  created: new Set<string>(),
  /** When set, the tables a module is told exist. */
  catalogue: null as null | (() => Set<string>),
  reset(): void {
    this.module = '';
    this.log = [];
    this.created = new Set();
    this.catalogue = null;
  },
};

const dialect = new PgDialect();
const CREATES = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+(?:public\.)?"?([A-Za-z_][A-Za-z0-9_]*)"?/gi;

function record(how: Recorded['how'], text: string): void {
  standIn.log.push({ module: standIn.module, how, text });
  for (const m of text.matchAll(CREATES)) standIn.created.add(m[1].toLowerCase());
}

/** Catalogue questions answered from what exists; everything else answers with no rows. */
function answer(text: string, params: unknown[]): any[] {
  if (!/information_schema|to_regclass|pg_class|pg_tables|pg_proc|pg_trigger|pg_constraint|pg_indexes|pg_attribute/i.test(text)) return [];
  const known = standIn.catalogue ? standIn.catalogue() : standIn.created;
  const names = params.map(String).concat((text.match(/'([a-z_][a-z0-9_.]*)'/g) || []).map((x) => x.slice(1, -1)));
  return names
    .map((n) => n.replace(/^public\./, ''))
    .filter((n) => known.has(n))
    .map((n) => ({ table_name: n, relname: n, tablename: n, name: n, present: true, exists: true, ok: true, t: n, c: 1, n: 1 }));
}

/** What vi.mock('@/lib/db') returns. */
export function standInDbModule(): Record<string, unknown> {
  const builder = (what: string): any => new Proxy(function () { /* a query builder chain */ }, {
    get: (_t, p) => (p === 'then'
      ? (resolve: any) => { record('builder', what); return Promise.resolve([]).then(resolve); }
      : builder(what + '.' + String(p))),
    apply: () => builder(what + '()'),
  });
  const db: any = new Proxy({}, {
    get: (_t, p) => {
      if (p === 'execute') {
        return async (q: any) => {
          const c = typeof q === 'string' ? { sql: q, params: [] as unknown[] } : dialect.sqlToQuery(q);
          // Imported per call, so the stand-in always sees the same scope as the modules do.
          const scope = await import('@/lib/schema-bootstrap');
          const applier = scope.ddlApplier();
          if (applier) {
            if (!c.params.length && scope.isDdlStatement(c.sql)) { await applier.apply(c.sql); return []; }
            await applier.flush();
          } else if (!scope.ddlPermitted() && scope.isDdlStatement(c.sql)) {
            standIn.log.push({ module: standIn.module, how: 'refused', text: c.sql });
            return [];
          }
          record('execute', c.sql);
          return answer(c.sql, c.params as unknown[]);
        };
      }
      if (p === 'transaction') return async (cb: any) => cb(db);
      if (p === 'then') return undefined;
      return (..._a: any[]) => builder('db.' + String(p));
    },
  });
  const client = (): any => {
    const tag: any = async (strings: any, ...values: any[]) => {
      const text = Array.isArray(strings) ? strings.join('?') : String(strings);
      record('client', text);
      return answer(text, values);
    };
    tag.unsafe = (text: string, params: unknown[] = []) => {
      const p: any = Promise.resolve().then(() => { record('client', text); return answer(text, params); });
      p.simple = () => p;
      return p;
    };
    tag.begin = async (a: any, b?: any) => (typeof a === 'function' ? a : b)(tag);
    return tag;
  };
  const raw = client();
  return {
    // The recorder this copy of the module writes to. A test that reloads every module asks for it
    // here, because Vitest may keep one mocked @/lib/db across vi.resetModules().
    standIn,
    db,
    sqlClient: () => raw,
    healAbortedTransactions: async () => 0,
    isAbortedTransaction: () => false,
    dbConfigured: () => true,
    POOL_MAX: 5,
    getDb: async () => db,
    schema: {},
    withDbTimeout: async (p: any) => p,
    withDbRetry: async (f: any) => f(),
  };
}
