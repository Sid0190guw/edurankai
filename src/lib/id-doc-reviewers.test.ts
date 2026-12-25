// Who may open a candidate's government ID image.
//
// The image is served by /api/aquintutor/interview/id-doc for the two review screens that link to it:
// the EduRankAI AI-interview reviewer page (/admin/interviews/ai/<id>, behind the interviews_ai
// section) and the AquinTutor moderation console (super_admin, admin and moderator). The URL admits
// exactly those people. Opening an admin surface is not enough: an editor or a marketing account opens
// the EduRankAI console, and a teacher or a partner opens the AquinTutor one, and none of them reviews
// interviews.
//
// Every dependency that reaches a database is a fake. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({ reads: 0 }));

// Built-in roles as permissions.ts gives them: who opens the console, and who holds interviews_ai.
const OPENS_CONSOLE = ['super_admin', 'hr', 'recruiter', 'reviewer', 'department_head', 'marketing', 'editor'];
const INTERVIEWS_AI = ['super_admin', 'hr', 'recruiter', 'reviewer', 'department_head'];
const AQUIN_ADMIN_SURFACE = ['super_admin', 'admin', 'teacher', 'partner', 'moderator'];

vi.mock('@/lib/db', () => ({
  db: {
    execute: async () => {
      world.reads++;
      // A one-pixel PNG kept inline, as storeImage() keeps a small image.
      return [{ id_doc_url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==' }];
    },
  },
}));
vi.mock('@/lib/auth/admin-access', () => ({
  canOpenAdmin: async (user: any) => ({ allowed: !!user?.id && OPENS_CONSOLE.includes(user.role) }),
}));
vi.mock('@/lib/auth/permissions', () => ({
  canAccessSection: async (user: any, section: string) => section === 'interviews_ai' && INTERVIEWS_AI.includes(user?.role),
}));
vi.mock('@/lib/aquin/identity', () => ({
  mayOpenAquinAdmin: (p: any) => !p.degraded && !!p.userId && p.roles.some((r: string) => AQUIN_ADMIN_SURFACE.includes(r)),
}));
vi.mock('@/lib/blob-upload', () => ({ putBounded: async () => ({ url: '' }) }));

import { GET } from '@/pages/api/aquintutor/interview/id-doc';

const SESSION = 'a0000000-0000-4000-8000-00000000000a';
const ask = (locals: any) => GET({ url: new URL('https://edurankai.test/api/aquintutor/interview/id-doc?session=' + SESSION), locals } as any);
const eduUser = (role: string) => ({ user: { id: 'u-' + role, role } });
const aquinUser = (role: string) => ({ aquin: { userId: 'p-' + role, roles: [role], degraded: false } });

beforeEach(() => { world.reads = 0; });

describe('the EduRankAI reviewer side', () => {
  it('admits everyone the reviewer page admits', async () => {
    for (const role of INTERVIEWS_AI) {
      const res = await ask(eduUser(role));
      expect([role, res.status]).toEqual([role, 200]);
      expect(res.headers.get('Content-Type')).toBe('image/png');
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    }
  });

  it('refuses a console role the reviewer page refuses, before anything is read', async () => {
    for (const role of ['editor', 'marketing']) {
      const res = await ask(eduUser(role));
      expect([role, res.status]).toEqual([role, 403]);
    }
    expect(world.reads).toBe(0);
  });

  it('refuses someone who cannot open the console at all', async () => {
    expect((await ask(eduUser('applicant'))).status).toBe(403);
    expect((await ask({})).status).toBe(403);
    expect(world.reads).toBe(0);
  });
});

describe('the AquinTutor moderation side', () => {
  it('admits the three roles the moderation console admits', async () => {
    for (const role of ['super_admin', 'admin', 'moderator']) {
      expect([role, (await ask(aquinUser(role))).status]).toEqual([role, 200]);
    }
  });

  it('refuses the other admin-surface roles, before anything is read', async () => {
    for (const role of ['teacher', 'partner']) {
      expect([role, (await ask(aquinUser(role))).status]).toEqual([role, 403]);
    }
    expect(world.reads).toBe(0);
  });

  it('refuses a learner', async () => {
    expect((await ask(aquinUser('learner'))).status).toBe(403);
  });

  it('a teacher who is also an EduRankAI reviewer is admitted as the reviewer', async () => {
    const res = await ask({ ...aquinUser('teacher'), ...eduUser('recruiter') });
    expect(res.status).toBe(200);
  });
});
