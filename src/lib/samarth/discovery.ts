// SAMARTH SEARCH DISCOVERY: the measurement behind /admin/samarth/discovery and /admin/samarth/geo.
//
// Four sources, each reported separately and each honest about its limits:
//   1. LANDINGS. The first page of each browser session that began on a SAMARTH page, read from the
//      site's existing analytics_pageviews (written by /analytics.js through /api/track). Classified
//      by where the visit came from (search, AI answer engines, social, other sites, direct) and by
//      the client segment the landing page serves. Nothing new is collected for this.
//   2. CONVERSIONS. SAMARTH consultation requests by applicant category and stage, and by what the
//      applicant said when asked how they found SAMARTH (source = "web:<answer>").
//   3. SEARCH DATA. Search Console or webmaster-tool exports, pasted as CSV and stored as snapshots.
//      There is no live connection to any search engine: this product holds no credentials for one.
//   4. AI VISIBILITY (GEO). Manual checks recorded by a person: the platform, the question asked,
//      whether SAMARTH was mentioned or cited, and whether what was said was accurate.

import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { rows, num, str, type Read, type Write } from '@/lib/samarth/store-core';
import { SAMARTH_NOT_SET_UP } from '@/lib/samarth/schema';
import { classifyReferrer, type Channel } from '@/lib/samarth/referrers';
import { segmentForPath, clusterForQuery, isBrandQuery } from '@/lib/samarth/search-map';
import { segmentForCategory } from '@/lib/samarth/audiences';

const why = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const missing = (e: any): boolean => String(e?.cause?.code || e?.code) === '42P01' || /does not exist/i.test(why(e));

async function readOr<T>(what: string, fn: () => Promise<T>, notSetUp = SAMARTH_NOT_SET_UP): Promise<Read<T>> {
  try {
    return { ready: true, value: await fn() };
  } catch (e: any) {
    if (missing(e)) return { ready: false, missing: true, error: notSetUp };
    console.error('[samarth/discovery] ' + what + ' failed:', why(e));
    return { ready: false, error: 'Could not read ' + what + ' just now. Nothing was changed. Try again in a minute.' };
  }
}

export type Tally = { key: string; n: number }[];
const tally = (m: Map<string, number>): Tally => [...m.entries()].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n);
const bump = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) || 0) + n);

// -------------------------------------------------------------------------------------------------
// 1. LANDINGS
// -------------------------------------------------------------------------------------------------

export interface LandingRow { page: string; referrer: string; device: string; country: string; n: number }

export interface LandingReport {
  days: number;
  total: number;
  byChannel: Tally;
  bySource: Tally;
  byPage: Tally;
  bySegment: Tally;
  byDevice: Tally;
  byCountry: Tally;
  /** Landings per segment split by channel, for the segment table. */
  segmentChannels: { segment: string; total: number; search: number; ai: number; other: number }[];
}

/** PURE: the report from grouped rows. Tested without a database. */
export function landingReport(rowsIn: LandingRow[], days: number): LandingReport {
  const ch = new Map<string, number>(), src = new Map<string, number>(), pg = new Map<string, number>();
  const seg = new Map<string, number>(), dev = new Map<string, number>(), ctry = new Map<string, number>();
  const sc = new Map<string, { total: number; search: number; ai: number; other: number }>();
  let total = 0;
  for (const r of rowsIn) {
    const n = Number(r.n) || 0;
    if (!n) continue;
    total += n;
    const { channel, source } = classifyReferrer(r.referrer);
    bump(ch, channel, n);
    if (source) bump(src, source, n);
    const page = (r.page || '/').replace(/\/+$/, '') || '/';
    bump(pg, page, n);
    const s = segmentForPath(page);
    bump(seg, s, n);
    bump(dev, r.device || 'unknown', n);
    bump(ctry, r.country || 'unknown', n);
    const row = sc.get(s) || { total: 0, search: 0, ai: 0, other: 0 };
    row.total += n;
    if (channel === 'search') row.search += n; else if (channel === 'ai') row.ai += n; else row.other += n;
    sc.set(s, row);
  }
  return {
    days, total, byChannel: tally(ch), bySource: tally(src).slice(0, 25), byPage: tally(pg).slice(0, 40), bySegment: tally(seg),
    byDevice: tally(dev), byCountry: tally(ctry).slice(0, 25),
    segmentChannels: [...sc.entries()].map(([segment, v]) => ({ segment, ...v })).sort((a, b) => b.total - a.total),
  };
}

