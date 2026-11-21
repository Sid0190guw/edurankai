// SAMARTH INSIGHTS: the editorial programme behind /samarth/insights and /admin/samarth/insights.
//
// THE ONE RULE: nothing is published without a named human review. The lifecycle is enforced here,
// not in a form:
//
//   draft  ->  in_review  ->  reviewed  ->  published
//     ^           |              |              |
//     +-----------+--------------+--- edit -----+  (unpublish first; any edit clears the review)
//
// A review records who checked the article, their role, when, and that they confirmed the facts,
// the sources and the absence of unsupported claims. Editing a reviewed article sends it back to
// draft, so the published text is always the reviewed text. Articles drafted with AI assistance
// say so on the page. Mass publication is impossible by construction: every article needs its
// own review and its own publish action.

import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { rows, str, iso, type Read, type Write } from '@/lib/samarth/store-core';
import { SAMARTH_NOT_SET_UP } from '@/lib/samarth/schema';
import { INSIGHT_DRAFTS } from '@/lib/samarth/insight-drafts';

export type ArticleStatus = 'draft' | 'in_review' | 'reviewed' | 'published';
export const ARTICLE_KINDS: readonly { value: string; label: string }[] = [
  { value: 'guide', label: 'Guide' }, { value: 'explainer', label: 'Explainer' }, { value: 'methodology', label: 'Methodology' },
  { value: 'case_study', label: 'Case study' }, { value: 'research', label: 'Research insight' }, { value: 'commentary', label: 'Commentary' },
];

export interface Article {
  id: string; slug: string; title: string; summary: string; body: string; kind: string; audience: string; searchIntent: string;
  relatedTopics: string[]; sources: { label: string; url: string }[]; status: ArticleStatus; aiAssisted: boolean;
  authorName: string; authorRole: string; createdBy: string | null; reviewerName: string; reviewerRole: string; reviewedBy: string | null;
  reviewedAt: string | null; reviewNote: string; publishedAt: string | null; createdAt: string; updatedAt: string;
}

const why = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const missing = (e: any): boolean => String(e?.cause?.code || e?.code) === '42P01' || /does not exist/i.test(why(e));
const arr = (v: any): any[] => { if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return []; } } return Array.isArray(v) ? v : []; };

function toArticle(r: any): Article {
  return {
    id: str(r.id), slug: str(r.slug), title: str(r.title), summary: str(r.summary), body: str(r.body), kind: str(r.kind) || 'guide',
    audience: str(r.audience), searchIntent: str(r.search_intent), relatedTopics: arr(r.related_topics).map(String),
    sources: arr(r.sources).filter((s) => s && s.url).map((s) => ({ label: String(s.label || s.url), url: String(s.url) })),
    status: (['draft', 'in_review', 'reviewed', 'published'].includes(r.status) ? r.status : 'draft') as ArticleStatus, aiAssisted: !!r.ai_assisted,
    authorName: str(r.author_name), authorRole: str(r.author_role), createdBy: r.created_by ? str(r.created_by) : null,
    reviewerName: str(r.reviewer_name), reviewerRole: str(r.reviewer_role), reviewedBy: r.reviewed_by ? str(r.reviewed_by) : null,
    reviewedAt: iso(r.reviewed_at), reviewNote: str(r.review_note), publishedAt: iso(r.published_at), createdAt: iso(r.created_at) || '', updatedAt: iso(r.updated_at) || '',
  };
}

async function readOr<T>(what: string, fn: () => Promise<T>): Promise<Read<T>> {
  try { return { ready: true, value: await fn() }; } catch (e: any) {
    if (missing(e)) return { ready: false, missing: true, error: SAMARTH_NOT_SET_UP };
    console.error('[samarth/insights] ' + what + ' failed:', why(e));
    return { ready: false, error: 'Could not read ' + what + ' just now. Try again in a minute.' };
  }
}

async function writeOr<T = {}>(what: string, fn: () => Promise<Write<T>>): Promise<Write<T>> {
  try { return await fn(); } catch (e: any) {
    if (missing(e)) return { ok: false, error: SAMARTH_NOT_SET_UP };
    if (/duplicate key|unique/i.test(why(e))) return { ok: false, error: 'Another article already uses that address. Choose a different slug.' };
    console.error('[samarth/insights] ' + what + ' failed:', why(e));
    return { ok: false, error: 'Could not save (' + what + '). Nothing was changed. Try again.' };
  }
}

// -------------------------------------------------------------------------------------------------
// PURE RULES
// -------------------------------------------------------------------------------------------------

export interface ArticleInput {
  slug: string; title: string; summary: string; body: string; kind: string; audience: string; searchIntent: string;
  relatedTopics: string[]; sources: { label: string; url: string }[]; authorName: string; authorRole: string;
}

export function slugify(s: string): string {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90);
}

