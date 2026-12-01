// Pure helpers for the price admin forms (German number input → integer cents, validation).
// No framework imports, unit-tested in tests/rates-form.test.ts.

/** "12", "12,5", "12.50", "12,50 €" → cents. Returns null if invalid. No thousands separators. */
export function parseEuro(input: string): number | null {
  const s = input.replace(/€/g, "").trim();
  if (!/^\d{1,6}([.,]\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s.replace(",", ".")) * 100);
}

/** VAT rate typed in percent ("19", "7", "19,5") → basis points (1900). 0–30 %. */
export function parseVatPercent(input: string): number | null {
  const s = input.replace(/%/g, "").trim();
  if (!/^\d{1,2}([.,]\d{1,2})?$/.test(s)) return null;
  const bp = Math.round(Number(s.replace(",", ".")) * 100);
  return bp <= 3000 ? bp : null;
}

/** 1900 → "19", 1950 → "19,5" (for the input field) */
export function formatVatPercent(bp: number): string {
  return String(bp / 100).replace(".", ",");
}

/** 1250 → "12,50" */
export function formatEuro(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

/** Whole number within [min, max]. Returns null if invalid. */
export function parseIntIn(input: string, min: number, max: number): number | null {
  const s = input.trim();
  if (!/^\d{1,9}$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

/** Optional override: "" → null (use the brand's value), invalid → undefined. */
export function parseOptionalInt(input: string, min: number, max: number): number | null | undefined {
  if (input.trim() === "") return null;
  return parseIntIn(input, min, max) ?? undefined;
}

export function parseOptionalEuro(input: string): number | null | undefined {
  if (input.trim() === "") return null;
  return parseEuro(input) ?? undefined;
}

/** Select values "inherit" | "yes" | "no" → null | true | false. Anything else → undefined. */
export function parseTriBool(input: string): boolean | null | undefined {
  if (input === "inherit" || input === "") return null;
  if (input === "yes") return true;
  if (input === "no") return false;
  return undefined;
}

export type PriceTableParse =
  | { ok: true; dayPriceCents: number[]; extraDayCents: number }
  | { ok: false; error: string };

/** Reads fields d1…d30 and "extra" (euro strings). Every price must be > 0 (no free parking by accident). */
export function parsePriceTable(get: (name: string) => string): PriceTableParse {
  const dayPriceCents: number[] = [];
  for (let day = 1; day <= 30; day++) {
    const cents = parseEuro(get(`d${day}`));
    if (cents === null) return { ok: false, error: `${day} Tag(e): ungültiger Preis` };
    if (cents <= 0) return { ok: false, error: `${day} Tag(e): Preis muss größer als 0 sein` };
    dayPriceCents.push(cents);
  }
  const extraDayCents = parseEuro(get("extra"));
  if (extraDayCents === null) return { ok: false, error: "Preis pro Zusatztag: ungültig" };
  if (extraDayCents <= 0) return { ok: false, error: "Preis pro Zusatztag muss größer als 0 sein" };
  return { ok: true, dayPriceCents, extraDayCents };
}

/**
 * Prices pasted from a spreadsheet column or typed as a list: 30 day prices, optionally a 31st value =
 * price per extra day. Separators: line breaks, tabs, semicolons or spaces ("15", "15,00", "15 €").
 */
export function parsePastedPrices(input: string): { ok: true; dayPriceCents: number[]; extraDayCents: number | null } | { ok: false; error: string } {
  const parts = input
    .replace(/€/g, " ")
    .split(/[\s;|]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length !== 30 && parts.length !== 31) return { ok: false, error: `30 Preise (optional 31. = Zusatztag) erwartet, gefunden: ${parts.length}` };
  const cents: number[] = [];
  for (const [i, p] of parts.entries()) {
    const c = parseEuro(p);
    if (c === null || c <= 0) return { ok: false, error: `Wert ${i + 1} („${p.slice(0, 12)}“) ist kein gültiger Preis` };
    cents.push(c);
  }
  return { ok: true, dayPriceCents: cents.slice(0, 30), extraDayCents: cents.length === 31 ? cents[30] : null };
}

/** "YYYY-MM-DD" from <input type="date"> → Date at UTC midnight (for @db.Date columns), or null. */
export function parseDateInput(input: string): Date | null {
  const s = input.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}

/** "#c0894a" colour from <input type="color">, else null. */
export function parseColor(input: string): string | null {
  const s = input.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(s) ? s : null;
}
