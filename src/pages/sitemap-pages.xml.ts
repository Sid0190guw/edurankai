import type { APIRoute } from 'astro';
import { db } from '@/lib/db';
import { fixedEntries, insightEntries, teamEntries, urlsetXml, xmlResponse } from '@/lib/sitemap';

export const GET: APIRoute = async () => {
  const [teams, insights] = await Promise.all([teamEntries(db), insightEntries(db)]);
  return xmlResponse(urlsetXml([...fixedEntries(), ...teams.entries, ...insights]), teams.complete);
};
