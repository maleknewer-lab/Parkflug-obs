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

/** Intl locale for a UI language (dates and numbers on staff pages). */
export function intlLocale(locale: Locale | string): string {
  return locale === "en" ? "en-GB" : "de-DE";
}

/** Amount without currency sign: "1.234,50" (de) / "1,234.50" (en). For texts that place the € themselves. */
export function formatAmount(cents: number, locale: Locale | string): string {
  return new Intl.NumberFormat(locale === "en" ? "en-GB" : "de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100);
}

/** Date in Berlin time: "01.12.2026" (de) / "01/12/2026" (en). */
export function formatDate(d: Date, locale: Locale | string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" }).format(d);
}

/** Amount for an input field, no thousands separator: "1234,50" (de) / "1234.50" (en); parseEuro reads both. */
export function formatInputAmount(cents: number, locale: Locale | string): string {
  const s = (cents / 100).toFixed(2);
  return locale === "en" ? s : s.replace(".", ",");
}
