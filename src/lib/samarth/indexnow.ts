// IndexNow: tells participating search engines that SAMARTH pages were added or changed, so they are
// re-crawled sooner. The protocol needs no account, only a key file served at the site root, which
// proves the submitter controls the domain: public/c6b290b86c081c7d02636141eda1202e.txt holds exactly this key.
//
// SAMARTH pages are submitted when an administrator presses the button on /admin/samarth/discovery.
// Job pages that changed are submitted once a day (src/lib/search-submit.ts). Either way it sends
// public page addresses and nothing else.

export const INDEXNOW_KEY = 'c6b290b86c081c7d02636141eda1202e';
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';

/** The request body, built purely so it can be tested. Every URL must be on the same host. */
export function indexNowBody(origin: string, paths: string[]): { host: string; key: string; keyLocation: string; urlList: string[] } {
  const base = origin.replace(/\/+$/, '');
  const host = new URL(base).host;
  const urlList = Array.from(new Set(paths.filter((p) => p.startsWith('/')).map((p) => base + (p === '/' ? '' : p)))).slice(0, 10000);
  return { host, key: INDEXNOW_KEY, keyLocation: base + '/' + INDEXNOW_KEY + '.txt', urlList };
}

export async function submitIndexNow(origin: string, paths: string[]): Promise<{ ok: boolean; status: number; message: string }> {
  const body = indexNowBody(origin, paths);
  if (!body.urlList.length) return { ok: false, status: 0, message: 'There were no addresses to submit.' };
  try {
    const r = await fetch(INDEXNOW_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    // 200 and 202 both mean received. Neither means indexed: the engines decide that.
    if (r.status === 200 || r.status === 202) return { ok: true, status: r.status, message: body.urlList.length + ' addresses submitted. Search engines that take part in IndexNow decide when, and whether, to re-crawl them.' };
    return { ok: false, status: r.status, message: 'IndexNow answered ' + r.status + '. ' + (r.status === 403 ? 'The key file was not found at ' + body.keyLocation + '.' : r.status === 422 ? 'Some addresses do not belong to ' + body.host + '.' : 'Nothing was submitted.') };
  } catch (e: any) {
    return { ok: false, status: 0, message: 'IndexNow could not be reached (' + String(e?.message || e) + '). Nothing was submitted.' };
  }
}
