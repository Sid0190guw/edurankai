// Where a visit came from, from the Referer header the browser sent (or a utm_source when the
// referrer was stripped). Used by /admin/samarth/discovery. PURE.
//
// The host lists below are data for matching, not copy: they are never rendered as text on any
// public page. AI answer engines and search engines are separated because they are measured
// separately (spec: SEO, GEO and commercial outcomes shown apart).
//
// LIMITS, STATED ON THE DASHBOARD TOO: an AI overview shown inside a search results page sends the
// search engine's referrer, so it counts as search; a visit with no referrer and no utm_source
// counts as direct, which includes some AI and app traffic. These are floors, not totals.

export type Channel = 'search' | 'ai' | 'social' | 'referral' | 'internal' | 'direct' | 'email';

const AI_HOSTS = ['chatgpt.com', 'chat.openai.com', 'perplexity.ai', 'copilot.microsoft.com', 'gemini.google.com', 'bard.google.com', 'claude.ai', 'you.com', 'phind.com', 'poe.com', 'meta.ai', 'chat.deepseek.com', 'grok.com', 'chat.mistral.ai'];
const SEARCH_HOSTS = ['google.', 'bing.com', 'duckduckgo.com', 'search.yahoo.', 'yahoo.com', 'yandex.', 'ecosia.org', 'baidu.com', 'search.brave.com', 'naver.com', 'startpage.com', 'qwant.com', 'seznam.cz', 'sogou.com'];
const SOCIAL_HOSTS = ['linkedin.com', 'lnkd.in', 'x.com', 'twitter.com', 't.co', 'facebook.com', 'fb.com', 'm.facebook.com', 'l.facebook.com', 'instagram.com', 'youtube.com', 'reddit.com', 'whatsapp.com', 'wa.me', 'web.whatsapp.com', 't.me', 'telegram.org', 'threads.net', 'pinterest.com', 'quora.com'];
const EMAIL_HOSTS = ['mail.google.com', 'outlook.live.com', 'outlook.office.com', 'mail.yahoo.com', 'mail.zoho.com'];
const OWN_HOSTS = ['edurankai.in', 'www.edurankai.in'];

const matches = (host: string, list: readonly string[]) => list.some((h) => (h.endsWith('.') ? host.startsWith(h) || host.includes('.' + h) : host === h || host.endsWith('.' + h)));

/** The host of a referrer URL, lower-cased, without "www."; or a utm value as "utm:<source>". */
export function referrerHost(referrer: unknown): string {
  const r = String(referrer || '').trim();
  if (!r) return '';
  if (r.startsWith('utm:')) return r.toLowerCase();
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/:?#]+)/i.exec(r);
  return m ? m[1].toLowerCase().replace(/^www\./, '') : '';
}

export function classifyReferrer(referrer: unknown): { channel: Channel; source: string } {
  const host = referrerHost(referrer);
  if (!host) return { channel: 'direct', source: '' };
  if (host.startsWith('utm:')) {
    const src = host.slice(4);
    if (matches(src, AI_HOSTS) || /chatgpt|perplexity|copilot|gemini|claude/.test(src)) return { channel: 'ai', source: src };
    if (matches(src, SEARCH_HOSTS)) return { channel: 'search', source: src };
    if (matches(src, SOCIAL_HOSTS) || /linkedin|facebook|instagram|twitter|whatsapp/.test(src)) return { channel: 'social', source: src };
    if (/mail|newsletter/.test(src)) return { channel: 'email', source: src };
    return { channel: 'referral', source: src };
  }
  if (matches(host, OWN_HOSTS)) return { channel: 'internal', source: host };
  if (matches(host, AI_HOSTS)) return { channel: 'ai', source: host };
  if (matches(host, EMAIL_HOSTS)) return { channel: 'email', source: host };
  if (matches(host, SEARCH_HOSTS)) return { channel: 'search', source: host };
  if (matches(host, SOCIAL_HOSTS)) return { channel: 'social', source: host };
  return { channel: 'referral', source: host };
}

export const CHANNEL_LABELS: Readonly<Record<Channel, string>> = {
  search: 'Search engines', ai: 'AI answer engines', social: 'Social media', referral: 'Other websites',
  internal: 'Within this site', direct: 'Direct or unknown', email: 'Email',
};

/** What an applicant told us when asked how they found SAMARTH (stored as source = "web:<value>"). */
export const DISCOVERY_ANSWERS: readonly { value: string; label: string }[] = [
  { value: 'search', label: 'A search engine' },
  { value: 'ai', label: 'An AI assistant or AI search' },
  { value: 'social', label: 'Social media' },
  { value: 'referral', label: 'Someone recommended SAMARTH' },
  { value: 'event', label: 'An event or competition' },
  { value: 'edurankai', label: 'Elsewhere on the EduRankAI site' },
  { value: 'other', label: 'Somewhere else' },
];

export function discoverySourceValue(answer: unknown): string {
  const v = String(answer || '');
  return DISCOVERY_ANSWERS.some((d) => d.value === v) ? 'web:' + v : 'web';
}

export function discoveryLabel(source: unknown): string {
  const s = String(source || '');
  if (!s.startsWith('web:')) return s === 'web' ? 'Website (not stated)' : s;
  const hit = DISCOVERY_ANSWERS.find((d) => 'web:' + d.value === s);
  return hit ? 'Website, found through: ' + hit.label.toLowerCase() : s;
}
