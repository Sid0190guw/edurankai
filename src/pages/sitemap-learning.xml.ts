import type { APIRoute } from 'astro';
import { db } from '@/lib/db';
import { learningEntries, urlsetXml, xmlResponse } from '@/lib/sitemap';

export const GET: APIRoute = async () => {
  const learning = await learningEntries(db);
  return xmlResponse(urlsetXml(learning.entries), learning.complete);
};
