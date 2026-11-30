import { describe, expect, it } from "vitest";
import {
  activeInvoice,
  formatInvoiceNumber,
  formatVatRate,
  invoiceLines,
  invoiceStatus,
  invoiceYear,
  manualCreateError,
  parseInvoicePrefix,
  planInvoice,
  readLines,
  splitVat,
  stornoLines,
  type InvoiceRow,
} from "@/lib/invoices";
import { missingInvoiceData, normalizeIban, parseCompanyForm } from "@/lib/invoices/company-form";
import { formatVatPercent, parseVatPercent } from "@/lib/rates/form";

describe("invoice number", () => {
  it("formats prefix-year-6 digits", () => {
    expect(formatInvoiceNumber("PG", 2026, 1)).toBe("PG-2026-000001");
    expect(formatInvoiceNumber("DV", 2027, 123456)).toBe("DV-2027-123456");
    expect(formatInvoiceNumber("DV", 2027, 1234567)).toBe("DV-2027-1234567");
  });
  it("rejects a non-positive sequence", () => {
    expect(() => formatInvoiceNumber("PG", 2026, 0)).toThrow();
    expect(() => formatInvoiceNumber("PG", 2026, 1.5)).toThrow();
  });
  it("parses the prefix", () => {
    expect(parseInvoicePrefix(" pg ")).toBe("PG");
    expect(parseInvoicePrefix("PF2")).toBe("PF2");
    expect(parseInvoicePrefix("P")).toBeNull();
    expect(parseInvoicePrefix("2PG")).toBeNull();
    expect(parseInvoicePrefix("PARKFL")).toBeNull();
    expect(parseInvoicePrefix("P-G")).toBeNull();
  });
  it("uses the Berlin year (New Year's Eve after 23:00 UTC is already next year)", () => {
    expect(invoiceYear(new Date("2026-12-31T22:59:00Z"))).toBe(2026);
    expect(invoiceYear(new Date("2026-12-31T23:30:00Z"))).toBe(2027);
  });
});

describe("VAT", () => {
  it("splits gross into net + VAT", () => {
    expect(splitVat(11900, 1900)).toEqual({ netCents: 10000, vatCents: 1900 });
    expect(splitVat(5000, 1900)).toEqual({ netCents: 4202, vatCents: 798 });
    expect(splitVat(10700, 700)).toEqual({ netCents: 10000, vatCents: 700 });
    expect(splitVat(5000, 0)).toEqual({ netCents: 5000, vatCents: 0 });
  });
  it("mirrors negative amounts exactly (storno)", () => {
    const pos = splitVat(5000, 1900);
    expect(splitVat(-5000, 1900)).toEqual({ netCents: -pos.netCents, vatCents: -pos.vatCents });
  });
  it("net + VAT always equals gross", () => {
    for (const g of [1, 99, 1234, 4999, 12345, 99999]) {
      const s = splitVat(g, 1900);
      expect(s.netCents + s.vatCents).toBe(g);
    }
  });
  it("rejects invalid input", () => {
    expect(() => splitVat(10.5, 1900)).toThrow();
    expect(() => splitVat(100, -1)).toThrow();
  });
  it("formats and parses the rate", () => {
    expect(formatVatRate(1900)).toBe("19 %");
    expect(formatVatRate(1950)).toBe("19,5 %");
    expect(parseVatPercent("19")).toBe(1900);
    expect(parseVatPercent("7 %")).toBe(700);
    expect(parseVatPercent("19,5")).toBe(1950);
    expect(parseVatPercent("31")).toBeNull();
    expect(parseVatPercent("abc")).toBeNull();
    expect(formatVatPercent(1950)).toBe("19,5");
  });
});

