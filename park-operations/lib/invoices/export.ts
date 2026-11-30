// Monthly export for the tax advisor (pure, unit-tested): CSV summary and the ZIP layout.
// CSV: semicolon-separated, German decimal comma, UTF-8 with BOM, CRLF — opens directly in Excel (de-DE)
// and imports into common accounting software. Text cells that start like a formula are neutralised.

import { germanDate } from "./pdf";
import { formatVatRate, INVOICE_STATUS_LABEL, type InvoiceStatus } from "./rules";

export type ExportRow = {
  number: string;
  kind: "INVOICE" | "STORNO";
  status: InvoiceStatus;
  issuedAt: Date;
  paidAt: Date | null;
  companyName: string;
  brandName: string;
  bookingCode: string;
  buyerName: string;
  buyerVatId: string | null;
  serviceFrom: Date | null;
  serviceTo: Date | null;
  netCents: number;
  vatRateBp: number;
  vatCents: number;
  grossCents: number;
  paymentMethod: string | null;
  originalNumber: string | null;
  reason: string | null;
};

const PAY: Record<string, string> = { CASH: "Bar", EC: "EC-Karte", ONLINE: "Online (Stripe)", PARTNER: "Partner" };

/** 1234 → "12,34", -500 → "-5,00" (no thousands separator: easier to import). */
export function csvAmount(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}

/** Quotes a text cell; a leading = + - @ (or tab/CR) is prefixed with ' so spreadsheets never run it as a formula. */
export function csvText(v: string | null | undefined): string {
  let s = (v ?? "").replace(/\r?\n/g, " ");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

const HEADER = [
  "Rechnungsnummer", "Art", "Rechnungsdatum", "Status", "Bezahlt am", "Firma", "Marke", "Buchung", "Empfänger", "USt-IdNr. Empfänger",
  "Leistung von", "Leistung bis", "Netto", "MwSt.-Satz", "MwSt.", "Brutto", "Zahlart", "Bezug (Original)", "Grund",
];

export function exportCsv(rows: ExportRow[]): string {
  const lines = [HEADER.map(csvText).join(";")];
  const sum = { net: 0, vat: 0, gross: 0 };
  for (const r of rows) {
    sum.net += r.netCents;
    sum.vat += r.vatCents;
    sum.gross += r.grossCents;
    lines.push(
      [
        csvText(r.number),
        csvText(r.kind === "STORNO" ? "Stornorechnung" : "Rechnung"),
        germanDate(r.issuedAt),
        csvText(INVOICE_STATUS_LABEL[r.status]),
        r.paidAt ? germanDate(r.paidAt) : "",
        csvText(r.companyName),
        csvText(r.brandName),
        csvText(r.bookingCode),
        csvText(r.buyerName),
        csvText(r.buyerVatId),
        r.serviceFrom ? germanDate(r.serviceFrom) : "",
        r.serviceTo ? germanDate(r.serviceTo) : "",
        csvAmount(r.netCents),
        csvText(formatVatRate(r.vatRateBp)),
        csvAmount(r.vatCents),
        csvAmount(r.grossCents),
        csvText(r.paymentMethod ? PAY[r.paymentMethod] ?? r.paymentMethod : ""),
        csvText(r.originalNumber),
        csvText(r.reason),
      ].join(";"),
    );
  }
  // Totals: invoices + stornos = what is booked for the month
  lines.push("");
  lines.push([csvText(`Summe (${rows.length} Belege)`), "", "", "", "", "", "", "", "", "", "", "", csvAmount(sum.net), "", csvAmount(sum.vat), csvAmount(sum.gross), "", "", ""].join(";"));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

const FOLDER: Record<InvoiceStatus, string> = {
  paid: "bezahlt",
  open: "offen",
  cancelled: "storniert",
  storno: "stornorechnungen",
};

/** Path of an invoice PDF inside the ZIP: <prefix>/<status folder>/<number>.pdf */
export function zipPath(prefix: string, status: InvoiceStatus, number: string): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9-]/g, "");
  return `${safe(prefix) || "Firma"}/${FOLDER[status]}/${safe(number)}.pdf`;
}

/** File name of the export: Rechnungen-2026-11[-PG].zip */
export function exportFileName(month: string, prefix: string | null): string {
  return `Rechnungen-${month}${prefix ? `-${prefix.replace(/[^A-Za-z0-9]/g, "")}` : ""}.zip`;
}

/** Short German read-me inside the ZIP. */
export function exportReadme(monthLabel: string, counts: Record<InvoiceStatus, number>, createdAt: Date): string {
  return [
    `Rechnungsexport ${monthLabel}`,
    `Erstellt am ${germanDate(createdAt)}.`,
    "",
    "Ordner je Firma (Rechnungskürzel):",
    `  bezahlt/           ${counts.paid} Rechnungen (bezahlt)`,
    `  offen/             ${counts.open} Rechnungen (noch offen)`,
    `  storniert/         ${counts.cancelled} Rechnungen, die durch eine Stornorechnung aufgehoben wurden`,
    `  stornorechnungen/  ${counts.storno} Stornorechnungen (negative Beträge)`,
    "",
    "rechnungen.csv: alle Belege des Monats mit Netto, MwSt. und Brutto (Semikolon, Dezimalkomma).",
    "Der Status (bezahlt/offen/storniert) ist der Stand zum Zeitpunkt des Exports.",
    "",
  ].join("\r\n");
}
