import type { APIRoute } from 'astro';
import { db } from '@/lib/db';
import { jobEntries, urlsetXml, xmlResponse } from '@/lib/sitemap';

export const GET: APIRoute = async () => {
  const jobs = await jobEntries(db);
  return xmlResponse(urlsetXml(jobs.entries), jobs.complete);
};
