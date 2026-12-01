// Invoice rules (pure, unit-tested): number format, VAT split, invoice lines from the stored price
// breakdown, storno lines and what to do with a booking's invoices. Money in integer cents.
// Prices are gross ("inkl. MwSt."); net and VAT are derived from the gross total.

import { berlinDateKey } from "@/lib/pricing/dates";

// ───────── Number ─────────

/** Company code in front of the number: 2–5 capital letters/digits, starting with a letter (e.g. PG). */
export function parseInvoicePrefix(raw: string): string | null {
  const p = raw.trim().toUpperCase();
  return /^[A-Z][A-Z0-9]{1,4}$/.test(p) ? p : null;
}

/** PG-2026-000001 (6 digits; more digits if a company ever issues a million invoices a year). */
export function formatInvoiceNumber(prefix: string, year: number, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1) throw new Error("invoice sequence must be a positive integer");
  return `${prefix}-${year}-${String(seq).padStart(6, "0")}`;
}

/** Invoice year = calendar year in Berlin at the moment of issue. */
export function invoiceYear(issuedAt: Date): number {
  return Number(berlinDateKey(issuedAt).slice(0, 4));
}

// ───────── VAT ─────────

/** Splits a gross amount (may be negative for a storno) into net + VAT. rateBp: 1900 = 19 %. */
export function splitVat(grossCents: number, rateBp: number): { netCents: number; vatCents: number } {
  if (!Number.isInteger(grossCents)) throw new Error("gross must be integer cents");
  if (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > 10_000) throw new Error("invalid VAT rate");
  const sign = grossCents < 0 ? -1 : 1;
  const abs = Math.abs(grossCents);
  const net = Math.round((abs * 10_000) / (10_000 + rateBp));
  return { netCents: sign * net, vatCents: sign * (abs - net) };
}

/** "19 %" / "7 %" / "19,5 %" */
export function formatVatRate(rateBp: number): string {
  const v = rateBp / 100;
  return `${Number.isInteger(v) ? v : String(v).replace(".", ",")} %`;
}

// ───────── Lines ─────────

export type InvoiceLine = { label: string; quantity: number; unitCents: number; totalCents: number };

type BreakdownLine = { label?: unknown; quantity?: unknown; unitCents?: unknown; totalCents?: unknown };

export type LinesInput = {
  /** Booking.priceBreakdown as stored (may be null / of an older shape). */
  breakdown: unknown;
  /** Booking.priceCents — the amount the invoice must add up to. */
  priceCents: number;
  /** Late-pickup fees added at check-out (sum), shown as their own line. */
  overstayFeeCents: number;
  /** Booking length in days (for the label of a manual-price line). */
  days: number;
};

const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);

function storedLines(breakdown: unknown): InvoiceLine[] | null {
  if (!breakdown || typeof breakdown !== "object") return null;
  const lines = (breakdown as { lines?: unknown }).lines;
  if (!Array.isArray(lines)) return null;
  const out: InvoiceLine[] = [];
  for (const raw of lines as BreakdownLine[]) {
    const total = int(raw?.totalCents);
    if (total === null || typeof raw.label !== "string") return null;
    const quantity = int(raw.quantity) ?? 1;
    out.push({ label: raw.label, quantity, unitCents: int(raw.unitCents) ?? total, totalCents: total });
  }
  return out;
}

function manualPrice(breakdown: unknown): number | null {
  if (!breakdown || typeof breakdown !== "object") return null;
  return int((breakdown as { manualPriceCents?: unknown }).manualPriceCents);
}

const one = (label: string, cents: number): InvoiceLine => ({ label, quantity: 1, unitCents: cents, totalCents: cents });

/**
 * The invoice lines of a booking. They always add up to Booking.priceCents:
 * - normally the stored price lines (parking, oversize, extra persons, seats, extras, discount);
 * - a manual price replaces them with one line;
 * - late-pickup fees get their own line;
 * - any remaining difference (e.g. an old booking without breakdown) becomes "Preisanpassung".
 */