export async function landings(days: number): Promise<Read<LandingReport>> {
  const d = [7, 28, 90].includes(days) ? days : 28;
  return readOr('the page-view log', async () => {
    // The first row of each session is the landing: /analytics.js writes the load row first and the
    // duration row on leaving. Only sessions that BEGAN on a SAMARTH page are counted.
    const r = rows(await db.execute(sql`
      WITH firsts AS (
        SELECT DISTINCT ON (session_id) session_id, page, referrer, device_type, country
          FROM analytics_pageviews
         WHERE created_at >= NOW() - (${d} * INTERVAL '1 day') AND session_id IS NOT NULL
         ORDER BY session_id, created_at ASC
      )
      SELECT page, coalesce(referrer, '') AS referrer, coalesce(device_type, '') AS device, coalesce(country, '') AS country, COUNT(*)::int AS n
        FROM firsts
       WHERE page LIKE '/samarth%'
       GROUP BY 1, 2, 3, 4
       ORDER BY n DESC
       LIMIT 5000`));
    return landingReport(r.map((x) => ({ page: str(x.page), referrer: str(x.referrer), device: str(x.device), country: str(x.country), n: num(x.n) || 0 })), d);
  }, 'The page-view log (analytics_pageviews) could not be found on this database, so landings cannot be counted.');
}

// -------------------------------------------------------------------------------------------------
// 2. CONVERSIONS
// -------------------------------------------------------------------------------------------------

export interface ConversionRow { category: string; source: string; registered: number; paid: number; booked: number; assigned: number; completed: number }

export interface ConversionReport {
  days: number;
  totals: { registered: number; paid: number; booked: number; assigned: number; completed: number };
  bySegment: { segment: string; registered: number; paid: number; booked: number; completed: number }[];
  bySource: { source: string; registered: number; paid: number; booked: number }[];
}

export function conversionReport(rowsIn: ConversionRow[], days: number): ConversionReport {
  const totals = { registered: 0, paid: 0, booked: 0, assigned: 0, completed: 0 };
  const seg = new Map<string, { registered: number; paid: number; booked: number; completed: number }>();
  const src = new Map<string, { registered: number; paid: number; booked: number }>();
  for (const r of rowsIn) {
    totals.registered += r.registered; totals.paid += r.paid; totals.booked += r.booked; totals.assigned += r.assigned; totals.completed += r.completed;
    const s = segmentForCategory(r.category);
    const a = seg.get(s) || { registered: 0, paid: 0, booked: 0, completed: 0 };
    a.registered += r.registered; a.paid += r.paid; a.booked += r.booked; a.completed += r.completed;
    seg.set(s, a);
    const b = src.get(r.source || 'web') || { registered: 0, paid: 0, booked: 0 };
    b.registered += r.registered; b.paid += r.paid; b.booked += r.booked;
    src.set(r.source || 'web', b);
  }
  return {
    days, totals,
    bySegment: [...seg.entries()].map(([segment, v]) => ({ segment, ...v })).sort((x, y) => y.registered - x.registered),
    bySource: [...src.entries()].map(([source, v]) => ({ source, ...v })).sort((x, y) => y.registered - x.registered),
  };
}

export async function conversions(days: number): Promise<Read<ConversionReport>> {
  const d = [7, 28, 90].includes(days) ? days : 28;
  return readOr('consultation requests', async () => {
    const r = rows(await db.execute(sql`
      SELECT category, source,
             COUNT(*)::int AS registered,
             COUNT(paid_at)::int AS paid,
             COUNT(booking_requested_at)::int AS booked,
             COUNT(assigned_at)::int AS assigned,
             COUNT(call_completed_at)::int AS completed
        FROM samarth_applications
       WHERE created_at >= NOW() - (${d} * INTERVAL '1 day') AND archived = false
       GROUP BY category, source`));
    return conversionReport(r.map((x) => ({ category: str(x.category), source: str(x.source), registered: num(x.registered) || 0, paid: num(x.paid) || 0, booked: num(x.booked) || 0, assigned: num(x.assigned) || 0, completed: num(x.completed) || 0 })), d);
  });
}

// -------------------------------------------------------------------------------------------------
// 3. SEARCH DATA (pasted exports)
// -------------------------------------------------------------------------------------------------

