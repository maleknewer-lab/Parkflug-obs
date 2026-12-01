// "Angebote senden" (Phase 7.5). Pure, unit-tested in tests/marketing.test.ts.
// Fawaz 2026-12-01: one special offer per period → a campaign = a coupon (percent, travel period, validity,
// optional limit of uses) sent by e-mail to an audience.
// Legal (UWG §7(3), CLAUDE.md §3 Marketing): advertising e-mails only to customers whose e-mail was taken
// with a WEBSITE booking (the objection notice is shown in the form), who did not object (emailOptOutAt),
// for our own similar service, with an unsubscribe link in every mail. SMS/WhatsApp offers: later (need
// the marketing opt-in + a paid Meta marketing template).

export type Audience = "all" | "returning" | "inactive";
export const AUDIENCE_LABEL: Record<Audience, string> = {
  all: "Alle Kunden",
  returning: "Nur Stammkunden (2+ Buchungen)",
  inactive: "Lange nicht gebucht",
};

export type CustomerFacts = {
  emailOptOutAt: Date | null;
  /** has at least one website booking with accepted terms (objection notice was shown) */
  websiteConsent: boolean;
  /** non-cancelled bookings */
  bookings: number;
  lastBookingAt: Date | null;
};

export type Eligibility = { ok: true } | { ok: false; reason: "opt_out" | "no_notice" | "audience" };

export function eligible(c: CustomerFacts, audience: Audience, inactiveMonths: number, now: Date): Eligibility {
  if (c.emailOptOutAt) return { ok: false, reason: "opt_out" };
  if (!c.websiteConsent) return { ok: false, reason: "no_notice" };
  if (audience === "returning" && c.bookings < 2) return { ok: false, reason: "audience" };
  if (audience === "inactive") {
    const limit = new Date(now);
    limit.setMonth(limit.getMonth() - inactiveMonths);
    if (c.lastBookingAt && c.lastBookingAt > limit) return { ok: false, reason: "audience" };
  }
  return { ok: true };
}

export const PLACEHOLDERS = ["{vorname}", "{rabatt}", "{code}", "{gueltig}", "{zeitraum}", "{marke}"] as const;

export type OfferValues = { vorname: string; rabatt: number; code: string; gueltig: string; zeitraum: string; marke: string };

/** Fills {vorname} {rabatt} {code} {gueltig} {zeitraum} {marke}. */
export function fillOffer(text: string, v: OfferValues): string {
  return text
    .replace(/\{vorname\}/g, v.vorname)
    .replace(/\{rabatt\}/g, String(v.rabatt))
    .replace(/\{code\}/g, v.code)
    .replace(/\{gueltig\}/g, v.gueltig)
    .replace(/\{zeitraum\}/g, v.zeitraum)
    .replace(/\{marke\}/g, v.marke);
}

export const DEFAULT_SUBJECT = "{rabatt} % Rabatt für Ihre Reise {zeitraum}";
export const DEFAULT_BODY =
  "Hallo {vorname},\n\nfür Ihre Reise {zeitraum} schenken wir Ihnen {rabatt} % Rabatt auf Ihr Parken bei {marke}. Geben Sie bei der Buchung einfach den Code {code} ein – gültig für Buchungen bis {gueltig}.\n\nWir freuen uns auf Sie!";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I, O, 0, 1

/** Coupon code like "SOMMER10-K7QX" from the campaign name + percent; `rand` returns 0 ≤ x < 1. */
export function couponCode(name: string, pct: number, rand: () => number = Math.random): string {
  const word = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/Ä/g, "AE").replace(/Ö/g, "OE").replace(/Ü/g, "UE").replace(/ß/g, "SS")
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10) || "ANGEBOT";
  const tail = Array.from({ length: 4 }, () => ALPHABET[Math.floor(rand() * ALPHABET.length)]).join("");
  return `${word}${pct}-${tail}`;
}

/** Code typed by the admin: 3–30 of A–Z, 0–9, "-". */
export function cleanCouponCode(input: string): string | null {
  const s = input.trim().toUpperCase();
  return /^[A-Z0-9-]{3,30}$/.test(s) ? s : null;
}

/** "im Zeitraum 01.06.2027 – 31.08.2027", "ab 01.06.2027", "" */
export function periodText(fromKey: string | null, toKey: string | null): string {
  const de = (k: string) => k.split("-").reverse().join(".");
  if (fromKey && toKey) return `vom ${de(fromKey)} bis ${de(toKey)}`;
  if (fromKey) return `ab ${de(fromKey)}`;
  if (toKey) return `bis ${de(toKey)}`;
  return "";
}
