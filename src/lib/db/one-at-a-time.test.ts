// The real driver against a stand-in pooler. The stand-in is a socket that speaks just enough of the
// Postgres protocol to answer a query, and behaves like Supabase's pooler in transaction mode in the
// one way that matters: a query that arrives while another is still being answered on the same
// connection never gets an answer. There is no database here.
import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import net from 'node:net';
import postgres from 'postgres';
import { oneQueryPerConnection } from './one-at-a-time';

const i16 = (n: number) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const i32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const cstr = (...s: string[]) => Buffer.concat(s.map((x) => Buffer.from(x + '\0')));
const msg = (type: string, ...body: Buffer[]) => {
  const b = Buffer.concat(body);
  return Buffer.concat([Buffer.from(type), i32(b.length + 4), b]);
};
const TEXT = 25;
const rowDescription = msg('T', i16(1), cstr('v'), i32(0), i16(0), i32(TEXT), i16(-1), i32(-1), i16(0));
const dataRow = (v: string) => msg('D', i16(1), i32(Buffer.byteLength(v)), Buffer.from(v));

interface Pooler { port: number; pipelined: number; seen: string[][]; close: () => Promise<void> }

/** `silentOn`: a query containing this text is accepted and never answered. */
function startPooler(silentOn = ''): Promise<Pooler> {
  const sockets = new Set<net.Socket>();
  const out: Pooler = { port: 0, pipelined: 0, seen: [], close: async () => {} };
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    const seen: string[] = [];
    out.seen.push(seen);
    let buf: Buffer = Buffer.alloc(0);
    let started = false;
    let busy = false;
    let swallow = false;
    let inTx = false;
    let text = '';
    let param: string | null = null;
    let described = false;

    const send = (...parts: Buffer[]) => { if (!socket.destroyed) socket.write(Buffer.concat(parts)); };
    const ready = () => msg('Z', Buffer.from(inTx ? 'T' : 'I'));
    const track = () => {
      if (/^begin/i.test(text)) inTx = true;
      if (/^(commit|rollback)\s*$/i.test(text.trim())) inTx = false;
    };
    const value = () => (param !== null ? param : (text.match(/'([^']*)'/) || ['', ''])[1]);
    const isSelect = () => /^\s*select/i.test(text);
    const later = (fn: () => void) => setTimeout(fn, 3);
    const startQuery = (t: string) => {
      if (busy) { out.pipelined += 1; return false; }
      busy = true; text = t; param = null; described = false; seen.push(t.trim());
      return true;
    };
    const finish = () => { busy = false; };

    function onMessage(type: string, body: Buffer) {
      if (type === 'X') { socket.end(); return; }
      if (type === 'Q') {
        if (!startQuery(body.subarray(0, body.indexOf(0)).toString())) return;
        if (silentOn && text.includes(silentOn)) return;
        later(() => {
          track();
          const tag = isSelect() ? 'SELECT 1' : text.trim().split(/\s+/)[0].toUpperCase();
          const parts = isSelect() ? [rowDescription, dataRow(value())] : [];
          finish();
          send(...parts, msg('C', cstr(tag)), ready());
        });
        return;
      }
      if (type === 'P') {
        const nameEnd = body.indexOf(0);
        const sqlEnd = body.indexOf(0, nameEnd + 1);
        swallow = !startQuery(body.subarray(nameEnd + 1, sqlEnd).toString());
        return;
      }
      if (swallow) { if (type === 'S' || type === 'H') swallow = false; return; }
      const silent = !!silentOn && text.includes(silentOn);
      const description = () => [msg('1'), msg('t', i16(/\$1/.test(text) ? 1 : 0), ...(/\$1/.test(text) ? [i32(TEXT)] : [])), rowDescription];
      if (type === 'H') { if (!silent) { described = true; later(() => send(...description())); } return; }
      if (type === 'B') {
        let at = body.indexOf(0) + 1;
        at = body.indexOf(0, at) + 1;
        at += 2 + body.readInt16BE(at) * 2;
        const n = body.readInt16BE(at); at += 2;
        if (n > 0) { const len = body.readInt32BE(at); param = body.subarray(at + 4, at + 4 + len).toString(); }
        return;
      }
      if (type === 'S') {
        if (silent) return;
        const parts = isSelect()
          ? [...(described ? [] : description()), msg('2'), dataRow(value()), msg('C', cstr('SELECT 1'))]
          : [msg('1'), msg('t', i16(0)), msg('n'), msg('2'), msg('C', cstr(text.trim().split(/\s+/)[0].toUpperCase()))];
        later(() => { track(); finish(); send(...parts, ready()); });
      }
    }

    socket.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (!started) {
          if (buf.length < 4) return;
          const len = buf.readInt32BE(0);
          if (buf.length < len) return;
          buf = buf.subarray(len);
          started = true;
          send(msg('R', i32(0)), msg('S', cstr('server_version', '17.0')), msg('K', i32(1), i32(2)), ready());
          continue;
        }
        if (buf.length < 5) return;
        const len = buf.readInt32BE(1) + 1;
        if (buf.length < len) return;
        const type = String.fromCharCode(buf[0]);
        const body = buf.subarray(5, len);
        buf = buf.subarray(len);
        onMessage(type, body);
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    out.port = (server.address() as net.AddressInfo).port;
    out.close = () => new Promise((done) => { for (const s of sockets) s.destroy(); server.close(() => done()); });
    resolve(out);
  }));
}

