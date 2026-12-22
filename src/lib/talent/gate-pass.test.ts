import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  GATE_PATH, GATE_TTL_MINUTES, OPEN_TTL_MINUTES, applyGate, gateCookieHeader, issuePass, jobSlug, verifyGatePass,
} from './gate-pass';

const before = process.env.SESSION_SECRET;
beforeEach(() => { process.env.SESSION_SECRET = 'a-secret-used-only-by-this-test'; });
afterEach(() => { if (before === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = before; });

const NOW = new Date('2026-12-22T06:00:00Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const open = (o: object = {}) => issuePass({ door: 'open', email: 'a@example.com', now: NOW, ...o }).token;
const code = () => issuePass({ door: 'code', email: 'a@example.com', codeId: 'c1', selectionId: 's1', now: NOW }).token;

describe('pressing Apply on a job', () => {
  it('opens the application at once, with the job still named', () => {
    const a = applyGate({ path: '/apply', role: 'principal-consultant-strategy', now: NOW });
    expect(a.redirect).toBeUndefined();
    const pass = verifyGatePass(a.token, NOW);
    expect(pass).toMatchObject({ door: 'open', roleSlug: 'principal-consultant-strategy', email: '' });
  });

  it('works from any step of the application, in case the pass was lost on the way', () => {
    for (const path of ['/apply', '/apply/step-1', '/apply/step-4', '/apply/level']) {
      expect(applyGate({ path, role: 'a-job', now: NOW }).token, path).toBeTruthy();
    }
  });

  it('reads only what looks like a job, and never leaves the site', () => {
    for (const bad of ['', ' ', '//evil.example', 'https://x.example', '../admin', '.hidden', 'a b', 'a%2Fb', 'a'.repeat(201)]) {
      expect(jobSlug(bad), bad).toBe('');
      expect(applyGate({ path: '/apply', role: bad, now: NOW })).toEqual({ redirect: GATE_PATH });
    }
  });

  it('accepts the dotted and hyphen-first slugs some imported jobs carry', () => {
    for (const good of ['a-job', 'ml-engineer-2.0', '-legacy-slug', 'samarth-principal-consultant-strategy']) {
      expect(jobSlug(good), good).toBe(good);
    }
  });

  it('carries the job last pressed, not the first one, when no invitation is involved', () => {
    const first = applyGate({ path: '/apply', role: 'first-job', now: NOW });
    const second = applyGate({ path: '/apply', role: 'second-job', cookie: first.token, now: minutes(OPEN_TTL_MINUTES * 0.75) });
    expect(verifyGatePass(second.token, minutes(OPEN_TTL_MINUTES * 0.75))?.roleSlug).toBe('second-job');
  });
});

describe('an address that names no job', () => {
  it('still asks the first question', () => {
    expect(applyGate({ path: '/apply', now: NOW })).toEqual({ redirect: GATE_PATH });
    expect(applyGate({ path: '/apply/step-1', now: NOW, cookie: 'not.a-pass' })).toEqual({ redirect: GATE_PATH });
  });

  it('never throws away a form that was submitted', () => {
    const a = applyGate({ path: '/apply/step-5', method: 'post', now: NOW });
    expect(a.redirect).toBeUndefined();
    expect(verifyGatePass(a.token, NOW)?.door).toBe('open');
  });
});

describe('the length of a pass', () => {
  it('outlasts an application, and keeps who it was for', () => {
    const cookie = open({ invitationId: 'inv-1', roleSlug: 'first-job', userId: 'u1' });
    expect(applyGate({ path: '/apply/step-3', cookie, now: minutes(60) })).toEqual({});
    const later = applyGate({ path: '/apply/step-5', cookie, now: minutes(OPEN_TTL_MINUTES - 60), role: 'second-job' });
    expect(verifyGatePass(later.token, minutes(OPEN_TTL_MINUTES + 60))).toMatchObject({
      email: 'a@example.com', invitationId: 'inv-1', roleSlug: 'first-job', userId: 'u1',
    });
  });

  it('is short when it was earned with a selection code', () => {
    expect(verifyGatePass(code(), minutes(GATE_TTL_MINUTES - 1))).toBeTruthy();
    expect(verifyGatePass(code(), minutes(GATE_TTL_MINUTES + 1))).toBeNull();
    expect(gateCookieHeader('t', true)).toContain('Max-Age=' + GATE_TTL_MINUTES * 60);
    expect(gateCookieHeader('t', true, 'open')).toContain('Max-Age=' + OPEN_TTL_MINUTES * 60);
  });
});

describe('the two doors', () => {
  it('never let an ordinary application into onboarding, whatever the address says', () => {
    for (const req of [{ cookie: open() }, { role: 'a-job' }, { method: 'POST' }, {}]) {
      expect(applyGate({ path: '/onboarding', now: NOW, ...req })).toEqual({ redirect: GATE_PATH + '?code=1' });
      expect(applyGate({ path: '/onboarding/documents', now: NOW, ...req })).toEqual({ redirect: GATE_PATH + '?code=1' });
    }
    expect(applyGate({ path: '/onboarding', cookie: code(), now: NOW })).toEqual({});
  });

  it('never let a selected person into the ordinary application', () => {
    expect(applyGate({ path: '/apply', cookie: code(), role: 'a-job', now: NOW })).toEqual({ redirect: '/onboarding' });
  });

  it('leave every other page alone', () => {
    for (const path of ['/', '/careers', '/careers/a-job', '/applying', GATE_PATH, '/apply/confirmation', '/onboarding/submitted']) {
      expect(applyGate({ path, now: NOW }), path).toEqual({});
    }
  });
});

describe('when no pass can be signed', () => {
  it('refuses, for a named job as well', () => {
    delete process.env.SESSION_SECRET;
    expect(applyGate({ path: '/apply', role: 'a-job', now: NOW })).toEqual({ redirect: GATE_PATH });
  });
});

describe('the middleware', () => {
  it('passes the job and the method, and sets the pass it is given', () => {
    const src = readFileSync('src/middleware.ts', 'utf8');
    expect(src).toMatch(/applyGate\(\{\s*path, method: context\.request\.method/);
    expect(src).toMatch(/searchParams\.get\('role'\)/);
    expect(src).toMatch(/context\.cookies\.set\(GATE_COOKIE, gate\.token/);
  });
});
