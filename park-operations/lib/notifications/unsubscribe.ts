// Unsubscribe link for advertising e-mails (UWG §7(3): every such e-mail must offer an easy objection).
// The link carries the customer id + an HMAC (secret AUTH_SECRET), so nothing is stored and it cannot be
// guessed for other customers. Pure, unit-tested.
import { createHmac, timingSafeEqual } from "node:crypto";

const mac = (id: string, secret: string) => createHmac("sha256", `unsubscribe|${secret}`).update(id).digest("base64url").slice(0, 32);

export function unsubscribeToken(customerId: string, secret: string): string {
  return `${customerId}.${mac(customerId, secret)}`;
}

/** Customer id, or null for a wrong / tampered token. */
export function readUnsubscribeToken(token: string, secret: string | undefined): string | null {
  if (!secret) return null;
  const m = /^([a-z0-9]{10,40})\.([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m) return null;
  const a = Buffer.from(m[2]);
  const b = Buffer.from(mac(m[1], secret));
  return a.length === b.length && timingSafeEqual(a, b) ? m[1] : null;
}

export const unsubscribeUrl = (baseUrl: string, customerId: string, secret: string) =>
  `${baseUrl.replace(/\/+$/, "")}/unsubscribe/${unsubscribeToken(customerId, secret)}`;

/** Review e-mail due? `delayHours` after the check-out, at most 7 days later (then it is not sent any more). */
export function reviewDue(checkedOutAt: Date, delayHours: number, now: Date): boolean {
  const due = checkedOutAt.getTime() + delayHours * 3_600_000;
  return now.getTime() >= due && now.getTime() - due <= 7 * 86_400_000;
}
