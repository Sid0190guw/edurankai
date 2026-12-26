// src/lib/meet-ice.ts — which servers a meeting's browsers use to find a route to each other.
//
// A call between two browsers needs each to learn its own public address (STUN, free and stateless)
// and, on networks that block direct traffic between devices — many offices, some mobile carriers,
// strict hotel and campus Wi-Fi — a relay that carries the media itself (TURN). Without a relay those
// participants see each other in the roster and never get a picture. That is the honest limit of a
// call with no relay, and the room page says so when it happens rather than showing a frozen tile.
//
// A relay is an OPTIONAL, OWNER-CONFIGURED CONNECTOR (the sovereignty rule: core capability first-
// party, external services only as connectors). Nothing is bought or switched on by this file. The
// owner can run a relay of their own or point at any hosted one, through these variables:
//
//   MEET_STUN_URLS        address-discovery servers, comma or space separated. Default: one public one.
//   MEET_TURN_URLS        relay servers (turn: or turns: addresses). Absent: no relay, direct only.
//   MEET_TURN_SECRET      the relay's shared secret, for short-lived per-person credentials (the
//                         standard "REST" scheme most relay servers support). Preferred.
//   MEET_TURN_USERNAME    or a fixed username and credential, for a hosted relay that issues those.
//   MEET_TURN_CREDENTIAL
//
// Relay credentials go only to SIGNED-IN callers. The public classroom demo gets address discovery
// only: a relay credential handed to anyone who opens a page is a free relay for the whole internet,
// paid for by the owner.

import { createHash, createHmac } from 'node:crypto';

export interface IceServer { urls: string[]; username?: string; credential?: string }
export interface IceConfig {
  iceServers: IceServer[];
  /** True when a relay is configured AND credentials were issued to this caller. */
  relay: boolean;
  /** Why there is no relay, when there is none. For the room page's hint and for diagnostics. */
  reason?: 'not-configured' | 'no-credentials' | 'signed-out';
  /** When short-lived relay credentials stop working (ms since epoch). */
  expiresAt?: number;
}

export interface IceEnv {
  MEET_STUN_URLS?: string;
  MEET_TURN_URLS?: string;
  MEET_TURN_SECRET?: string;
  MEET_TURN_USERNAME?: string;
  MEET_TURN_CREDENTIAL?: string;
}

export const DEFAULT_STUN = ['stun:stun.l.google.com:19302'];
export const DEFAULT_TTL_SECONDS = 12 * 3600;

/** A list of ICE addresses from one variable. Only the given schemes, no spaces, at most eight. */
export function parseIceUrls(raw: unknown, schemes: readonly string[]): string[] {
  const out: string[] = [];
  for (const part of String(raw ?? '').split(/[\s,]+/)) {
    const u = part.trim();
    if (!u || u.length > 200) continue;
    const m = /^([a-z]+):[^\s]+$/.exec(u);
    if (!m || !schemes.includes(m[1])) continue;
    if (!out.includes(u)) out.push(u);
    if (out.length >= 8) break;
  }
  return out;
}

/**
 * The servers for one caller. Pure: everything it depends on is passed in.
 *
 * The secret scheme: username = "<expiry unix seconds>:<tag>", credential = base64(HMAC-SHA1(secret,
 * username)). The relay recomputes the same HMAC and refuses the pair after the expiry. The tag is a
 * hash of the user id, so the relay's logs do not carry the id itself.
 */
export function iceConfig(input: { env: IceEnv; userId?: string | null; nowMs: number; ttlSeconds?: number }): IceConfig {
  const env = input.env || {};
  const stun = parseIceUrls(env.MEET_STUN_URLS, ['stun', 'stuns']);
  const iceServers: IceServer[] = [{ urls: stun.length ? stun : DEFAULT_STUN.slice() }];

  const turn = parseIceUrls(env.MEET_TURN_URLS, ['turn', 'turns']);
  if (!turn.length) return { iceServers, relay: false, reason: 'not-configured' };

  const userId = input.userId == null ? '' : String(input.userId).trim();
  if (!userId) return { iceServers, relay: false, reason: 'signed-out' };

  const secret = String(env.MEET_TURN_SECRET ?? '');
  if (secret.trim()) {
    const ttl = Math.max(60, Math.min(7 * 86400, Math.floor(Number(input.ttlSeconds) || DEFAULT_TTL_SECONDS)));
    const expiry = Math.floor(input.nowMs / 1000) + ttl;
    const tag = createHash('sha256').update('meet:' + userId).digest('hex').slice(0, 16);
    const username = expiry + ':' + tag;
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    iceServers.push({ urls: turn, username, credential });
    return { iceServers, relay: true, expiresAt: expiry * 1000 };
  }

  const user = String(env.MEET_TURN_USERNAME ?? '').trim();
  const cred = String(env.MEET_TURN_CREDENTIAL ?? '');
  if (user && cred.trim()) {
    iceServers.push({ urls: turn, username: user, credential: cred });
    return { iceServers, relay: true };
  }
  return { iceServers, relay: false, reason: 'no-credentials' };
}