export function invoiceLines(i: LinesInput): InvoiceLine[] {
  const manual = manualPrice(i.breakdown);
  const stored = storedLines(i.breakdown);
  const base =
    manual !== null || stored === null || stored.length === 0
      ? [one(`Parken ${i.days} ${i.days === 1 ? "Tag" : "Tage"}${manual !== null ? " (vereinbarter Preis)" : ""}`, manual ?? i.priceCents - i.overstayFeeCents)]
      : stored;
  const lines = [...base];
  if (i.overstayFeeCents > 0) lines.push(one("Verspätete Abholung (Mehrtage)", i.overstayFeeCents));
  const rest = i.priceCents - lines.reduce((s, l) => s + l.totalCents, 0);
  if (rest !== 0) lines.push(one("Preisanpassung", rest));
  return lines;
}

/** Storno lines: same lines, negative amounts. */
export function stornoLines(lines: InvoiceLine[]): InvoiceLine[] {
  return lines.map((l) => ({ ...l, unitCents: -l.unitCents, totalCents: -l.totalCents }));
}

/** Lines stored on an invoice (JSON) → typed lines; unknown shapes are dropped. */
export function readLines(json: unknown): InvoiceLine[] {
  return storedLines({ lines: json }) ?? [];
}

// ───────── What to do with a booking's invoices ─────────

export type InvoiceRow = { id: string; kind: "INVOICE" | "STORNO"; grossCents: number; paidAt: Date | null; hasStorno: boolean };

/** The current invoice of a booking: an INVOICE that has not been cancelled by a storno. */
export function activeInvoice<T extends InvoiceRow>(rows: T[]): T | null {
  return rows.find((r) => r.kind === "INVOICE" && !r.hasStorno) ?? null;
}

export type InvoiceBookingState = {
  status: "unconfirmed" | "confirmed" | "cancelled";
  cancelFree: boolean | null;
  paid: boolean;
  priceCents: number;
};

export type InvoicePlan =
  | { action: "none"; reason: "unconfirmed" | "zero" | "cancelled_free" | "up_to_date" }
  | { action: "create" }
  | { action: "mark_paid"; invoiceId: string }
  | { action: "reissue"; invoiceId: string } // storno the current one, then create a new one
  | { action: "storno"; invoiceId: string }; // free cancellation: nothing is owed any more

/**
 * Brings a booking's invoices in line with the booking (used automatically after payment, check-in
 * and check-out, and after a free cancellation). Never touches a correct invoice.
 */
export function planInvoice(b: InvoiceBookingState, rows: InvoiceRow[]): InvoicePlan {
  const current = activeInvoice(rows);
  if (b.status === "cancelled" && b.cancelFree) {
    return current ? { action: "storno", invoiceId: current.id } : { action: "none", reason: "cancelled_free" };
  }
  if (b.status === "unconfirmed") return { action: "none", reason: "unconfirmed" };
  if (b.priceCents <= 0) return current ? { action: "storno", invoiceId: current.id } : { action: "none", reason: "zero" };
  if (!current) return { action: "create" };
  if (current.grossCents !== b.priceCents) return { action: "reissue", invoiceId: current.id };
  if (b.paid && !current.paidAt) return { action: "mark_paid", invoiceId: current.id };
  return { action: "none", reason: "up_to_date" };
}

/** May staff create an invoice by hand right now? (button "Rechnung jetzt erstellen") */
export function manualCreateError(b: InvoiceBookingState, rows: InvoiceRow[]): string | null {
  if (activeInvoice(rows)) return "Es gibt schon eine gültige Rechnung – zuerst stornieren";
  if (b.status === "unconfirmed") return "Die Buchung ist noch nicht bestätigt";
  if (b.status === "cancelled" && b.cancelFree) return "Kostenlos stornierte Buchung – keine Rechnung";
  if (b.priceCents <= 0) return "Der Preis ist 0 € – keine Rechnung";
  return null;
}

// ───────── Status shown in lists ─────────

export type InvoiceStatus = "paid" | "open" | "cancelled" | "storno";

export function invoiceStatus(r: Pick<InvoiceRow, "kind" | "paidAt" | "hasStorno">): InvoiceStatus {
  if (r.kind === "STORNO") return "storno";
  if (r.hasStorno) return "cancelled";
  return r.paidAt ? "paid" : "open";
}

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  paid: "bezahlt",
  open: "offen",
  cancelled: "storniert",
  storno: "Stornorechnung",
};

/** Price label on customer pages: "Gesamtpreis (inkl. MwSt.)", or without VAT note for a Kleinunternehmer (§ 19 UStG). */
export const totalLabel = (base: string, smallBusiness: boolean | null | undefined) => (smallBusiness ? base : `${base} (inkl. MwSt.)`);