export type ImportKind = 'queries' | 'pages' | 'countries' | 'devices';
export interface SearchRow { key: string; clicks: number; impressions: number; ctr: number; position: number }

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const numberOf = (v: string): number => {
  const s = String(v || '').replace(/[,\s]/g, '');
  if (/%$/.test(s)) return (Number(s.slice(0, -1)) || 0) / 100;
  return Number(s) || 0;
};

/**
 * PURE. A Search Console or webmaster-tool export as rows. The key column decides the kind:
 * queries, pages, countries or devices. Comma, semicolon or tab separated; quoted fields allowed.
 */
export function parseSearchCsv(text: string): { ok: true; kind: ImportKind; rows: SearchRow[] } | { ok: false; error: string } {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { ok: false, error: 'Paste the whole export, including its header row.' };
  const sep = lines[0].includes('\t') ? '\t' : (lines[0].split(';').length > lines[0].split(',').length ? ';' : ',');
  const head = splitCsvLine(lines[0], sep).map((h) => h.toLowerCase());
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const keyCol = col(/quer|keyword|search term|page|url|countr|device/);
  const clicks = col(/click/), impr = col(/impression/), ctr = col(/ctr|click.?through/), pos = col(/position|rank/);
  if (keyCol < 0 || clicks < 0 || impr < 0) return { ok: false, error: 'The header must name a query, page, country or device column, and clicks and impressions columns.' };
  const h = head[keyCol];
  const kind: ImportKind = /page|url/.test(h) ? 'pages' : /countr/.test(h) ? 'countries' : /device/.test(h) ? 'devices' : 'queries';
  const out: SearchRow[] = [];
  for (const line of lines.slice(1, 5001)) {
    const c = splitCsvLine(line, sep);
    const key = (c[keyCol] || '').slice(0, 300);
    if (!key) continue;
    const cl = numberOf(c[clicks]), im = numberOf(c[impr]);
    out.push({ key, clicks: cl, impressions: im, ctr: ctr >= 0 ? numberOf(c[ctr]) : (im ? cl / im : 0), position: pos >= 0 ? numberOf(c[pos]) : 0 });
  }
  if (!out.length) return { ok: false, error: 'No data rows were found under the header.' };
  return { ok: true, kind, rows: out };
}

export interface SearchRollup {
  totals: { clicks: number; impressions: number };
  brand: { clicks: number; impressions: number };
  nonBrand: { clicks: number; impressions: number };
  bySegment: { segment: string; clicks: number; impressions: number }[];
  byCluster: { cluster: string; clicks: number; impressions: number }[];
  /** High impressions, low CTR: the pages or queries whose titles and descriptions to improve first. */
  opportunities: SearchRow[];
}

/** PURE. Brand and non-brand, segment and cluster totals, and click-through opportunities. */
export function rollupSearch(kind: ImportKind, data: SearchRow[]): SearchRollup {
  const totals = { clicks: 0, impressions: 0 }, brand = { clicks: 0, impressions: 0 }, nonBrand = { clicks: 0, impressions: 0 };
  const seg = new Map<string, { clicks: number; impressions: number }>(), clu = new Map<string, { clicks: number; impressions: number }>();
  const add = (m: Map<string, { clicks: number; impressions: number }>, k: string, r: SearchRow) => { const a = m.get(k) || { clicks: 0, impressions: 0 }; a.clicks += r.clicks; a.impressions += r.impressions; m.set(k, a); };
  for (const r of data) {
    totals.clicks += r.clicks; totals.impressions += r.impressions;
    if (kind === 'queries') {
      const b = isBrandQuery(r.key) ? brand : nonBrand;
      b.clicks += r.clicks; b.impressions += r.impressions;
      const c = clusterForQuery(r.key);
      add(clu, c ? c.name : 'Unmapped', r);
      add(seg, c ? c.segment : 'unmapped', r);
    } else if (kind === 'pages') {
      let path = r.key;
      try { path = new URL(r.key).pathname; } catch { /* already a path */ }
      add(seg, segmentForPath(path), r);
    }
  }
  const avgCtr = totals.impressions ? totals.clicks / totals.impressions : 0;
  const opportunities = data.filter((r) => r.impressions >= 50 && r.ctr < Math.max(avgCtr * 0.6, 0.005)).sort((a, b) => b.impressions - a.impressions).slice(0, 15);
  const list = (m: Map<string, { clicks: number; impressions: number }>) => [...m.entries()].map(([k, v]) => ({ k, ...v })).sort((a, b) => b.impressions - a.impressions);
  return {
    totals, brand, nonBrand,
    bySegment: list(seg).map(({ k, ...v }) => ({ segment: k, ...v })),
    byCluster: list(clu).map(({ k, ...v }) => ({ cluster: k, ...v })),
    opportunities,
  };
}

