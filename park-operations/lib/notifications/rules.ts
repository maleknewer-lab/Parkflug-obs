// Pure rules for sending messages (Phase 6): who may receive a message, which sender is used and whether
// the SMTP variables exist. No I/O here — unit-tested in tests/notifications.test.ts.
import type { MessageChannel, MessageMode } from "@prisma/client";
import { formatMailbox } from "@/lib/brand/sender";

export const MESSAGE_MODE_LABEL: Record<MessageMode, string> = {
  OFF: "Aus – nichts wird gesendet",
  TEST: "Test – nur an die Testempfänger",
  LIVE: "Live – an alle Kunden",
};

/** Phone number in a comparable form: "+49 170 123" / "0049170123" / "0170 123" → "+49170123". */
export function normalizePhone(input: string): string {
  let v = input.replace(/[\s()\-/.]/g, "");
  if (v.startsWith("00")) v = `+${v.slice(2)}`;
  else if (v.startsWith("0")) v = `+49${v.slice(1)}`;
  return v;
}

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

export type TestRecipients = { emails: string[]; phones: string[] };

/** Splits the admin's test list (comma, semicolon or line separated) into e-mails and phone numbers. */
export function parseTestRecipients(input: string | null | undefined): TestRecipients {
  const emails: string[] = [];
  const phones: string[] = [];
  for (const raw of (input ?? "").split(/[,;\n\r]+/)) {
    const v = raw.trim();
    if (!v) continue;
    if (EMAIL.test(v)) emails.push(v.toLowerCase());
    else if (/^[0-9+()\-\s/.]{5,40}$/.test(v)) phones.push(normalizePhone(v));
  }
  return { emails: [...new Set(emails)], phones: [...new Set(phones)] };
}

/** Validates the admin input: returns the cleaned list (one entry per line) or an error. */
export function cleanTestRecipients(input: string): { ok: true; value: string | null } | { ok: false; error: string } {
  const parts = input.split(/[,;\n\r]+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length > 20) return { ok: false, error: "Testempfänger: höchstens 20 Einträge" };
  for (const p of parts) {
    if (!EMAIL.test(p) && !/^[0-9+()\-\s/.]{5,40}$/.test(p)) return { ok: false, error: `Testempfänger: „${p}“ ist keine E-Mail-Adresse oder Telefonnummer` };
  }
  return { ok: true, value: parts.length ? parts.join("\n") : null };
}

export type Delivery = { send: true; live: boolean } | { send: false; reason: string };

/**
 * May this message go out? OFF → never. TEST → only to the brand's test recipients. LIVE → to everyone,
 * but only when the server allows it (env MESSAGES_ALLOW_LIVE=1); otherwise LIVE behaves like TEST, so a
 * staging server can never write to real customers.
 */
export function deliveryDecision(args: {
  mode: MessageMode;
  allowLive: boolean;
  testRecipients: string | null | undefined;
  channel: MessageChannel;
  to: string | null | undefined;
}): Delivery {
  const to = (args.to ?? "").trim();
  if (!to) return { send: false, reason: "Kein Empfänger hinterlegt" };
  if (args.mode === "OFF") return { send: false, reason: "Versand für diese Marke ausgeschaltet" };
  if (args.mode === "LIVE" && args.allowLive) return { send: true, live: true };

  const list = parseTestRecipients(args.testRecipients);
  const listed = args.channel === "EMAIL" ? list.emails.includes(to.toLowerCase()) : list.phones.includes(normalizePhone(to));
  if (listed) return { send: true, live: false };
  return {
    send: false,
    reason: args.mode === "LIVE" ? "Server erlaubt keinen Live-Versand (MESSAGES_ALLOW_LIVE) – nur Testempfänger" : "Testmodus: Empfänger steht nicht in der Testliste",
  };
}

export const SMTP_VARS = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD"] as const;
export const SMTP_OPTIONAL_VARS = ["SMTP_FROM", "MESSAGES_ALLOW_LIVE", "PUBLIC_APP_URL", "SYSTEM_MAIL_NAME"] as const;

