import type { APIRoute } from 'astro';
import { SITEMAP_FILES, sitemapIndexXml, xmlResponse } from '@/lib/sitemap';

// The index. No database read, so the address search engines were given always answers.
export const GET: APIRoute = () => xmlResponse(sitemapIndexXml(SITEMAP_FILES.map((path) => ({ path }))));
