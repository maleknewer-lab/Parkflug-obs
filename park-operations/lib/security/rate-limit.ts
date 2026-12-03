// Database-backed rate limiting (table RateLimit). Fails OPEN: if the counter cannot be written, the
// request is allowed and the error is logged — a database hiccup must not lock customers out.
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { bucketFor, clientAddress, clientAddressConfig, hashSubject, RATE_RULES, withinLimit, type RateRuleName } from "./rate-limit-rules";

// The salt only makes the stored hashes useless outside this system; it is not a secret key.
const SALT = process.env.RATE_LIMIT_SALT ?? "parkops-rl";

const ADDRESS_CONFIG = clientAddressConfig(process.env);

export async function currentClient(): Promise<string> {
  const h = await headers();
  return clientAddress((n) => h.get(n), ADDRESS_CONFIG);
}

/** Client address of a plain Request (route handlers, Auth.js authorize). */
export function clientOf(req: Request | undefined | null): string {
  return req ? clientAddress((n) => req.headers.get(n), ADDRESS_CONFIG) : "unknown";
}

export const clientAddressSetup = () => ADDRESS_CONFIG;

/** Counts one request for `subject` under `rule`. Returns false when the limit is exceeded. */
export async function hit(rule: RateRuleName, subject: string, now = new Date()): Promise<boolean> {
  const r = RATE_RULES[rule];
  const { key, expiresAt } = bucketFor(rule, hashSubject(subject, SALT), now, r);
  try {
    const row = await db.rateLimit.upsert({
      where: { key },
      create: { key, count: 1, expiresAt },
      update: { count: { increment: 1 } },
      select: { count: true },
    });
    const ok = withinLimit(row.count, r);
    if (!ok && row.count === r.limit + 1) console.warn(`[rate-limit] ${rule} limit reached`);
    return ok;
  } catch (e) {
    console.error("[rate-limit] counter failed, allowing request:", e);
    return true;
  }
}

/** True when `subject` has already used up `rule` in the current window (does not count). Fails open. */
export async function limitReached(rule: RateRuleName, subject: string, now = new Date()): Promise<boolean> {
  const r = RATE_RULES[rule];
  const { key } = bucketFor(rule, hashSubject(subject, SALT), now, r);
  try {
    const row = await db.rateLimit.findUnique({ where: { key }, select: { count: true } });
    return row !== null && row.count >= r.limit;
  } catch (e) {
    console.error("[rate-limit] counter check failed, allowing request:", e);
    return false;
  }
}

/** Counts one request from the current client. */
export async function hitClient(rule: RateRuleName): Promise<boolean> {
  return hit(rule, await currentClient());
}

/** Old counters are useless; called by the expire-unpaid cron. */
export async function purgeExpiredRateLimits(now = new Date()): Promise<number> {
  const r = await db.rateLimit.deleteMany({ where: { expiresAt: { lt: now } } });
  return r.count;
}

export const TOO_MANY = "Zu viele Anfragen. Bitte versuchen Sie es in einigen Minuten erneut.";