export function articleProblems(i: ArticleInput): string[] {
  const p: string[] = [];
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(i.slug) || i.slug.length > 90) p.push('The address (slug) may use lower-case letters, digits and single hyphens only.');
  if (i.title.trim().length < 10 || i.title.length > 120) p.push('The title should be 10 to 120 characters.');
  if (i.summary.length > 300) p.push('Keep the summary to 300 characters; it is the description search results show.');
  if (!ARTICLE_KINDS.some((k) => k.value === i.kind)) p.push('Choose what kind of article this is.');
  for (const s of i.sources) if (!/^https?:\/\//.test(s.url)) p.push('Every source needs a full web address starting with http.');
  return p;
}

/** What must be true before an article may be published. */
export function publishProblems(a: Pick<Article, 'status' | 'reviewedAt' | 'reviewerName' | 'body' | 'summary' | 'title'>): string[] {
  const p: string[] = [];
  if (a.status !== 'reviewed') p.push('Only a reviewed article can be published.');
  if (!a.reviewedAt || !a.reviewerName.trim()) p.push('The article has no recorded review.');
  if (a.body.trim().length < 600) p.push('The article is too short to publish as a standalone page.');
  if (!a.summary.trim()) p.push('Add a summary; it is the description search results show.');
  return p;
}

/** Parse "Label | https://..." lines into sources. */
export function parseSources(text: string): { label: string; url: string }[] {
  return String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 20).map((l) => {
    const m = /^(.*?)\s*\|\s*(https?:\/\/\S+)$/.exec(l);
    if (m) return { label: m[1].trim() || m[2], url: m[2] };
    return { label: l, url: /^https?:\/\//.test(l) ? l : '' };
  });
}

// -------------------------------------------------------------------------------------------------
// READS
// -------------------------------------------------------------------------------------------------

export async function listArticles(status?: string): Promise<Read<Article[]>> {
  const s = ['draft', 'in_review', 'reviewed', 'published'].includes(String(status)) ? String(status) : null;
  return readOr('articles', async () => rows(await db.execute(sql`
    SELECT * FROM samarth_articles WHERE (${s}::text IS NULL OR status = ${s}) ORDER BY updated_at DESC LIMIT 300`)).map(toArticle));
}

export async function publishedArticles(): Promise<Read<Article[]>> {
  return readOr('published articles', async () => rows(await db.execute(sql`
    SELECT * FROM samarth_articles WHERE status = 'published' ORDER BY published_at DESC LIMIT 200`)).map(toArticle));
}

export async function getArticle(id: string): Promise<Read<Article | null>> {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) return { ready: true, value: null };
  return readOr('the article', async () => { const r = rows(await db.execute(sql`SELECT * FROM samarth_articles WHERE id = ${id}::uuid LIMIT 1`))[0]; return r ? toArticle(r) : null; });
}

export async function getPublishedArticle(slug: string): Promise<Read<Article | null>> {
  if (!/^[a-z0-9-]{1,90}$/.test(String(slug || ''))) return { ready: true, value: null };
  return readOr('the article', async () => { const r = rows(await db.execute(sql`SELECT * FROM samarth_articles WHERE slug = ${slug} AND status = 'published' LIMIT 1`))[0]; return r ? toArticle(r) : null; });
}

// -------------------------------------------------------------------------------------------------
// WRITES
// -------------------------------------------------------------------------------------------------

export interface Who { id: string | null; name: string }

export async function createArticle(i: ArticleInput, who: Who): Promise<Write<{ id: string }>> {
  const problems = articleProblems(i);
  if (problems.length) return { ok: false, error: problems.join(' ') };
  return writeOr('creating the article', async () => {
    const r = rows(await db.execute(sql`
      INSERT INTO samarth_articles (slug, title, summary, body, kind, audience, search_intent, related_topics, sources, author_name, author_role, created_by)
      VALUES (${i.slug}, ${i.title.trim()}, ${i.summary.trim() || null}, ${i.body}, ${i.kind}, ${i.audience.trim() || null}, ${i.searchIntent.trim() || null},
              ${JSON.stringify(i.relatedTopics)}::jsonb, ${JSON.stringify(i.sources)}::jsonb, ${i.authorName.trim() || null}, ${i.authorRole.trim() || null}, ${who.id})
      RETURNING id`))[0];
    return { ok: true, id: str(r?.id) };
  });
}

/** Any edit sends the article back to draft and clears its review. A published article is unpublished first. */
export async function updateArticle(id: string, i: ArticleInput): Promise<Write> {
  const problems = articleProblems(i);
  if (problems.length) return { ok: false, error: problems.join(' ') };
  return writeOr('saving the article', async () => {
    const done = rows(await db.execute(sql`
      UPDATE samarth_articles SET slug = ${i.slug}, title = ${i.title.trim()}, summary = ${i.summary.trim() || null}, body = ${i.body}, kind = ${i.kind},
             audience = ${i.audience.trim() || null}, search_intent = ${i.searchIntent.trim() || null}, related_topics = ${JSON.stringify(i.relatedTopics)}::jsonb,
             sources = ${JSON.stringify(i.sources)}::jsonb, author_name = ${i.authorName.trim() || null}, author_role = ${i.authorRole.trim() || null},
             status = 'draft', reviewer_name = NULL, reviewer_role = NULL, reviewed_by = NULL, reviewed_at = NULL, review_note = NULL, updated_at = NOW()
       WHERE id = ${id}::uuid AND status <> 'published' RETURNING id`));
    return done.length ? { ok: true } : { ok: false, error: 'A published article cannot be edited in place. Unpublish it first; it then needs a new review.' };
  });
}