export interface SearchImport { id: string; source: string; kind: ImportKind; period: string; rows: SearchRow[]; rowCount: number; importedName: string; createdAt: string }

export async function saveSearchImport(source: string, period: string, text: string, who: { id: string | null; name: string }): Promise<Write<{ kind: ImportKind; count: number }>> {
  const src = ['search_console', 'webmaster', 'other'].includes(source) ? source : 'other';
  const label = String(period || '').trim().slice(0, 100);
  if (!label) return { ok: false, error: 'Say which period the export covers, for example "Last 28 days to 10 Nov 2026".' };
  const parsed = parseSearchCsv(text);
  if (!parsed.ok) return parsed;
  try {
    await db.execute(sql`
      INSERT INTO samarth_search_imports (source, kind, period_label, data, row_count, imported_by, imported_name)
      VALUES (${src}, ${parsed.kind}, ${label}, ${JSON.stringify(parsed.rows.slice(0, 2000))}::jsonb, ${parsed.rows.length}, ${who.id}, ${who.name.slice(0, 200)})`);
    return { ok: true, kind: parsed.kind, count: parsed.rows.length };
  } catch (e: any) {
    if (missing(e)) return { ok: false, error: SAMARTH_NOT_SET_UP };
    console.error('[samarth/discovery] import failed:', why(e));
    return { ok: false, error: 'The import could not be saved. Nothing was stored. Try again.' };
  }
}

/** The latest import of each kind. */
export async function latestSearchImports(): Promise<Read<SearchImport[]>> {
  return readOr('imported search data', async () => {
    const r = rows(await db.execute(sql`
      SELECT DISTINCT ON (kind) id, source, kind, period_label, data, row_count, imported_name, created_at
        FROM samarth_search_imports ORDER BY kind, created_at DESC`));
    return r.map((x) => {
      let data = x.data;
      if (typeof data === 'string') { try { data = JSON.parse(data); } catch { data = []; } }
      return { id: str(x.id), source: str(x.source), kind: str(x.kind) as ImportKind, period: str(x.period_label), rows: Array.isArray(data) ? data : [], rowCount: num(x.row_count) || 0, importedName: str(x.imported_name), createdAt: x.created_at ? new Date(x.created_at).toISOString() : '' };
    });
  });
}

// -------------------------------------------------------------------------------------------------
// 4. AI VISIBILITY CHECKS (GEO)
// -------------------------------------------------------------------------------------------------

export type Accuracy = 'accurate' | 'partly' | 'inaccurate' | 'not_mentioned';
export const ACCURACY: readonly { value: Accuracy; label: string }[] = [
  { value: 'accurate', label: 'Mentioned, and accurate' },
  { value: 'partly', label: 'Mentioned, partly accurate' },
  { value: 'inaccurate', label: 'Mentioned, inaccurate' },
  { value: 'not_mentioned', label: 'Not mentioned' },
];

export interface GeoCheck { id: string; checkedOn: string; platform: string; query: string; segment: string; mentioned: boolean; cited: boolean; citedUrl: string; accuracy: Accuracy; othersNamed: string; notes: string; recordedName: string }

export async function listGeoChecks(limit = 300): Promise<Read<GeoCheck[]>> {
  return readOr('AI-visibility checks', async () => rows(await db.execute(sql`
    SELECT * FROM samarth_geo_checks ORDER BY checked_on DESC, created_at DESC LIMIT ${Math.min(Math.max(limit, 1), 1000)}`)).map((x) => ({
    id: str(x.id), checkedOn: x.checked_on ? String(x.checked_on instanceof Date ? x.checked_on.toISOString() : x.checked_on).slice(0, 10) : '',
    platform: str(x.platform), query: str(x.query), segment: str(x.segment), mentioned: !!x.mentioned, cited: !!x.cited, citedUrl: str(x.cited_url),
    accuracy: (ACCURACY.some((a) => a.value === x.accuracy) ? x.accuracy : 'not_mentioned') as Accuracy, othersNamed: str(x.others_named), notes: str(x.notes), recordedName: str(x.recorded_name),
  })));
}