const open = (p: Pooler, max = 2) => postgres({
  host: '127.0.0.1', port: p.port, user: 'u', password: 'p', database: 'd',
  max, prepare: false, fetch_types: false, idle_timeout: 5, connect_timeout: 5,
});
const settled = (work: Promise<any>[], ms: number) => Promise.race([
  Promise.all(work).then(() => 'all answered'),
  new Promise<string>((r) => setTimeout(() => r('still waiting'), ms)),
]);

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => { for (const c of cleanup.splice(0)) await c().catch(() => {}); });

describe('the fault, with the driver as it ships', () => {
  it('sends a query down a connection that is still busy, and that query is never answered', async () => {
    const p = await startPooler(); cleanup.push(p.close);
    const sql = open(p); cleanup.push(() => sql.end({ timeout: 0 }));
    const work = Array.from({ length: 8 }, (_, i) => sql.unsafe("select 'q" + i + "'"));
    work.forEach((w) => { w.catch(() => {}); });
    expect(await settled(work, 400)).toBe('still waiting');
    expect(p.pipelined).toBeGreaterThan(0);
  });
});

describe('oneQueryPerConnection', () => {
  it('answers every query in a burst, each with its own row, and never shares a connection', async () => {
    const p = await startPooler(); cleanup.push(p.close);
    const raw = open(p); cleanup.push(() => raw.end({ timeout: 0 }));
    const sql = oneQueryPerConnection(raw);
    const work = Array.from({ length: 60 }, (_, i) => (
      i % 3 === 0 ? sql.unsafe("select 'q" + i + "'")
        : i % 3 === 1 ? sql.unsafe('select $1::text as v', ['q' + i])
          : sql`select ${'q' + i}::text as v`
    ));
    const rows = await Promise.all(work);
    rows.forEach((r, i) => expect(r[0].v).toBe('q' + i));
    expect(p.pipelined).toBe(0);
    expect(p.seen.length).toBe(2);
  });

  it('keeps a transaction on one connection, in order, while other queries run beside it', async () => {
    const p = await startPooler(); cleanup.push(p.close);
    const raw = open(p); cleanup.push(() => raw.end({ timeout: 0 }));
    const sql = oneQueryPerConnection(raw);
    const beside = Array.from({ length: 10 }, (_, i) => sql.unsafe("select 'b" + i + "'"));
    const inside = await sql.begin(async (tx) => {
      const [a, b, c] = await Promise.all([tx.unsafe("select 't1'"), tx`select ${'t2'}::text as v`, tx.unsafe("select 't3'")]);
      const d = await tx.savepoint(async (sp) => (await sp.unsafe("select 't4'"))[0].v);
      return [a[0].v, b[0].v, c[0].v, d];
    });
    await Promise.all(beside);
    expect(inside).toEqual(['t1', 't2', 't3', 't4']);
    expect(p.pipelined).toBe(0);
    const conn = p.seen.find((s) => s.some((q) => /^begin/i.test(q))) || [];
    const from = conn.findIndex((q) => /^begin/i.test(q));
    const to = conn.findIndex((q) => /^commit/i.test(q));
    expect(conn.slice(from, to + 1).filter((q) => /'b\d/.test(q))).toEqual([]);
    expect(conn.slice(from + 1, to).filter((q) => /^select/i.test(q)).length).toBe(4);
  });

  it('rolls back and rethrows when the callback throws', async () => {
    const p = await startPooler(); cleanup.push(p.close);
    const raw = open(p, 1); cleanup.push(() => raw.end({ timeout: 0 }));
    const sql = oneQueryPerConnection(raw);
    await expect(sql.begin(async (tx) => { await tx.unsafe("select 'x'"); throw new Error('no'); })).rejects.toThrow('no');
    expect(p.seen[0].some((q) => /^rollback/i.test(q))).toBe(true);
    expect((await sql.unsafe("select 'after'"))[0].v).toBe('after');
  });

  it('gives up on an unanswered query instead of waiting for ever, and says so once', async () => {
    const p = await startPooler('lost'); cleanup.push(p.close);
    const raw = open(p); cleanup.push(() => raw.end({ timeout: 0 }));
    const stuck: string[] = [];
    const sql = oneQueryPerConnection(raw, { ms: 120, onStuck: (what) => stuck.push(what) });
    expect((await sql.unsafe("select 'fine'"))[0].v).toBe('fine');
    await expect(sql.unsafe("select 'lost'")).rejects.toThrow(/did not answer within 120ms/);
    expect(stuck).toEqual(['query']);
  });

  it('gives up on a transaction it cannot open, and never runs the callback late', async () => {
    const p = await startPooler('begin'); cleanup.push(p.close);
    const raw = open(p, 1); cleanup.push(() => raw.end({ timeout: 0 }));
    const stuck: string[] = [];
    let ran = false;
    const sql = oneQueryPerConnection(raw, { ms: 120, onStuck: (what) => stuck.push(what) });
    await expect(sql.begin(async () => { ran = true; })).rejects.toThrow(/did not answer within 120ms/);
    expect(ran).toBe(false);
    expect(stuck).toEqual(['begin']);
  });

  it('leaves a failed query that nobody catches visible to the process', async () => {
    const p = await startPooler('lost'); cleanup.push(p.close);
    const raw = open(p); cleanup.push(() => raw.end({ timeout: 0 }));
    const sql = oneQueryPerConnection(raw, { ms: 60, onStuck: () => {} });
    const q: any = sql.unsafe("select 'lost'");
    const attached: string[] = [];
    const then = Promise.prototype.then;
    Promise.prototype.then = function (this: any, ...a: any[]) { if (this === q) attached.push('handler'); return then.apply(this, a as any); } as any;
    try { q.execute(); await new Promise((r) => setTimeout(r, 20)); } finally { Promise.prototype.then = then; }
    expect(attached).toEqual([]);
    await expect(q).rejects.toThrow(/did not answer/);
  });

  it('passes everything else through untouched', () => {
    const raw = postgres({ host: '127.0.0.1', port: 1, max: 1 });
    const sql = oneQueryPerConnection(raw);
    expect(sql.options).toBe(raw.options);
    expect(sql.end).toBe(raw.end);
    expect((sql as any)('a_column').constructor.name).toBe((raw as any)('a_column').constructor.name);
  });
});

describe('the database client', () => {
  const s = readFileSync('src/lib/db/index.ts', 'utf8');
  it('is built through the wrapper, so nothing in the app can pipeline', () => {
    expect(s).toMatch(/const client = oneQueryPerConnection\(postgres\(connectionString, \{/);
    expect(s).toMatch(/_client = client;/);
  });
  it('is the only place in the app that opens a connection', () => {
    const own: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const path = dir + '/' + e.name;
        if (e.isDirectory()) { walk(path); continue; }
        if (!/\.(ts|mts|js|mjs|astro)$/.test(e.name) || /\.test\./.test(e.name)) continue;
        if (/from ['"]postgres['"]|(?:import|require)\(['"]postgres['"]\)/.test(readFileSync(path, 'utf8'))) own.push(path);
      }
    };
    walk('src');
    expect(own).toEqual(['src/lib/db/index.ts']);
  });
  it('waits longer than the server allows a statement to run before calling a query lost', () => {
    expect(s).toMatch(/ms: statementTimeoutMs \+ 10_000/);
  });
});
