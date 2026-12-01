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
  staffToken: { limit: 20, windowSec: 3600 },
  unsubscribe: { limit: 30, windowSec: 600 }, // e-mail unsubscribe page, per client // staff invite / password links (page views + submits), per client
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
 * Client address from proxy headers. Render runs behind Cloudflare, which sets CF-Connecting-IP /
 * True-Client-IP itself (a visitor cannot fake them through Cloudflare); X-Forwarded-For is the fallback.
 */
export function clientAddress(get: (name: string) => string | null): string {
  const first = (v: string | null) => v?.split(",")[0]?.trim() || "";
  return (
    first(get("cf-connecting-ip")) ||
    first(get("true-client-ip")) ||
    first(get("x-real-ip")) ||
    first(get("x-forwarded-for")) ||
    "unknown"
  ).slice(0, 64);
}
