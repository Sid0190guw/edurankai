// A visitor's approximate location, read from the request headers the hosting edge already attaches
// (x-vercel-ip-*), instead of a lookup call per page view.
//
// /api/track used to send every visitor's IP address, over plain http, to an outside geolocation
// service and wait up to two seconds for the answer, on every page view. That was two seconds of
// function time per view, a third party receiving every visitor's address, and the same answer the
// edge has already put on the request for free. Absent headers (local dev, another host) give
// nulls, which every reader of analytics_pageviews already handles.
//
// Country is stored as its English name, as before, so existing rows and new rows group together.
// Region is the subdivision code the edge provides (for example "KA"), and there is no ISP.

export interface RequestGeo {
  country: string | null;
  region: string | null;
  city: string | null;
  lat: number | null;
  lon: number | null;
}

function decode(v: string | null): string | null {
  if (!v) return null;
  let out = v;
  try { out = decodeURIComponent(v); } catch { /* keep the raw value */ }
  out = out.trim().slice(0, 120);
  return out || null;
}

function coord(v: string | null, limit: number): number | null {
  if (v == null || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

let regionNames: Intl.DisplayNames | null | undefined;
function countryName(code: string): string {
  if (regionNames === undefined) {
    try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch { regionNames = null; }
  }
  try { return regionNames?.of(code) || code; } catch { return code; }
}

export function geoFromHeaders(headers: Headers): RequestGeo {
  const code = (headers.get('x-vercel-ip-country') || '').trim().toUpperCase();
  return {
    country: /^[A-Z]{2}$/.test(code) ? countryName(code) : null,
    region: decode(headers.get('x-vercel-ip-country-region')),
    city: decode(headers.get('x-vercel-ip-city')),
    lat: coord(headers.get('x-vercel-ip-latitude'), 90),
    lon: coord(headers.get('x-vercel-ip-longitude'), 180),
  };
}
