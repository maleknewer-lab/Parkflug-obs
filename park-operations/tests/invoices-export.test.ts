import { unzipSync, zipSync, strToU8, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { csvAmount, csvText, exportCsv, exportFileName, exportReadme, zipPath, type ExportRow } from "@/lib/invoices/export";

const row = (o: Partial<ExportRow> = {}): ExportRow => ({
  number: "PG-2026-000001",
  kind: "INVOICE",
  status: "paid",
  issuedAt: new Date("2026-11-30T10:00:00Z"),
  paidAt: new Date("2026-11-30T10:00:00Z"),
  companyName: "Park Gruppe TEST",
  brandName: "ParkFlug",
  bookingCode: "TESTA1234",
  buyerName: "Max TEST",
  buyerVatId: null,
  serviceFrom: new Date("2026-12-01T08:00:00Z"),
  serviceTo: new Date("2026-12-08T18:00:00Z"),
  netCents: 4202,
  vatRateBp: 1900,
  vatCents: 798,
  grossCents: 5000,
  paymentMethod: "ONLINE",
  originalNumber: null,
  reason: null,
  ...o,
});

describe("csv cells", () => {
  it("formats amounts with a decimal comma", () => {
    expect(csvAmount(123456)).toBe("1234,56");
    expect(csvAmount(-5)).toBe("-0,05");
    expect(csvAmount(0)).toBe("0,00");
  });
  it("quotes text and neutralises formulas", () => {
    expect(csvText('Firma "X"; GmbH')).toBe('"Firma ""X""; GmbH"');
    expect(csvText("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
    expect(csvText("@cmd")).toBe(`"'@cmd"`);
    expect(csvText("a\nb")).toBe('"a b"');
    expect(csvText(null)).toBe('""');
  });
});

describe("exportCsv", () => {
  const csv = exportCsv([row(), row({ number: "PG-2026-000002", kind: "STORNO", status: "storno", paidAt: null, netCents: -4202, vatCents: -798, grossCents: -5000, originalNumber: "PG-2026-000001", reason: "Adresse" })]);
  const lines = csv.replace(/^﻿/, "").split("\r\n");
  it("starts with a BOM and a header, uses CRLF", () => {
    expect(csv.startsWith("﻿")).toBe(true);
    expect(lines[0].split(";")).toHaveLength(19);
  });
  it("writes one line per invoice in German format", () => {
    expect(lines[1]).toContain('"PG-2026-000001";"Rechnung";30.11.2026;"bezahlt";30.11.2026');
    expect(lines[1]).toContain(';01.12.2026;08.12.2026;42,02;"19 %";7,98;50,00;"Online (Stripe)"');
    expect(lines[2]).toContain('"Stornorechnung"');
    expect(lines[2]).toContain('-42,02;"19 %";-7,98;-50,00');
    expect(lines[2]).toContain('"PG-2026-000001";"Adresse"');
  });
  it("ends with the totals (invoice + storno = 0)", () => {
    expect(lines[4]).toBe('"Summe (2 Belege)";;;;;;;;;;;;0,00;;0,00;0,00;;;');
  });
});

describe("zip layout", () => {
  it("puts PDFs in folders per company and status", () => {
    expect(zipPath("PG", "paid", "PG-2026-000001")).toBe("PG/bezahlt/PG-2026-000001.pdf");
    expect(zipPath("PG", "storno", "PG-2026-000002")).toBe("PG/stornorechnungen/PG-2026-000002.pdf");
    expect(zipPath("", "open", "../x")).toBe("Firma/offen/x.pdf");
  });
  it("names the file and writes a read-me", () => {
    expect(exportFileName("2026-11", "PG")).toBe("Rechnungen-2026-11-PG.zip");
    expect(exportFileName("2026-11", null)).toBe("Rechnungen-2026-11.zip");
    expect(exportReadme("November 2026", { paid: 3, open: 1, cancelled: 0, storno: 0 }, new Date("2026-12-01T09:00:00Z"))).toContain("bezahlt/           3");
  });
  it("round-trips through fflate", () => {
    const z = zipSync({ "rechnungen.csv": strToU8(exportCsv([row()])) });
    expect(strFromU8(unzipSync(z)["rechnungen.csv"])).toContain("PG-2026-000001");
  });
});
