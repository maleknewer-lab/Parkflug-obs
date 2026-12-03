// Pure rate-limit rules (no database): which limits exist and how a request maps to a counter row.
// Fixed windows: simple, one row per window, good enough to stop guessing codes and coupons.
import { createHash } from "node:crypto";

export type RateRule = { limit: number; windowSec: number };

// Real customers stay far below these numbers; a script trying many codes or coupons does not.
export const RATE_RULES = {
  manageView: { limit: 30, windowSec: 600 }, // /book/<slug>/manage/<code> and /manage/<code>, per client
  codePage: { limit: 60, windowSec: 600 }, // booked + pay pages, per client
  cancelClient: { limit: 10, windowSec: 3600 }, // cancel attempts, per client
  cancelCode: { limit: 5, windowSec: 3600 }, // cancel attempts, per booking code (wrong e-mail guesses)
  coupon: { limit: 30, windowSec: 600 }, // price checks WITH a coupon code, per client
  checkout: { limit: 20, windowSec: 3600 }, // booking submits, per client
  staffToken: { limit: 20, windowSec: 3600 }, // staff invite / password links (page views + submits), per client
  unsubscribe: { limit: 30, windowSec: 600 }, // e-mail unsubscribe page, per client
  // Staff login (S1): only FAILED attempts are counted. While a limit is reached, every attempt is refused
  // without checking the password (also the right one), until the 15-minute window ends.
  loginClient: { limit: 20, windowSec: 900 }, // failed logins per client (a shared office tablet stays far below)
  loginEmail: { limit: 10, windowSec: 900 }, // failed logins per e-mail address (guessing one account's password)
} as const satisfies Record<string, RateRule>;

export type RateRuleName = keyof typeof RATE_RULES;

/** The subject (IP or code) is only stored as a hash. */
export function hashSubject(subject: string, salt = ""): string {
  return createHash("sha256").update(`${salt}|${subject}`).digest("base64url").slice(0, 22);
}

export function bucketFor(rule: RateRuleName, subjectHash: string, now: Date, r: RateRule = RATE_RULES[rule]) {
  const index = Math.floor(now.getTime() / (r.windowSec * 1000));
  return {
    key: `${rule}:${subjectHash}:${index}`,
    expiresAt: new Date((index + 1) * r.windowSec * 1000),
  };
}

export const withinLimit = (count: number, r: RateRule) => count <= r.limit;

/**
 * How the client address is read (S2, docs/test-plan.md). A visitor can send ANY header, so only a value
 * that our own proxy writes may be trusted:
 * - `CLIENT_IP_HEADER` set (e.g. `cf-connecting-ip` behind Cloudflare, `x-real-ip` behind an nginx that
 *   overwrites it): only that header is read; all others are ignored.
 * - otherwise `X-Forwarded-For`: proxies APPEND to it, so the entries on the right are written by our
 *   proxies and the left ones may be forged. `TRUSTED_PROXY_HOPS` (default 1) = how many of our proxies
 *   append; the client is the entry that many places from the right.
 * Admin check of the result on a server: GET /api/security/client-address.
 */
export type ClientAddressConfig = { header: string | null; hops: number };

export function clientAddressConfig(env: Record<string, string | undefined>): ClientAddressConfig {
  const raw = env.CLIENT_IP_HEADER?.trim().toLowerCase() ?? "";
  const header = /^[a-z0-9-]{1,64}$/.test(raw) ? raw : null;
  const n = Number(env.TRUSTED_PROXY_HOPS);
  const hops = Number.isInteger(n) && n >= 1 && n <= 5 ? n : 1;
  return { header, hops };
}

const clean = (v: string | undefined | null) => (v ?? "").trim().slice(0, 64);

export function clientAddress(get: (name: string) => string | null, cfg: ClientAddressConfig = { header: null, hops: 1 }): string {
  if (cfg.header) {
    // A proxy that overwrites the header writes one value; a list means something else wrote it → take the last
    const parts = (get(cfg.header) ?? "").split(",").map((p) => p.trim()).filter(Boolean);
    return clean(parts.at(-1)) || "unknown";
  }
  const chain = (get("x-forwarded-for") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  if (chain.length === 0) return "unknown";
  return clean(chain[Math.max(0, chain.length - cfg.hops)]) || "unknown";
}
