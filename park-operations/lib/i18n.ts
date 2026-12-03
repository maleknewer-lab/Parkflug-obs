// Languages of the UI (review 2026-11-26 §3): German (default) and English. Pure, no framework imports.
// The chosen language lives in the cookie LOCALE_COOKIE (visitors and staff) and, for staff, also on
// User.locale so it follows the login to another device.
export const LOCALES = ["de", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "de";
export const LOCALE_COOKIE = "locale";
export const LOCALE_LABEL: Record<Locale, string> = { de: "Deutsch", en: "English" };

export function isLocale(v: unknown): v is Locale {
  return typeof v === "string" && (LOCALES as readonly string[]).includes(v);
}

export function toLocale(v: unknown): Locale {
  return isLocale(v) ? v : DEFAULT_LOCALE;
}

/** Money for customer pages: "42,00 €" (de) / "€42.00" (en). Amounts are integer cents. */
export function formatMoney(cents: number, locale: Locale | string): string {
  return new Intl.NumberFormat(locale === "en" ? "en-IE" : "de-DE", { style: "currency", currency: "EUR" }).format(cents / 100);
}

/** Date + time in Berlin time: "01.12.2026, 10:00" (de) / "01/12/2026, 10:00" (en). */
export function formatDateTime(d: Date, locale: Locale | string): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "de-DE", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin",
  }).format(d);
}
