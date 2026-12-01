// One-time links for staff (Phase 6.2): invitation (first password) and password reset by e-mail.
// The random token only lives in the link; the database stores its SHA-256. Pure, unit-tested.
import { createHash, randomBytes } from "node:crypto";
import { MIN_PASSWORD_LENGTH } from "@/lib/staff";

export type TokenPurpose = "invite" | "reset";

export const TOKEN_HOURS: Record<TokenPurpose, number> = { invite: 72, reset: 24 };

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newToken(purpose: TokenPurpose, now = new Date()): { token: string; tokenHash: string; expiresAt: Date } {
  const token = randomBytes(32).toString("base64url"); // 43 characters
  return { token, tokenHash: hashToken(token), expiresAt: new Date(now.getTime() + TOKEN_HOURS[purpose] * 3_600_000) };
}

/** Shape check before any database lookup. */
export const looksLikeToken = (t: string) => /^[A-Za-z0-9_-]{43}$/.test(t);

export type TokenState = "ok" | "used" | "expired" | "inactive";

export function tokenState(row: { usedAt: Date | null; expiresAt: Date; user: { active: boolean } }, now = new Date()): TokenState {
  if (row.usedAt) return "used";
  if (row.expiresAt.getTime() <= now.getTime()) return "expired";
  if (!row.user.active) return "inactive";
  return "ok";
}

export const TOKEN_STATE_TEXT: Record<Exclude<TokenState, "ok">, string> = {
  used: "Dieser Link wurde bereits benutzt. Bitte melden Sie sich mit Ihrem Passwort an oder bitten Sie den Admin um einen neuen Link.",
  expired: "Dieser Link ist abgelaufen. Bitte bitten Sie den Admin um einen neuen Link.",
  inactive: "Dieser Zugang ist deaktiviert.",
};

export function checkNewPassword(password: string, confirm: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Passwort: mindestens ${MIN_PASSWORD_LENGTH} Zeichen.`;
  if (password.length > 200) return "Passwort: höchstens 200 Zeichen.";
  if (password !== confirm) return "Die beiden Passwörter sind nicht gleich.";
  return null;
}

export const inviteLink = (baseUrl: string, token: string) => `${baseUrl.replace(/\/+$/, "")}/invite/${token}`;
