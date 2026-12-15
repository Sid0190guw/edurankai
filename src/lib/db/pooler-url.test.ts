import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { transactionPoolerUrl } from './pooler-url';

// Made-up credentials and project reference: the shape is what matters.
const SESSION = 'postgresql://postgres.abcdefghijkl:pw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres';

describe('a Supabase session-pooler address is moved to the transaction pooler', () => {
  it('switches port 5432 to 6543 on a pooler host and changes nothing else', () => {
    const r = transactionPoolerUrl(SESSION);
    expect(r.switched).toBe(true);
    expect(r.url).toBe(SESSION.replace(':5432/', ':6543/'));
  });
  it('keeps query strings', () => {
    expect(transactionPoolerUrl(SESSION.replace(/\/postgres$/, '/postgres?sslmode=require')).url).toMatch(/:6543\/postgres\?sslmode=require$/);
  });
  it('leaves the transaction port, other hosts and the opt-out alone', () => {
    const tx = SESSION.replace(':5432/', ':6543/');
    expect(transactionPoolerUrl(tx)).toEqual({ url: tx, switched: false });
    const direct = 'postgresql://postgres:pw@db.abcdefghijkl.supabase.co:5432/postgres';
    expect(transactionPoolerUrl(direct)).toEqual({ url: direct, switched: false });
    expect(transactionPoolerUrl(SESSION, true)).toEqual({ url: SESSION, switched: false });
    expect(transactionPoolerUrl('')).toEqual({ url: '', switched: false });
  });
  it('never matches a port number that only begins with 5432', () => {
    const odd = SESSION.replace(':5432/', ':54321/');
    expect(transactionPoolerUrl(odd).switched).toBe(false);
  });
  it('the database client uses it', () => {
    const s = readFileSync('src/lib/db/index.ts', 'utf8');
    expect(s).toMatch(/transactionPoolerUrl\(configured, process\.env\.DATABASE_KEEP_SESSION_MODE === '1'\)/);
    expect(s).toMatch(/_client = postgres\(connectionString, \{/);
  });
});