export async function submitForReview(id: string): Promise<Write> {
  return writeOr('submitting for review', async () => {
    const done = rows(await db.execute(sql`UPDATE samarth_articles SET status = 'in_review', updated_at = NOW() WHERE id = ${id}::uuid AND status = 'draft' RETURNING id`));
    return done.length ? { ok: true } : { ok: false, error: 'Only a draft can be submitted for review.' };
  });
}

export interface ReviewInput { reviewerName: string; reviewerRole: string; factsChecked: boolean; sourcesChecked: boolean; noUnsupportedClaims: boolean; note: string }

export function reviewProblems(r: ReviewInput): string[] {
  const p: string[] = [];
  if (r.reviewerName.trim().length < 2) p.push('Give the reviewer\'s name.');
  if (!r.factsChecked || !r.sourcesChecked || !r.noUnsupportedClaims) p.push('Confirm all three checks: facts, sources, and no unsupported claims about SAMARTH, clients, partners or results.');
  return p;
}

export async function approveReview(id: string, r: ReviewInput, who: Who): Promise<Write> {
  const problems = reviewProblems(r);
  if (problems.length) return { ok: false, error: problems.join(' ') };
  return writeOr('recording the review', async () => {
    const done = rows(await db.execute(sql`
      UPDATE samarth_articles SET status = 'reviewed', reviewer_name = ${r.reviewerName.trim().slice(0, 200)}, reviewer_role = ${r.reviewerRole.trim().slice(0, 200) || null},
             reviewed_by = ${who.id}, reviewed_at = NOW(), review_note = ${r.note.trim().slice(0, 2000) || null}, updated_at = NOW()
       WHERE id = ${id}::uuid AND status = 'in_review' RETURNING id`));
    return done.length ? { ok: true } : { ok: false, error: 'Only an article that is in review can be approved.' };
  });
}

export async function sendBackToDraft(id: string, note: string): Promise<Write> {
  return writeOr('returning the article', async () => {
    const done = rows(await db.execute(sql`
      UPDATE samarth_articles SET status = 'draft', review_note = ${note.trim().slice(0, 2000) || null}, reviewer_name = NULL, reviewer_role = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = NOW()
       WHERE id = ${id}::uuid AND status IN ('in_review', 'reviewed') RETURNING id`));
    return done.length ? { ok: true } : { ok: false, error: 'That article is not in review.' };
  });
}

export async function publishArticle(a: Article): Promise<Write> {
  const problems = publishProblems(a);
  if (problems.length) return { ok: false, error: problems.join(' ') };
  return writeOr('publishing', async () => {
    const done = rows(await db.execute(sql`
      UPDATE samarth_articles SET status = 'published', published_at = coalesce(published_at, NOW()), updated_at = NOW()
       WHERE id = ${a.id}::uuid AND status = 'reviewed' AND reviewed_at IS NOT NULL RETURNING id`));
    return done.length ? { ok: true } : { ok: false, error: 'It changed a moment ago. Reload and try again.' };
  });
}

export async function unpublishArticle(id: string): Promise<Write> {
  return writeOr('unpublishing', async () => {
    const done = rows(await db.execute(sql`
      UPDATE samarth_articles SET status = 'draft', reviewer_name = NULL, reviewer_role = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = NOW()
       WHERE id = ${id}::uuid AND status = 'published' RETURNING id`));
    return done.length ? { ok: true } : { ok: false, error: 'That article is not published.' };
  });
}

/** Copy the starter drafts in as unpublished drafts. Existing slugs are left alone. */
export async function loadStarterDrafts(): Promise<Write<{ added: number }>> {
  return writeOr('loading starter drafts', async () => {
    let added = 0;
    for (const d of INSIGHT_DRAFTS) {
      const r = rows(await db.execute(sql`
        INSERT INTO samarth_articles (slug, title, summary, body, kind, audience, search_intent, related_topics, sources, ai_assisted, author_name, author_role)
        VALUES (${d.slug}, ${d.title}, ${d.summary}, ${d.body}, ${d.kind}, ${d.audience}, ${d.searchIntent}, ${JSON.stringify(d.relatedTopics)}::jsonb, '[]'::jsonb, true,
                'SAMARTH editorial team', 'AI-assisted draft, awaiting review')
        ON CONFLICT (slug) DO NOTHING RETURNING id`));
      added += r.length;
    }
    return { ok: true, added };
  });
}
