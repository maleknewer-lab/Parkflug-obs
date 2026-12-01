// WhatsApp Cloud API (Phase 6.3): pure parts — message templates, phone format, webhook signature and
// status events. Unit-tested in tests/whatsapp.test.ts. Secrets only in the environment:
//   WHATSAPP_TOKEN         permanent access token of the Meta system user
//   WHATSAPP_APP_SECRET    app secret (checks the X-Hub-Signature-256 of webhook calls)
//   WHATSAPP_VERIFY_TOKEN  any long text, typed into the Meta webhook settings as "Verify token"
// Business-initiated messages must use templates approved by Meta (category "Utility", language "de").
// The texts below must be created in WhatsApp Manager EXACTLY like this (names + placeholder order).
import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizePhone } from "@/lib/notifications/rules";

export type TemplateKey = "confirmation" | "reminder" | "landed" | "cancellation" | "review";

export type WaTemplate = {
  name: string;
  /** Meta category: UTILITY = about the booking (per-booking WhatsApp consent); MARKETING = advertising (marketing opt-in) */
  category: "UTILITY" | "MARKETING";
  params: string[];
  text: string;
  /** optional footer line, created in Meta together with the body */
  footer?: string;
};

export const WA_TEMPLATES: Record<TemplateKey, WaTemplate> = {
  confirmation: {
    category: "UTILITY",
    name: "buchung_bestaetigt",
    params: ["Vorname", "Marke", "Buchungscode", "Anreise", "Rückkehr", "Link"],
    text: "Hallo {{1}}, Ihre Buchung bei {{2}} ist bestätigt. Buchungscode: {{3}}. Anreise: {{4}} Uhr, Rückkehr: {{5}} Uhr. Buchung ansehen oder stornieren: {{6}}",
  },
  reminder: {
    category: "UTILITY",
    name: "anreise_erinnerung",
    params: ["Vorname", "Marke", "Anreise", "Buchungscode", "Kontakt (Telefon)"],
    text: "Hallo {{1}}, wir erinnern Sie an Ihre Anreise bei {{2}} am {{3}} Uhr. Ihr Buchungscode: {{4}}. Bei Fragen erreichen Sie uns unter {{5}}.",
  },
  landed: {
    category: "UTILITY",
    name: "rueckflug_gelandet",
    params: ["Vorname", "Flugnummer", "Hinweis der Marke", "Kontakt (Telefon)"],
    text: "Hallo {{1}}, Ihr Flug {{2}} ist gelandet – willkommen zurück! {{3}} Bei Fragen erreichen Sie uns unter {{4}}.",
  },
  // Phase 7 (Fawaz 2026-12-01): cancellation + review request
  cancellation: {
    category: "UTILITY",
    name: "buchung_storniert",
    params: ["Vorname", "Buchungscode", "Marke", "Anreise", "Hinweis zu Kosten/Erstattung", "Kontakt (Telefon)"],
    text: "Hallo {{1}}, Ihre Buchung {{2}} bei {{3}} mit Anreise am {{4}} Uhr wurde storniert. {{5}} Bei Fragen erreichen Sie uns unter {{6}}.",
  },
  review: {
    category: "MARKETING",
    name: "bewertung_anfrage",
    params: ["Vorname", "Marke", "Bewertungslink"],
    text: "Hallo {{1}}, vielen Dank, dass Sie bei {{2}} geparkt haben! Wir hoffen, Sie hatten eine gute Reise. Über eine kurze Bewertung würden wir uns sehr freuen: {{3}}",
    footer: "Keine Nachrichten mehr? Antworten Sie mit STOP.",
  },
};

