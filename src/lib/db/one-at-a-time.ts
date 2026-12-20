// ONE QUERY PER CONNECTION, BECAUSE THE TRANSACTION POOLER LOSES THE SECOND ANSWER.
//
// postgres-js pipelines. When every connection is busy it sends the next query down a connection that
// is still waiting for its last answer. Supabase's pooler in transaction mode (port 6543) takes the
// server connection back as soon as it sees one answer finish, so the answer to the second query has
// nowhere to go: that query waits for ever and keeps its connection. Supabase's guide says the
// combination "can hang queries or return mismatched rows"
// (supabase.com/docs/guides/database/postgres-js, porsager/postgres#1297).
//
// On this site the worst case was the employee portal home. It starts dozens of reads at once, so it
// filled the five connections and began pipelining on most loads, and it is the page where people
// check in. In the week to 2026-12-19 the production log held 164 requests killed at the platform's
// 300 second limit and 95 portal home loads whose panels gave up after 8 seconds.
//
// WHY NOT max_pipeline. postgres-js 3.4.9 tests `sent.length < max_pipeline` BEFORE it runs the hook
// sql.begin() uses to reserve its connection, so max_pipeline: 0 breaks every transaction
// (porsager/postgres#1189), and max_pipeline: 1 still lets one query wait behind another.
//
// WHAT THIS DOES INSTEAD. After sending a query the driver asks that query's own `onexecute` hook
// whether the connection may take another one. Only sql.begin() ever sets the hook. This wrapper sets
// it, to "no", on every other query, so the connection is parked until its answer has arrived and the
// next query waits in the driver's queue. Transactions keep their own hook and work unchanged.
//
// one-at-a-time.test.ts runs the real driver against a stand-in pooler that drops pipelined answers
// the way the real one does, so a driver upgrade that changes any of this fails there, not in
// production.
import { DbTimeoutError } from '@/lib/db-timeout';

export interface StuckQueryWatch {
  /** How long a query may go unanswered. Must be longer than the server's own statement_timeout. */
  ms: number;
  /** Called once when a query passes that limit, before it is rejected. Must not throw. */
  onStuck: (what: string) => void;
}

const notAnother = () => false;

/** A postgres-js query object, recognised by shape: the class is not exported. */
function isQuery(v: any): boolean {
  return !!v && typeof v === 'object' && typeof v.handler === 'function'
    && typeof v.handle === 'function' && !!v.options && typeof v.options === 'object';
}

/**
 * Give one query a deadline. The clock starts when the driver is handed the query, so time spent
 * waiting for a free connection counts: a pool that never frees one is the same fault to a reader.
 *
 * Without it a lost answer holds a page until the platform kills the function at 300 seconds, because
 * statement_timeout cannot end a statement whose answer was already sent and dropped.
 */
function watch(q: any, w: StuckQueryWatch): void {
  const run = q.handler;
  const watched = (query: any) => {
    // A cursor waits on whoever is reading it, so a slow reader is not a lost answer.
    if (query.cursorFn) return run(query);
    const { resolve, reject } = query;
    const timer: any = setTimeout(() => {
      try { w.onStuck('query'); } catch { /* a recovery may not become the failure */ }
      reject(new DbTimeoutError('driver.unanswered', w.ms));
    }, w.ms);
    timer?.unref?.();
    // Settled by replacing the two functions the driver calls, not by attaching a handler: a handler
    // would mark the promise as dealt with and hide a failure that nobody was catching.
    query.resolve = (x: any) => { clearTimeout(timer); resolve(x); };
    query.reject = (x: any) => { clearTimeout(timer); reject(x); };
    return run(query);
  };
  (watched as any).debug = run.debug;
  q.handler = watched;
}

function hold(q: any, w?: StuckQueryWatch): any {
  if (!isQuery(q)) return q;
  if (!q.options.onexecute) q.options.onexecute = notAnother;
  if (w) watch(q, w);
  return q;
}

/**
 * Open a transaction, with a deadline on GETTING one. Once the callback is running it has the
 * connection and its own statements are watched individually, so a long transaction is not cut short.
 * If the deadline passes first the caller is told so, and a transaction that opens afterwards is
 * rolled back instead of writing something the caller believes did not happen.
 */
function begin(open: (...a: any[]) => Promise<any>, target: any, args: any[], w?: StuckQueryWatch): Promise<any> {
  let entered = false;
  let gaveUp = false;
  let timer: any = null;
  const work = open.apply(target, args.map((a) => (typeof a !== 'function' ? a : (tx: any) => {
    if (gaveUp) throw new DbTimeoutError('driver.begin', w ? w.ms : 0);
    entered = true;
    clearTimeout(timer);
    return a(oneQueryPerConnection(tx, w));
  })));
  if (!w) return work;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      if (entered) return;
      gaveUp = true;
      try { w.onStuck('begin'); } catch { /* as above */ }
      reject(new DbTimeoutError('driver.begin', w.ms));
    }, w.ms);
    timer?.unref?.();
  });
  work.catch(() => {});
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Wrap a postgres-js client (or the client a transaction callback receives) so that no connection
 * ever carries two queries at once. Everything not named here passes straight through.
 */
export function oneQueryPerConnection<T extends object>(client: T, w?: StuckQueryWatch): T {
  return new Proxy(client, {
    apply(target: any, thisArg, args) {
      return hold(Reflect.apply(target, thisArg, args), w);
    },
    get(target: any, prop) {
      const value = target[prop];
      if (typeof value !== 'function') return value;
      if (prop === 'unsafe' || prop === 'file') return (...args: any[]) => hold(value.apply(target, args), w);
      if (prop === 'begin') return (...args: any[]) => begin(value, target, args, w);
      if (prop === 'savepoint') {
        return (...args: any[]) => value.apply(target, args.map((a: any) =>
          (typeof a === 'function' ? (sp: any) => a(oneQueryPerConnection(sp, w)) : a)));
      }
      if (prop === 'reserve') return async (...args: any[]) => oneQueryPerConnection(await value.apply(target, args), w);
      return value;
    },
  }) as T;
}