describe("invoice lines", () => {
  const breakdown = {
    days: 8,
    lines: [
      { kind: "parking", label: "Parken 8 Tage", quantity: 1, unitCents: 6000, totalCents: 6000 },
      { kind: "extra_persons", label: "Weitere Person", quantity: 2, unitCents: 1000, totalCents: 2000 },
      { kind: "discount", label: "Gutschein", quantity: 1, unitCents: -800, totalCents: -800 },
    ],
    manualPriceCents: null,
  };
  const sum = (l: { totalCents: number }[]) => l.reduce((s, x) => s + x.totalCents, 0);

  it("uses the stored lines when they add up", () => {
    const lines = invoiceLines({ breakdown, priceCents: 7200, overstayFeeCents: 0, days: 8 });
    expect(lines).toHaveLength(3);
    expect(sum(lines)).toBe(7200);
  });
  it("adds the late-pickup fee as its own line", () => {
    const lines = invoiceLines({ breakdown, priceCents: 7200 + 3000, overstayFeeCents: 3000, days: 8 });
    expect(lines.at(-1)).toMatchObject({ label: "Verspätete Abholung (Mehrtage)", totalCents: 3000 });
    expect(sum(lines)).toBe(10200);
  });
  it("replaces the lines with one line for a manual price", () => {
    const lines = invoiceLines({ breakdown: { ...breakdown, manualPriceCents: 5000 }, priceCents: 5000, overstayFeeCents: 0, days: 8 });
    expect(lines).toEqual([{ label: "Parken 8 Tage (vereinbarter Preis)", quantity: 1, unitCents: 5000, totalCents: 5000 }]);
  });
  it("balances any difference with Preisanpassung", () => {
    const lines = invoiceLines({ breakdown, priceCents: 7000, overstayFeeCents: 0, days: 8 });
    expect(lines.at(-1)).toMatchObject({ label: "Preisanpassung", totalCents: -200 });
    expect(sum(lines)).toBe(7000);
  });
  it("works without a stored breakdown", () => {
    const lines = invoiceLines({ breakdown: null, priceCents: 4500, overstayFeeCents: 1500, days: 1 });
    expect(lines.map((l) => l.label)).toEqual(["Parken 1 Tag", "Verspätete Abholung (Mehrtage)"]);
    expect(sum(lines)).toBe(4500);
  });
  it("negates lines for a storno and reads stored lines back", () => {
    const lines = invoiceLines({ breakdown, priceCents: 7200, overstayFeeCents: 0, days: 8 });
    const s = stornoLines(lines);
    expect(sum(s)).toBe(-7200);
    expect(s[2].totalCents).toBe(800);
    expect(readLines(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(readLines("junk")).toEqual([]);
  });
});

describe("planInvoice", () => {
  const inv = (o: Partial<InvoiceRow> = {}): InvoiceRow => ({ id: "i1", kind: "INVOICE", grossCents: 5000, paidAt: null, hasStorno: false, ...o });
  const paid = { status: "confirmed" as const, cancelFree: null, paid: true, priceCents: 5000 };

  it("creates an invoice for a confirmed booking without one", () => {
    expect(planInvoice(paid, [])).toEqual({ action: "create" });
    expect(planInvoice({ ...paid, paid: false }, [])).toEqual({ action: "create" });
  });
  it("creates a new one when the old one was cancelled", () => {
    expect(planInvoice(paid, [inv({ hasStorno: true }), inv({ id: "s1", kind: "STORNO", grossCents: -5000 })])).toEqual({ action: "create" });
  });
  it("does nothing for unconfirmed bookings or a 0 € price", () => {
    expect(planInvoice({ ...paid, status: "unconfirmed" }, [])).toMatchObject({ action: "none", reason: "unconfirmed" });
    expect(planInvoice({ ...paid, priceCents: 0 }, [])).toMatchObject({ action: "none", reason: "zero" });
  });
  it("marks an open invoice paid", () => {
    expect(planInvoice(paid, [inv()])).toEqual({ action: "mark_paid", invoiceId: "i1" });
  });
  it("leaves a correct invoice alone", () => {
    expect(planInvoice(paid, [inv({ paidAt: new Date() })])).toMatchObject({ action: "none", reason: "up_to_date" });
    expect(planInvoice({ ...paid, paid: false }, [inv()])).toMatchObject({ action: "none" });
  });
  it("re-issues when the amount changed (late fee at check-out)", () => {
    expect(planInvoice({ ...paid, priceCents: 6500 }, [inv({ paidAt: new Date() })])).toEqual({ action: "reissue", invoiceId: "i1" });
  });
  it("cancels the invoice after a free cancellation", () => {
    const c = { ...paid, status: "cancelled" as const, cancelFree: true, paid: false };
    expect(planInvoice(c, [inv()])).toEqual({ action: "storno", invoiceId: "i1" });
    expect(planInvoice(c, [])).toMatchObject({ action: "none", reason: "cancelled_free" });
  });
  it("keeps the invoice after a late cancellation (full price stays due)", () => {
    expect(planInvoice({ ...paid, status: "cancelled", cancelFree: false }, [inv({ paidAt: new Date() })])).toMatchObject({ action: "none" });
  });
  it("finds the active invoice and the status", () => {
    const rows = [inv({ hasStorno: true }), inv({ id: "s1", kind: "STORNO", grossCents: -5000 }), inv({ id: "i2", paidAt: new Date() })];
    expect(activeInvoice(rows)?.id).toBe("i2");
    expect(rows.map(invoiceStatus)).toEqual(["cancelled", "storno", "paid"]);
    expect(invoiceStatus(inv())).toBe("open");
  });
  it("explains why a manual invoice is not possible", () => {
    expect(manualCreateError(paid, [])).toBeNull();
    expect(manualCreateError(paid, [inv()])).toMatch(/gültige Rechnung/);
    expect(manualCreateError({ ...paid, status: "unconfirmed" }, [])).toMatch(/nicht bestätigt/);
    expect(manualCreateError({ ...paid, status: "cancelled", cancelFree: true }, [])).toMatch(/storniert/);
    expect(manualCreateError({ ...paid, status: "cancelled", cancelFree: false }, [])).toBeNull();
    expect(manualCreateError({ ...paid, priceCents: 0 }, [])).toMatch(/0 €/);
  });
});

describe("company form", () => {
  const form = (o: Record<string, string> = {}) => {
    const v: Record<string, string> = { name: "Park Gruppe GmbH", invoicePrefix: "pg", ...o };
    return parseCompanyForm((n) => v[n] ?? "");
  };
  it("accepts a minimal company and normalises fields", () => {
    const r = form({ iban: "de89 3704 0044 0532 0130 00", bic: "cobadeffxxx", vatId: "de 123456789" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.invoicePrefix).toBe("PG");
      expect(r.data.iban).toBe("DE89 3704 0044 0532 0130 00");
      expect(r.data.bic).toBe("COBADEFFXXX");
      expect(r.data.vatId).toBe("DE123456789");
      expect(r.data.address).toBeNull();
    }
  });
  it("rejects bad values", () => {
    expect(form({ name: "X" }).ok).toBe(false);
    expect(form({ invoicePrefix: "" }).ok).toBe(false);
    expect(form({ iban: "123" }).ok).toBe(false);
    expect(form({ bic: "ABC" }).ok).toBe(false);
    expect(form({ email: "nope" }).ok).toBe(false);
    expect(form({ vatId: "123" }).ok).toBe(false);
  });
  it("normalises IBANs and lists missing legal data", () => {
    expect(normalizeIban("DE00")).toBeNull();
    expect(missingInvoiceData({ address: null, taxNo: null, vatId: null })).toEqual(["Anschrift", "Steuernummer oder USt-IdNr."]);
    expect(missingInvoiceData({ address: "x", taxNo: null, vatId: "DE1" })).toEqual([]);
  });
});
