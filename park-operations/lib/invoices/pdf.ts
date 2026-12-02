// Invoice PDF (A4) built with pdf-lib from the invoice's stored snapshots (seller, buyer, service, lines).
// An invoice is never edited, so the PDF is generated on demand and is the same every time
// (only the "paid" note follows Invoice.paidAt). Standard Helvetica (WinAnsi): characters it cannot print
// are replaced, so unusual input can never break the PDF.

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { berlinDateKey } from "@/lib/pricing/dates";
import { formatVatRate, readLines } from "./rules";

export type InvoiceForPdf = {
  number: string;
  kind: "INVOICE" | "STORNO";
  issuedAt: Date;
  paidAt: Date | null;
  vatRateBp: number;
  netCents: number;
  vatCents: number;
  grossCents: number;
  lines: unknown;
  seller: unknown;
  buyer: unknown;
  service: unknown;
  reason: string | null;
  originalNumber: string | null;
};

type Seller = {
  brandName?: string; logo?: string | null; name?: string; address?: string | null; taxNo?: string | null; vatId?: string | null;
  email?: string | null; phone?: string | null; bankName?: string | null; iban?: string | null; bic?: string | null; footer?: string | null; smallBusiness?: boolean;
};
export const SMALL_BUSINESS_NOTE = "Umsatzsteuerfreie Leistungen gemäß § 19 UStG";

type Buyer = { name?: string; contact?: string | null; address?: string | null; vatId?: string | null };
type Service = { bookingCode?: string; plate?: string; rateName?: string; arrivalAt?: string; departureAt?: string; days?: number };

const obj = <T,>(v: unknown): T => (v && typeof v === "object" ? (v as T) : ({} as T));

