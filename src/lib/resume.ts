// Resume-builder submissions store + admin operations.
//
// The /resume tool is public (no login), so we capture each generated resume —
// attaching the user id when present — for quality and security review. The data
// is fully editable and managed ONLY by a super admin via /admin/resumes.
import { randomInt } from 'node:crypto';
import { operatorRun } from '@/lib/schema-bootstrap';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { textIn } from '@/lib/pg-array';

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));

let ready: Promise<void> | null = null;
export function ensureResumeSchema(): Promise<void> {
  if (ready && !operatorRun()) return ready;
  ready = (async () => {
    try {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS resume_submissions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID REFERENCES users(id) ON DELETE SET NULL,
        email TEXT,
        full_name TEXT,
        template TEXT,
        data JSONB NOT NULL,
        ip TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS resume_submissions_created_idx ON resume_submissions(created_at DESC)`);
    } catch (_) { ready = null; }
  })();
  return ready;
}

export async function saveResume(opts: { userId?: string | null; email?: string | null; fullName?: string | null; template?: string | null; data: any; ip?: string | null }): Promise<void> {
  await ensureResumeSchema();
  await db.execute(sql`
    INSERT INTO resume_submissions (user_id, email, full_name, template, data, ip)
    VALUES (${opts.userId || null}, ${opts.email || null}, ${opts.fullName || null}, ${opts.template || null}, ${JSON.stringify(opts.data || {})}::jsonb, ${opts.ip || null})
  `);
}

export async function listResumes(q = ''): Promise<any[]> {
  try {
    await ensureResumeSchema();
    const like = '%' + q + '%';
    const r = await db.execute(sql`
      SELECT id, user_id, email, full_name, template, created_at,
             COALESCE(data->>'level','') AS level
      FROM resume_submissions
      ${q ? sql`WHERE email ILIKE ${like} OR full_name ILIKE ${like} OR COALESCE(data->>'title','') ILIKE ${like}` : sql``}
      ORDER BY created_at DESC LIMIT 300
    `);
    return rows(r);
  } catch { return []; }
}

export async function getResume(id: string): Promise<any | null> {
  try {
    await ensureResumeSchema();
    return rows(await db.execute(sql`SELECT * FROM resume_submissions WHERE id = ${id} LIMIT 1`))[0] || null;
  } catch { return null; }
}

export async function updateResume(id: string, patch: { fullName?: string; email?: string; template?: string; data?: any }): Promise<void> {
  await ensureResumeSchema();
  await db.execute(sql`
    UPDATE resume_submissions SET
      full_name = ${patch.fullName ?? null},
      email = ${patch.email ?? null},
      template = ${patch.template ?? null},
      data = ${JSON.stringify(patch.data || {})}::jsonb
    WHERE id = ${id}
  `);
}

export async function deleteResume(id: string): Promise<void> {
  await ensureResumeSchema();
  await db.execute(sql`DELETE FROM resume_submissions WHERE id = ${id}`);
}

// ---- Public share links (/r/[slug]) ----------------------------------------
// A share creates its own submission row with a random slug; the owner can
// let it expire (default 90 days). View count is honest and increment-only.
let shareReady: Promise<void> | null = null;
function ensureShareColumns(): Promise<void> {
  if (shareReady) return shareReady;
  shareReady = (async () => {
    try {
      await ensureResumeSchema();
      await db.execute(sql`ALTER TABLE resume_submissions ADD COLUMN IF NOT EXISTS share_slug TEXT`);
      await db.execute(sql`ALTER TABLE resume_submissions ADD COLUMN IF NOT EXISTS share_expires TIMESTAMPTZ`);
      await db.execute(sql`ALTER TABLE resume_submissions ADD COLUMN IF NOT EXISTS share_views INT NOT NULL DEFAULT 0`);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS resume_share_slug_idx ON resume_submissions(share_slug) WHERE share_slug IS NOT NULL`);
    } catch (_) { shareReady = null; }
  })();
  return shareReady;
}

// The slug is the only thing standing between a shared resume (name, contact details, history) and
// the public, so it comes from the CSPRNG (randomInt), never Math.random. Same alphabet and length.
function randomSlug(): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789'; // no confusable chars
  let s = '';
  for (let i = 0; i < 10; i++) s += abc[randomInt(0, abc.length)];
  return s;
}

export async function createResumeShare(opts: { userId?: string | null; email?: string | null; fullName?: string | null; template?: string | null; data: any; days?: number }): Promise<string | null> {
  await ensureShareColumns();
  const slug = randomSlug();
  const days = Math.min(365, Math.max(1, Number(opts.days) || 90));
  const r = await db.execute(sql`
    INSERT INTO resume_submissions (user_id, email, full_name, template, data, share_slug, share_expires)
    VALUES (${opts.userId || null}, ${opts.email || null}, ${opts.fullName || null}, ${opts.template || null},
            ${JSON.stringify(opts.data || {})}::jsonb, ${slug}, NOW() + (${days} || ' days')::interval)
    RETURNING share_slug
  `);
  return rows(r)[0]?.share_slug || null;
}

/** Fetch a live shared resume by slug and count the view. Null = missing/expired. */
export async function getSharedResume(slug: string): Promise<any | null> {
  try {
    await ensureShareColumns();
    const r = await db.execute(sql`
      UPDATE resume_submissions SET share_views = share_views + 1
      WHERE share_slug = ${slug} AND (share_expires IS NULL OR share_expires > NOW())
      RETURNING full_name, template, data, share_views, created_at
    `);
    return rows(r)[0] || null;
  } catch { return null; }
}

export async function deleteResumes(ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  await ensureResumeSchema();
  // `ANY(${ids}::text[])` threw "cannot cast type record to text[]", so "Delete selected" in
  // /admin/resumes silently deleted nothing — which matters more than usual here, because these rows
  // hold personal data captured from the public /resume builder and a targeted erasure request made
  // through the UI would appear to succeed while retaining the data. See src/lib/pg-array.ts.
  const r = await db.execute(sql`DELETE FROM resume_submissions WHERE id::text IN ${textIn(ids)} RETURNING id`);
  return rows(r).length;
}

/** Delete every submission matching the current search filter ('' = truly all). */
export async function deleteAllResumes(q = ''): Promise<number> {
  await ensureResumeSchema();
  const like = '%' + q + '%';
  const r = await db.execute(sql`
    DELETE FROM resume_submissions
    ${q ? sql`WHERE email ILIKE ${like} OR full_name ILIKE ${like} OR COALESCE(data->>'title','') ILIKE ${like}` : sql``}
    RETURNING id
  `);
  return rows(r).length;
}

/** Full rows for CSV export (respects the same search filter as the list). */
export async function exportResumes(q = ''): Promise<any[]> {
  try {
    await ensureResumeSchema();
    const like = '%' + q + '%';
    const r = await db.execute(sql`
      SELECT id, user_id, email, full_name, template, created_at,
             COALESCE(data->>'level','') AS level,
             COALESCE(data->>'phone','') AS phone,
             COALESCE(data->>'linkedin','') AS linkedin,
             COALESCE(data->>'summary','') AS summary
      FROM resume_submissions
      ${q ? sql`WHERE email ILIKE ${like} OR full_name ILIKE ${like} OR COALESCE(data->>'title','') ILIKE ${like}` : sql``}
      ORDER BY created_at DESC LIMIT 2000
    `);
    return rows(r);
  } catch { return []; }
}
