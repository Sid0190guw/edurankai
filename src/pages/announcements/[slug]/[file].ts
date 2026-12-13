// /announcements/<slug>/<file>: the machine-readable forms of an official record.
//   record-v<n>.txt  the canonical text of version n, byte for byte what its published SHA-256 is
//                    computed over (src/lib/public-announcements.ts, canonicalRecord)
//   record.json      identifier, versions, hashes, addresses and citation
//   cite.bib         a BibTeX entry for the current version
// Static: the same bytes for every visitor, cached at the edge (src/lib/edge-cache.ts).
import type { APIRoute } from 'astro';
import { announcementBySlug, citationBibtex } from '@/lib/public-announcements';
import { recordJson, versionRecord } from '@/lib/publication-records';

const NOT_FOUND = () => new Response('Not found\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

export const GET: APIRoute = ({ params }) => {
  const a = announcementBySlug(params.slug);
  if (!a) return NOT_FOUND();
  const file = String(params.file || '');

  const m = /^record-v([1-9][0-9]{0,3})\.txt$/.exec(file);
  if (m) {
    const r = versionRecord(a, Number(m[1]));
    if (!r) return NOT_FOUND();
    return new Response(r.text, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'inline; filename="' + a.id + '-v' + r.version.version + '.txt"',
        'X-Content-SHA256': r.version.sha256,
      },
    });
  }
  if (file === 'record.json') {
    return new Response(JSON.stringify(recordJson(a), null, 2) + '\n', {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  if (file === 'cite.bib') {
    return new Response(citationBibtex(a) + '\n', {
      status: 200,
      headers: {
        'Content-Type': 'application/x-bibtex; charset=utf-8',
        'Content-Disposition': 'inline; filename="' + a.id + '.bib"',
      },
    });
  }
  return NOT_FOUND();
};
