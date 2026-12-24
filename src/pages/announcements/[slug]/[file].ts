// /announcements/<slug>/<file>: the machine-readable forms of an official record.
//   record-v<n>.txt  the canonical text of version n, byte for byte what its published SHA-256 is
//                    computed over (src/lib/public-announcements.ts, canonicalRecord)
//   record.json      identifier, versions, hashes, addresses and citation
//   cite.bib         a BibTeX entry for the current version
// A version whose text is no longer published answers 410 Gone. A slug the record used to have
// redirects to the same file at the record's current address.
// Static: the same bytes for every visitor, cached at the edge (src/lib/edge-cache.ts).
import type { APIRoute } from 'astro';
import { announcementBySlug, citationBibtex } from '@/lib/public-announcements';
import { recordJson, versionRecord, announcementByFormerSlug } from '@/lib/publication-records';

const NOT_FOUND = () => new Response('Not found\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
const GONE = (id: string, n: number, sha: string) => new Response(
  'The text of version ' + n + ' of ' + id + ' is no longer published.\nIts SHA-256 was ' + sha + '. A copy kept elsewhere can still be checked against it.\n',
  { status: 410, headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
);

export const GET: APIRoute = ({ params }) => {
  const file = String(params.file || '');
  const a = announcementBySlug(params.slug);
  if (!a) {
    const moved = announcementByFormerSlug(params.slug);
    if (moved && /^(record-v[1-9][0-9]{0,3}\.txt|record\.json|cite\.bib)$/.test(file)) {
      return new Response(null, { status: 301, headers: { Location: '/announcements/' + moved.slug + '/' + file } });
    }
    return NOT_FOUND();
  }

  const m = /^record-v([1-9][0-9]{0,3})\.txt$/.exec(file);
  if (m) {
    const gone = a.versions.find((x) => x.version === Number(m[1]) && x.unpublished);
    if (gone) return GONE(a.id, gone.version, gone.sha256);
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
