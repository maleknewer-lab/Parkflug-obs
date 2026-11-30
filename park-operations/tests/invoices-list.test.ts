import { describe, expect, it } from "vitest";
import {
  baseInvoiceWhere,
  buildInvoiceWhere,
  monthLabel,
  monthRange,
  parseInvoiceListParams,
  recentMonths,
  summarizeInvoices,
  type TotalsRow,
} from "@/lib/invoices/list";
import { euro, germanDate, invoiceFileName, renderInvoicePdf } from "@/lib/invoices/pdf";

const now = new Date("2026-11-30T10:00:00Z");

describe("invoice list params", () => {
  it("defaults to the current Berlin month, page 1, no status", () => {
    expect(parseInvoiceListParams({}, now)).toEqual({ q: "", status: null, companyId: null, month: "2026-11", page: 1 });
  });
  it("accepts valid values and ignores junk", () => {
    expect(parseInvoiceListParams({ status: "open", month: "2026-02", page: "3", q: "  PG-2026 " }, now)).toMatchObject({ status: "open", month: "2026-02", page: 3, q: "PG-2026" });
    expect(parseInvoiceListParams({ status: "x", month: "2026-13", page: "-1" }, now)).toMatchObject({ status: null, month: "2026-11", page: 1 });
    expect(parseInvoiceListParams({ month: "all" }, now).month).toBe("all");
  });
  it("uses the Berlin month at the turn of the month", () => {
    expect(parseInvoiceListParams({}, new Date("2026-11-30T23:30:00Z")).month).toBe("2026-12");
  });
});

describe("months", () => {
  it("gives Berlin month boundaries (winter = UTC+1, summer = UTC+2)", () => {
    expect(monthRange("2026-12")).toEqual({ start: new Date("2026-11-30T23:00:00Z"), end: new Date("2026-12-31T23:00:00Z") });
    expect(monthRange("2026-07").start).toEqual(new Date("2026-06-30T22:00:00Z"));
  });
  it("labels and lists months", () => {
    expect(monthLabel("2026-03")).toBe("März 2026");
    expect(recentMonths("2026-02", 3)).toEqual(["2026-02", "2026-01", "2025-12"]);
  });
});

describe("invoice filter", () => {
  const f = parseInvoiceListParams({ q: "max D-AB", status: "paid", company: "c1" }, now);
  it("limits by brand, company, month and every search word", () => {
    const w = baseInvoiceWhere(f, ["b1"]) as { AND: unknown[] };
    expect(w.AND).toHaveLength(5);
    expect(w.AND[0]).toEqual({ brandId: { in: ["b1"] } });
    expect(w.AND[1]).toEqual({ companyId: "c1" });
  });
  it("adds the status filter", () => {
    expect(buildInvoiceWhere(f, "all")).toMatchObject({ AND: [{}, { kind: "INVOICE", paidAt: { not: null } }] });
    expect(baseInvoiceWhere({ ...f, q: "", companyId: null, month: "all" }, "all")).toEqual({});
  });
});

describe("summarizeInvoices", () => {
  const r = (o: Partial<TotalsRow>): TotalsRow => ({ kind: "INVOICE", netCents: 4202, vatCents: 798, grossCents: 5000, paidAt: null, hasStorno: false, ...o });
  it("adds invoices, stornos, balance, paid and open", () => {
    const t = summarizeInvoices([
      r({ paidAt: now }),
      r({}),
      r({ hasStorno: true, paidAt: now }),
      r({ kind: "STORNO", netCents: -4202, vatCents: -798, grossCents: -5000 }),
    ]);
    expect(t.invoices).toEqual({ count: 3, netCents: 12606, vatCents: 2394, grossCents: 15000 });
    expect(t.stornos.count).toBe(1);
    expect(t.balance).toEqual({ count: 4, netCents: 8404, vatCents: 1596, grossCents: 10000 });
    expect(t.paid.grossCents).toBe(5000);
    expect(t.open.grossCents).toBe(5000);
  });
});

describe("invoice pdf", () => {
  it("formats money, dates and file names", () => {
    expect(euro(123456)).toBe("1.234,56 €");
    expect(euro(-500)).toBe("-5,00 €");
    expect(euro(5)).toBe("0,05 €");
    expect(germanDate(new Date("2026-12-31T23:30:00Z"))).toBe("01.01.2027");
    expect(invoiceFileName("PG-2026-000001")).toBe("Rechnung-PG-2026-000001.pdf");
  });
  it("renders a PDF, also with odd characters and missing data", async () => {
    const bytes = await renderInvoicePdf({
      number: "PG-2026-000001",
      kind: "INVOICE",
      issuedAt: now,
      paidAt: null,
      vatRateBp: 1900,
      netCents: 4202,
      vatCents: 798,
      grossCents: 5000,
      lines: [{ label: "Parken 3 Tage → 😀 ŁĆ", quantity: 1, unitCents: 5000, totalCents: 5000 }],
      seller: { brandName: "ParkFlug", name: "Test GmbH", iban: "DE89 3704 0044 0532 0130 00" },
      buyer: { name: "Max TEST" },
      service: {},
      reason: null,
      originalNumber: null,
    });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1000);
  });
});