export interface GeoInput { checkedOn: string; platform: string; query: string; segment: string; accuracy: string; cited: boolean; citedUrl: string; othersNamed: string; notes: string }

export function geoProblems(i: GeoInput): string[] {
  const p: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.checkedOn)) p.push('Give the date the check was made.');
  if (i.platform.trim().length < 2) p.push('Name the AI platform that was asked.');
  if (i.query.trim().length < 5) p.push('Record the exact question that was asked.');
  if (!ACCURACY.some((a) => a.value === i.accuracy)) p.push('Choose what the answer said about SAMARTH.');
  if (i.cited && !/^https?:\/\//.test(i.citedUrl.trim())) p.push('If the answer cited the website, paste the cited address.');
  return p;
}

export async function addGeoCheck(i: GeoInput, who: { id: string | null; name: string }): Promise<Write> {
  const problems = geoProblems(i);
  if (problems.length) return { ok: false, error: problems.join(' ') };
  try {
    await db.execute(sql`
      INSERT INTO samarth_geo_checks (checked_on, platform, query, segment, mentioned, cited, cited_url, accuracy, others_named, notes, recorded_by, recorded_name)
      VALUES (${i.checkedOn}::date, ${i.platform.trim().slice(0, 100)}, ${i.query.trim().slice(0, 500)}, ${i.segment.slice(0, 40) || null},
              ${i.accuracy !== 'not_mentioned'}, ${!!i.cited}, ${i.cited ? i.citedUrl.trim().slice(0, 500) : null}, ${i.accuracy},
              ${i.othersNamed.trim().slice(0, 500) || null}, ${i.notes.trim().slice(0, 2000) || null}, ${who.id}, ${who.name.slice(0, 200)})`);
    return { ok: true };
  } catch (e: any) {
    if (missing(e)) return { ok: false, error: SAMARTH_NOT_SET_UP };
    console.error('[samarth/discovery] geo check failed:', why(e));
    return { ok: false, error: 'The check could not be saved. Try again.' };
  }
}

export interface GeoSummary { checks: number; platforms: number; mentionedShare: number; citedShare: number; inaccurate: number; byPlatform: { platform: string; checks: number; mentioned: number; cited: number }[]; citedPages: Tally; weakSegments: { segment: string; checks: number; mentioned: number }[] }

/** PURE. A sample summary, never presented as complete coverage. */
export function geoSummary(list: GeoCheck[]): GeoSummary {
  const plat = new Map<string, { checks: number; mentioned: number; cited: number }>();
  const pages = new Map<string, number>();
  const seg = new Map<string, { checks: number; mentioned: number }>();
  let mentioned = 0, cited = 0, inaccurate = 0;
  for (const c of list) {
    const p = plat.get(c.platform) || { checks: 0, mentioned: 0, cited: 0 };
    p.checks++; if (c.mentioned) p.mentioned++; if (c.cited) p.cited++;
    plat.set(c.platform, p);
    if (c.mentioned) mentioned++;
    if (c.cited) { cited++; if (c.citedUrl) { let path = c.citedUrl; try { path = new URL(c.citedUrl).pathname; } catch { /* keep */ } bump(pages, path, 1); } }
    if (c.accuracy === 'inaccurate' || c.accuracy === 'partly') inaccurate++;
    const s = seg.get(c.segment || 'all') || { checks: 0, mentioned: 0 };
    s.checks++; if (c.mentioned) s.mentioned++;
    seg.set(c.segment || 'all', s);
  }
  const n = list.length || 1;
  return {
    checks: list.length, platforms: plat.size, mentionedShare: list.length ? mentioned / n : 0, citedShare: list.length ? cited / n : 0, inaccurate,
    byPlatform: [...plat.entries()].map(([platform, v]) => ({ platform, ...v })).sort((a, b) => b.checks - a.checks),
    citedPages: tally(pages),
    weakSegments: [...seg.entries()].map(([segment, v]) => ({ segment, ...v })).filter((s) => s.checks >= 2 && s.mentioned / s.checks < 0.25).sort((a, b) => b.checks - a.checks),
  };
}

export type { Channel };