type Env = Record<string, string | undefined>;

/** Which SMTP variables exist (never their values). */
export function smtpStatus(env: Env): { vars: { name: string; present: boolean; required: boolean }[]; ready: boolean } {
  const vars = [
    ...SMTP_VARS.map((name) => ({ name, present: !!env[name]?.trim(), required: true })),
    ...SMTP_OPTIONAL_VARS.map((name) => ({ name, present: !!env[name]?.trim(), required: false })),
  ];
  return { vars, ready: vars.every((v) => !v.required || v.present) };
}

export const liveAllowed = (env: Env) => env.MESSAGES_ALLOW_LIVE?.trim() === "1";

export type SenderInput = {
  brand: { name: string; emailFromName: string | null; emailFromAddress: string | null; emailReplyTo: string | null; contactPhone: string | null };
  company: { name: string; email: string | null; phone: string | null } | null;
};

export type Sender = { from: string; fromAddress: string; replyTo: string | null; phone: string | null };

/**
 * Sender of a brand's e-mails. Name: brand setting, else the brand name. Address: brand setting, else
 * SMTP_FROM, else the SMTP login (the mailbox must be allowed to send from it). Reply-To: brand setting,
 * else the company's e-mail. Phone: brand setting, else the company's phone.
 */
export function resolveSender(input: SenderInput, env: Env): Sender | { error: string } {
  const fallback = [env.SMTP_FROM, env.SMTP_USER].map((v) => v?.trim().toLowerCase()).find((v) => v && EMAIL.test(v));
  const fromAddress = input.brand.emailFromAddress ?? fallback;
  if (!fromAddress) return { error: "Keine Absenderadresse: in Tarife & Preise → Zahlung & Absender eintragen" };
  const name = input.brand.emailFromName ?? input.brand.name;
  return {
    from: formatMailbox(name, fromAddress),
    fromAddress,
    replyTo: input.brand.emailReplyTo ?? input.company?.email ?? null,
    phone: input.brand.contactPhone ?? input.company?.phone ?? null,
  };
}

/**
 * Sender of system e-mails to staff (invitation, password link): not a brand. Name SYSTEM_MAIL_NAME
 * (default "Park Operations"), address SMTP_FROM, else the SMTP login.
 */
export function systemSender(env: Env): Sender | { error: string } {
  const address = [env.SMTP_FROM, env.SMTP_USER].map((v) => v?.trim().toLowerCase()).find((v) => v && EMAIL.test(v));
  if (!address) return { error: "Keine Absenderadresse: SMTP_FROM oder SMTP_USER (E-Mail-Adresse) setzen" };
  const name = env.SYSTEM_MAIL_NAME?.trim().replace(/[\r\n<>"]/g, "").slice(0, 80) || "Park Operations";
  return { from: formatMailbox(name, address), fromAddress: address, replyTo: null, phone: null };
}

/** How customers reach the brand in short messages: phone, else e-mail (independent of the SMTP setup). */
export function contactOf(input: SenderInput): string | null {
  return input.brand.contactPhone ?? input.company?.phone ?? input.brand.emailReplyTo ?? input.company?.email ?? null;
}

/** Phone typed in the admin: "" → null, valid → trimmed, invalid → undefined. */
export function parseContactPhone(input: string): string | null | undefined {
  const v = input.trim();
  if (v === "") return null;
  return /^[0-9+()\-\s/]{5,40}$/.test(v) ? v : undefined;
}

/** Text the QR code carries: the short manage link. The driver app reads the code back from it. */
export function bookingQrText(baseUrl: string, code: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/manage/${code}`;
}

/** Booking code from a scanned QR text or a typed code ("…/manage/KTOYG1199" or "ktoyg1199"). */
export function bookingCodeFromScan(text: string): string | null {
  const t = text.trim();
  const m = t.match(/\/manage\/([A-Za-z0-9]{9})(?:[/?#]|$)/) ?? t.match(/^([A-Za-z0-9]{9})$/);
  return m ? m[1].toUpperCase() : null;
}
