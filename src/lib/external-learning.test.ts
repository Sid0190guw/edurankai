import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/lib/db', () => ({ db: { execute: async () => [] } }));

import {
  providerHost, normaliseUrl, exclusionReason, resourceProblems, pathProblems, pathVisibleTo, evidenceProblem,
  EXTERNAL_LEARNING_DDL, XL_TABLES, RESOURCE_KINDS, AUDIENCES,
} from '@/lib/external-learning';

describe('addresses: https only, no credentials, no session or tracking parameters', () => {
  it('accepts a plain https course page and names its host', () => {
    expect(providerHost('https://www.example-learning.org/learn/python')).toBe('example-learning.org');
    expect(providerHost('http://example-learning.org/learn/python')).toBeNull();
    expect(providerHost('https://user:pass@example-learning.org/x')).toBeNull();
    expect(providerHost('javascript:alert(1)')).toBeNull();
    expect(providerHost('https://localhost/x')).toBeNull();
  });
  it('strips tracking and session parameters and the fragment', () => {
    expect(normaliseUrl('https://example-learning.org/learn/ml?utm_source=x&session=abc&token=t&lang=en#reviews'))
      .toBe('https://example-learning.org/learn/ml?lang=en');
  });
});

describe('excluded content: degree programmes are never offered', () => {
  const none: { match_text: string; reason: string }[] = [];
  it('refuses any address under a degrees path', () => {
    expect(exclusionReason('https://example-learning.org/degrees/bsc-data-science-ai', 'Data Science', none)).toMatch(/Degree programmes/);
    expect(exclusionReason('https://example-learning.org/degree/anything', 'Anything', none)).toMatch(/Degree programmes/);
  });
  it('refuses titles that name a degree, and only those', () => {
    for (const t of ['B.Sc. Data Science & AI', 'BSc Data Science and AI', 'Bachelor of Science (Online) in Data Science', "Master's degree in AI", 'Online MBA', 'Degree in Computer Science']) {
      expect(exclusionReason('https://example-learning.org/learn/x', t, none), t).not.toBeNull();
    }
    for (const t of ['Data Science & AI Learner Community', 'Master Python in 30 Days', 'Machine Learning Masterclass', 'Introduction to Statistics']) {
      expect(exclusionReason('https://example-learning.org/learn/x', t, none), t).toBeNull();
    }
  });
  it('applies the administrator\'s own exclusions to the address and the title', () => {
    const ex = [{ match_text: 'bsc-data-science', reason: 'Degree programme' }];
    expect(exclusionReason('https://example-learning.org/programs/bsc-data-science-iitg', 'Programme home', ex)).toMatch(/Excluded by the administrator: Degree programme/);
    expect(exclusionReason('https://example-learning.org/learn/stats', 'Statistics', ex)).toBeNull();
  });
});

describe('who sees a path', () => {
  const emp = { isEmployee: true, departmentId: 'd1', isMember: false };
  const applicant = { isEmployee: false, departmentId: null, isMember: false };
  it('follows the audience, and never shows a disabled path', () => {
    expect(pathVisibleTo({ audience: 'all', department_id: null, status: 'enabled' }, applicant)).toBe(true);
    expect(pathVisibleTo({ audience: 'employees', department_id: null, status: 'enabled' }, applicant)).toBe(false);
    expect(pathVisibleTo({ audience: 'applicants', department_id: null, status: 'enabled' }, applicant)).toBe(true);
    expect(pathVisibleTo({ audience: 'department', department_id: 'd1', status: 'enabled' }, emp)).toBe(true);
    expect(pathVisibleTo({ audience: 'department', department_id: 'd2', status: 'enabled' }, emp)).toBe(false);
    expect(pathVisibleTo({ audience: 'members', department_id: null, status: 'enabled' }, emp)).toBe(false);
    expect(pathVisibleTo({ audience: 'members', department_id: null, status: 'enabled' }, { ...emp, isMember: true })).toBe(true);
    expect(pathVisibleTo({ audience: 'all', department_id: null, status: 'disabled' }, emp)).toBe(false);
  });
});

describe('validation', () => {
  it('requires a title, a safe address and a known kind', () => {
    const ok = { title: 'Intro to Statistics', url: 'https://example-learning.org/learn/stats', kind: 'course', description: '', level: '', estHours: '12', accessNote: '' };
    expect(resourceProblems(ok)).toEqual([]);
    expect(resourceProblems({ ...ok, url: 'http://x.org' }).length).toBe(1);
    expect(resourceProblems({ ...ok, kind: 'degree' }).length).toBe(1);
    expect(pathProblems({ name: 'Cohort A', description: '', kind: 'cohort', audience: 'department', departmentId: '' })).toContain('Choose the department.');
    expect(RESOURCE_KINDS.some((k) => k.value === 'degree')).toBe(false);
    expect(AUDIENCES.map((a) => a.value)).toEqual(['members', 'department', 'employees', 'applicants', 'all']);
  });
  it('takes evidence of completion as a link, never a file', () => {
    expect(evidenceProblem('')).toBeNull();
    expect(evidenceProblem('https://example-learning.org/verify/ABC123')).toBeNull();
    expect(evidenceProblem('file:///C:/cert.pdf')).not.toBeNull();
  });
});

describe('nothing secret, nothing copied', () => {
  it('stores no credential, cookie or token anywhere in its schema', () => {
    expect(EXTERNAL_LEARNING_DDL).not.toMatch(/password|cookie|token|secret|session|credential/i);
    for (const t of XL_TABLES) expect(EXTERNAL_LEARNING_DDL).toContain('CREATE TABLE IF NOT EXISTS ' + t);
    expect(readFileSync('db/external-learning-schema.sql', 'utf8')).toContain(EXTERNAL_LEARNING_DDL.trim());
  });
  it('never fetches, frames or proxies the provider', () => {
    const src = [readFileSync('src/lib/external-learning.ts', 'utf8'), readFileSync('src/pages/portal/courses/external.astro', 'utf8'), readFileSync('src/pages/admin/courses/external.astro', 'utf8')].join('\n');
    expect(src).not.toMatch(/\bfetch\(|<iframe|Set-Cookie|Authorization:/);
    expect(readFileSync('src/pages/portal/courses/external.astro', 'utf8')).toContain('rel="noopener noreferrer"');
  });
  it('names no provider or company in the interface', () => {
    const pages = [readFileSync('src/pages/portal/courses/external.astro', 'utf8'), readFileSync('src/pages/admin/courses/external.astro', 'utf8')].join('\n');
    for (const n of ['Coursera', 'Udemy', 'edX', 'Google', 'LinkedIn Learning', 'IIT']) expect(pages.includes(n), n).toBe(false);
  });
});