/** 1234 → "12,34 €", -500 → "-5,00 €", thousands with a dot. */
export function euro(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}${whole},${String(abs % 100).padStart(2, "0")} €`;
}

/** "2026-12-01" → "01.12.2026" (Berlin calendar day). */
export function germanDate(d: Date): string {
  const [y, m, day] = berlinDateKey(d).split("-");
  return `${day}.${m}.${y}`;
}

export function invoiceFileName(number: string): string {
  return `Rechnung-${number.replace(/[^A-Za-z0-9-]/g, "")}.pdf`;
}

const INK = rgb(0.12, 0.15, 0.2);
const MUTED = rgb(0.42, 0.45, 0.5);
const LINE = rgb(0.82, 0.84, 0.87);

/** `logoPng` = the brand logo (PNG/JPG bytes, see lib/invoices/logo.ts); without it the brand name is printed. */
export async function renderInvoicePdf(inv: InvoiceForPdf, opts: { logoPng?: Uint8Array | null } = {}): Promise<Uint8Array> {
  const seller = obj<Seller>(inv.seller);
  const buyer = obj<Buyer>(inv.buyer);
  const service = obj<Service>(inv.service);
  const lines = readLines(inv.lines);
  const storno = inv.kind === "STORNO";

  const doc = await PDFDocument.create();
  doc.setTitle(`${storno ? "Stornorechnung" : "Rechnung"} ${inv.number}`);
  doc.setAuthor(seller.name ?? "");
  doc.setCreationDate(inv.issuedAt);
  doc.setModificationDate(inv.issuedAt);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  // Characters the standard font cannot encode are replaced by "?" (checked once per character)
  const ok = new Map<string, boolean>();
  const safe = (s: string) =>
    Array.from(s.replace(/\r/g, "").replace(/[→]/g, "->").replace(/[‚„“”]/g, '"'))
      .map((ch) => {
        if (!ok.has(ch)) {
          try {
            font.encodeText(ch);
            ok.set(ch, true);
          } catch {
            ok.set(ch, false);
          }
        }
        return ok.get(ch) ? ch : "?";
      })
      .join("");

  const W = 595.28;
  const H = 841.89;
  const L = 56;
  const R = W - 56;
  let page: PDFPage = doc.addPage([W, H]);

  const text = (s: string, x: number, y: number, o: { size?: number; f?: PDFFont; color?: typeof INK; right?: boolean } = {}) => {
    const size = o.size ?? 10;
    const f = o.f ?? font;
    const t = safe(s);
    const dx = o.right ? f.widthOfTextAtSize(t, size) : 0;
    page.drawText(t, { x: x - dx, y, size, font: f, color: o.color ?? INK });
  };
  /** Wraps a text to a width; returns the lines. */
  const wrap = (s: string, width: number, size: number, f: PDFFont = font): string[] => {
    const out: string[] = [];
    for (const para of safe(s).split("\n")) {
      let cur = "";
      for (const word of para.split(/\s+/)) {
        const next = cur ? `${cur} ${word}` : word;
        if (f.widthOfTextAtSize(next, size) <= width || !cur) cur = next;
        else {
          out.push(cur);
          cur = word;
        }
      }
      out.push(cur);
    }
    return out;
  };
  const hr = (y: number) => page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.6, color: LINE });

  // ── Header: brand name on top, seller company below; document title on the right
  let y = H - 64;
  const logo = await embedLogo(doc, opts.logoPng);
  if (logo) {
    // Logo 30 pt high (max. 220 pt wide), its baseline where the brand name would stand
    const scale = Math.min(30 / logo.height, 220 / logo.width);
    page.drawImage(logo, { x: L, y: y - 6, width: logo.width * scale, height: logo.height * scale });
  } else {
    text(seller.brandName ?? seller.name ?? "", L, y, { size: 20, f: bold });
  }
  text(storno ? "Stornorechnung" : "Rechnung", R, y, { size: 16, f: bold, right: true });
  y -= 18;
  const sellerLine = [seller.name, ...(seller.address ?? "").split("\n")].filter((s) => s && s.trim()).join(" · ");
  for (const l of wrap(sellerLine, 300, 8.5)) {
    text(l, L, y, { size: 8.5, color: MUTED });
    y -= 11;
  }

  // Right column: number, date, booking
  let ry = H - 86;
  const meta: [string, string][] = [
    ["Nummer", inv.number],
    ["Datum", germanDate(inv.issuedAt)],
    ...(service.bookingCode ? ([["Buchung", service.bookingCode]] as [string, string][]) : []),
    ...(storno && inv.originalNumber ? ([["Zu Rechnung", inv.originalNumber]] as [string, string][]) : []),
  ];
  for (const [k, v] of meta) {
    text(k, R - 130, ry, { size: 9, color: MUTED });
    text(v, R, ry, { size: 9, f: bold, right: true });
    ry -= 13;
  }

  // ── Buyer
  y = Math.min(y, ry) - 24;
  text("Rechnungsempfänger", L, y, { size: 8.5, color: MUTED });
  y -= 14;
  const buyerLines = [
    buyer.name ?? "",
    ...(buyer.contact ? [`z. Hd. ${buyer.contact}`] : []),
    ...(buyer.address ?? "").split(/\n|,\s*/),
    ...(buyer.vatId ? [`USt-IdNr.: ${buyer.vatId}`] : []),
  ].filter((s) => s.trim());
  buyerLines.forEach((l, i) => {
    text(l, L, y, { size: 10.5, f: i === 0 ? bold : font });
    y -= 14;
  });

  // ── Service
  y -= 12;
  const period =
    service.arrivalAt && service.departureAt
      ? `${germanDate(new Date(service.arrivalAt))} – ${germanDate(new Date(service.departureAt))}${service.days ? ` (${service.days} ${service.days === 1 ? "Tag" : "Tage"})` : ""}`
      : "";
  const serviceRows: [string, string][] = [
    ["Leistung", `Parken${service.rateName ? ` · ${service.rateName}` : ""}`],
    ...(period ? ([["Leistungszeitraum", period]] as [string, string][]) : []),
    ...(service.plate ? ([["Kennzeichen", service.plate]] as [string, string][]) : []),
    ...(storno && inv.reason ? ([["Grund", inv.reason]] as [string, string][]) : []),
  ];
  for (const [k, v] of serviceRows) {
    text(k, L, y, { size: 9, color: MUTED });
    const vl = wrap(v, R - L - 110, 9.5);
    vl.forEach((l, i) => text(l, L + 110, y - i * 12, { size: 9.5 }));
    y -= 12 * vl.length + 3;
  }

  // ── Lines table
  y -= 16;
  const cQty = R - 190;
  const cUnit = R - 95;
  text("Beschreibung", L, y, { size: 8.5, f: bold, color: MUTED });
  text("Menge", cQty, y, { size: 8.5, f: bold, color: MUTED, right: true });
  text("Einzelpreis", cUnit, y, { size: 8.5, f: bold, color: MUTED, right: true });
  text("Betrag", R, y, { size: 8.5, f: bold, color: MUTED, right: true });
  y -= 7;
  hr(y);
  y -= 15;
  for (const l of lines) {
    const desc = wrap(l.label, cQty - L - 50, 10);
    if (y - 12 * desc.length < 150) {
      page = doc.addPage([W, H]);
      y = H - 64;
    }
    desc.forEach((d, i) => text(d, L, y - i * 12, { size: 10 }));
    text(String(l.quantity), cQty, y, { size: 10, right: true });
    text(euro(l.unitCents), cUnit, y, { size: 10, right: true });
    text(euro(l.totalCents), R, y, { size: 10, right: true });
    y -= 12 * desc.length + 6;
  }
  hr(y + 2);

  // ── Totals
  y -= 16;
  const tot = (k: string, v: string, strong = false) => {
    text(k, R - 95, y, { size: strong ? 11 : 10, f: strong ? bold : font, right: true });
    text(v, R, y, { size: strong ? 11 : 10, f: strong ? bold : font, right: true });
    y -= strong ? 18 : 14;
  };
  if (!seller.smallBusiness) {
    tot("Nettobetrag", euro(inv.netCents));
    tot(`zzgl. MwSt. ${formatVatRate(inv.vatRateBp)}`, euro(inv.vatCents));
  }
  tot(storno ? "Gutschrift gesamt" : "Gesamtbetrag", euro(inv.grossCents), true);
  if (seller.smallBusiness) {
    y -= 4;
    text(SMALL_BUSINESS_NOTE, L, y, { size: 10 });
    y -= 14;
  }

  // ── Payment note
  y -= 10;
  const note = storno
    ? `Diese Stornorechnung hebt die Rechnung ${inv.originalNumber ?? ""} auf. Bereits gezahlte Beträge werden erstattet bzw. verrechnet.`
    : inv.paidAt
      ? `Der Betrag wurde am ${germanDate(inv.paidAt)} bezahlt. Vielen Dank!`
      : seller.iban
        ? `Bitte zahlen Sie den Betrag vor Ort oder per Überweisung auf das unten genannte Konto unter Angabe der Rechnungsnummer ${inv.number}.`
        : "Bitte zahlen Sie den Betrag vor Ort.";
  for (const l of wrap(note, R - L, 9.5)) {
    text(l, L, y, { size: 9.5 });
    y -= 13;
  }

  // ── Footer (every page): seller data required on invoices (§14 UStG)
  const foot = [
    [seller.name, ...(seller.address ?? "").split("\n")].filter((s) => s && s.trim()).join(" · "),
    [seller.taxNo ? `Steuernummer: ${seller.taxNo}` : "", seller.vatId ? `USt-IdNr.: ${seller.vatId}` : "", seller.email ?? "", seller.phone ?? ""].filter(Boolean).join(" · "),
    [seller.bankName ?? "", seller.iban ? `IBAN: ${seller.iban}` : "", seller.bic ? `BIC: ${seller.bic}` : ""].filter(Boolean).join(" · "),
    seller.footer ?? "",
  ].filter((s) => s.trim());
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    let fy = 40 + 10 * Math.max(0, foot.flatMap((f) => wrap(f, R - L, 7.5)).length - 1);
    page.drawLine({ start: { x: L, y: fy + 14 }, end: { x: R, y: fy + 14 }, thickness: 0.6, color: LINE });
    for (const f of foot) {
      for (const l of wrap(f, R - L, 7.5)) {
        text(l, L, fy, { size: 7.5, color: MUTED });
        fy -= 10;
      }
    }
    if (pages.length > 1) text(`Seite ${i + 1} von ${pages.length}`, R, 24, { size: 7.5, color: MUTED, right: true });
  });

  return doc.save({ useObjectStreams: false });
}

// A broken or unsupported image never stops the invoice: then the brand name is printed instead.
async function embedLogo(doc: PDFDocument, bytes: Uint8Array | null | undefined) {
  if (!bytes || bytes.length < 8) return null;
  try {
    const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if (png) return await doc.embedPng(bytes);
    if (jpg) return await doc.embedJpg(bytes);
  } catch (e) {
    console.error("[invoice-pdf] logo could not be embedded:", e instanceof Error ? e.message : e);
  }
  return null;
}