/** Sentence {{5}} of "buchung_storniert". */
export function cancellationNote(o: { free: boolean; refund: string | null; refundPending: boolean }): string {
  if (o.refund) return `Der bezahlte Betrag von ${o.refund} wird auf Ihr Zahlungsmittel erstattet.`;
  if (o.refundPending) return "Die Erstattung des bezahlten Betrags veranlassen wir in Kürze.";
  if (o.free) return "Es fallen keine Kosten an.";
  return "Die Stornierung erfolgte kurzfristig vor der Anreise, daher bleibt der Preis laut AGB fällig.";
}

export const WA_LANGUAGE = "de";
export const DEFAULT_LANDING_NOTE = "Wir holen Sie wie vereinbart ab.";

/** Number for the API: digits only, with country code ("+49 170 1234567" → "491701234567"). */
export function toWaNumber(phone: string | null | undefined): string | null {
  const n = normalizePhone(phone ?? "").replace(/^\+/, "");
  return /^[1-9]\d{7,14}$/.test(n) ? n : null;
}

/** Template parameters may not contain line breaks, tabs or more than 4 spaces in a row; never empty. */
export function cleanParam(v: string | null | undefined, fallback = "–"): string {
  const s = (v ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, 500);
  return s || fallback;
}

export function templateBody(key: TemplateKey, values: string[]): string {
  return WA_TEMPLATES[key].text.replace(/\{\{(\d+)\}\}/g, (_, i) => values[Number(i) - 1] ?? "");
}

export function templatePayload(to: string, key: TemplateKey, values: string[]) {
  const t = WA_TEMPLATES[key];
  if (values.length !== t.params.length) throw new Error(`template ${t.name}: ${t.params.length} parameters expected`);
  return {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: {
      name: t.name,
      language: { code: WA_LANGUAGE },
      components: [{ type: "body", parameters: values.map((v) => ({ type: "text", text: cleanParam(v) })) }],
    },
  };
}

/** Meta's sample template (exists in every WhatsApp account) for the admin's test message. */
export function helloWorldPayload(to: string) {
  return { messaging_product: "whatsapp", to, type: "template", template: { name: "hello_world", language: { code: "en_US" } } };
}

export const WA_VARS = ["WHATSAPP_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"] as const;

export function waEnvStatus(env: Record<string, string | undefined>) {
  const vars = WA_VARS.map((name) => ({ name, present: !!env[name]?.trim() }));
  return { vars, ready: !!env.WHATSAPP_TOKEN?.trim() };
}

/** X-Hub-Signature-256: "sha256=" + HMAC-SHA256(app secret, raw body). */
export function verifyWaSignature(rawBody: string, header: string | null, secret: string | undefined): boolean {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`);
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export type WaStatus = { id: string; status: "sent" | "delivered" | "read" | "failed"; error: string | null };

/** Status events from the webhook body (incoming customer messages are ignored: they stay in the app). */
export function parseWaStatuses(json: unknown): WaStatus[] {
  const out: WaStatus[] = [];
  const entries = (json as { entry?: unknown[] })?.entry;
  if (!Array.isArray(entries)) return out;
  for (const e of entries) {
    for (const c of ((e as { changes?: unknown[] })?.changes ?? []) as { value?: { statuses?: unknown[] } }[]) {
      for (const s of (c?.value?.statuses ?? []) as { id?: unknown; status?: unknown; errors?: { title?: string; message?: string; code?: number }[] }[]) {
        if (typeof s?.id !== "string" || !["sent", "delivered", "read", "failed"].includes(String(s.status))) continue;
        const err = s.errors?.[0];
        out.push({
          id: s.id,
          status: s.status as WaStatus["status"],
          error: err ? `${err.code ?? ""} ${err.title ?? err.message ?? ""}`.trim().slice(0, 300) : null,
        });
      }
    }
  }
  return out;
}

/** Later statuses win; "failed" always wins. */
export function nextStatus(current: string, incoming: WaStatus["status"]): string {
  const rank: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 };
  if (incoming === "failed") return "failed";
  if (current === "failed") return current;
  return (rank[incoming] ?? 0) > (rank[current] ?? 0) ? incoming : current;
}
