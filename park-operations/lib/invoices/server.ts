// Invoice issuing (database side). The rules live in ./rules.ts (pure, unit-tested).
//
// GoBD: numbers are gap-free per company and year. The counter row is incremented with
// INSERT … ON CONFLICT DO UPDATE … RETURNING inside the same transaction as the invoice insert: the row
// lock serialises concurrent invoices of one company, and a failed insert rolls the counter back.
// The booking row is locked too (SELECT … FOR UPDATE), so two triggers can never invoice a booking twice.
// Invoices are never deleted; a correction is a storno invoice (one per invoice, unique in the database).

import type { Prisma } from "@prisma/client";
import { withContact } from "@/lib/booking/contact";
import { db } from "@/lib/db";
import { calendarDaysInclusive } from "@/lib/pricing/dates";
import {
  formatInvoiceNumber,
  invoiceLines,
  invoiceYear,
  manualCreateError,
  planInvoice,
  readLines,
  splitVat,
  stornoLines,
  type InvoicePlan,
  type InvoiceRow,
} from "./rules";

type Tx = Prisma.TransactionClient;

export class InvoiceError extends Error {}

export const INVOICE_ERROR_TEXT = {
  no_company: "Die Marke ist keiner Firma zugeordnet (Verwaltung → Firmen)",
  no_prefix: "Die Firma hat noch kein Rechnungskürzel (Verwaltung → Firmen)",
} as const;

const bookingInclude = {
  brand: { include: { company: true } },
  customer: true,
  rate: { select: { name: true } },
  invoices: { include: { storno: { select: { id: true } } }, orderBy: { issuedAt: "asc" } },
  activity: { where: { action: "check_out" }, select: { changes: true } },
} satisfies Prisma.BookingInclude;

type LoadedBooking = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;

async function lockAndLoad(tx: Tx, bookingId: string): Promise<LoadedBooking | null> {
  await tx.$queryRaw`SELECT 1 FROM "Booking" WHERE "id" = ${bookingId} FOR UPDATE`;
  const b = await tx.booking.findUnique({ where: { id: bookingId }, include: bookingInclude });
  return b ? withContact(b) : null; // invoice recipient = the name typed with this booking
}

const rowsOf = (b: LoadedBooking): InvoiceRow[] =>
  b.invoices.map((i) => ({ id: i.id, kind: i.kind, grossCents: i.grossCents, paidAt: i.paidAt, hasStorno: i.storno !== null }));

function overstayFees(b: LoadedBooking): number {
  let sum = 0;
  for (const a of b.activity) {
    const to = (a.changes as { overstayFeeCents?: { to?: unknown } } | null)?.overstayFeeCents?.to;
    if (typeof to === "number" && Number.isInteger(to)) sum += to;
  }
  return sum;
}

/**
 * Next number of a company's series. A transaction-scoped advisory lock per company is taken FIRST and the
 * issue time is read after it, so invoice dates always follow the number order (also at New Year).
 */
async function nextNumber(tx: Tx, companyId: string, prefix: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"invoice:" + companyId}))`;
  const issuedAt = new Date();
  const year = invoiceYear(issuedAt);
  const rows = await tx.$queryRaw<{ last: number }[]>`
    INSERT INTO "InvoiceCounter" ("companyId", "year", "last") VALUES (${companyId}, ${year}, 1)
    ON CONFLICT ("companyId", "year") DO UPDATE SET "last" = "InvoiceCounter"."last" + 1
    RETURNING "last"`;
  const seq = Number(rows[0].last);
  return { year, seq, issuedAt, number: formatInvoiceNumber(prefix, year, seq) };
}

function companyOf(b: LoadedBooking) {
  const c = b.brand.company;
  if (!c) throw new InvoiceError(INVOICE_ERROR_TEXT.no_company);
  if (!c.invoicePrefix) throw new InvoiceError(INVOICE_ERROR_TEXT.no_prefix);
  return { ...c, invoicePrefix: c.invoicePrefix };
}

async function issueInvoice(tx: Tx, b: LoadedBooking, userId: string | null) {
  const company = companyOf(b);
  const { year, seq, number, issuedAt: now } = await nextNumber(tx, company.id, company.invoicePrefix);
  const days = calendarDaysInclusive(b.arrivalAt, b.departureAt);
  const lines = invoiceLines({ breakdown: b.priceBreakdown, priceCents: b.priceCents, overstayFeeCents: overstayFees(b), days });
  // Kleinunternehmer (§ 19 UStG): no VAT on the invoice, whatever the brand's VAT rate says
  const vatRateBp = company.smallBusiness ? 0 : b.brand.vatRateBp;
  const { netCents, vatCents } = splitVat(b.priceCents, vatRateBp);
  const fullName = `${b.customer.firstName} ${b.customer.lastName}`.trim();
  const companyName = b.billingCompany || b.customer.company || null;
  return tx.invoice.create({
    data: {
      number,
      kind: "INVOICE",
      companyId: company.id,
      year,
      seq,
      brandId: b.brandId,
      bookingId: b.id,
      vatRateBp,
      netCents,
      vatCents,
      grossCents: b.priceCents,
      lines: lines as unknown as Prisma.InputJsonArray,
      seller: {
        brandName: b.brand.name,
        // PNG logo printed on top (lib/invoices/logo.ts); stored with the invoice so its PDF never changes
        logo: b.brand.logoEmailUrl ?? null,
        name: company.name,
        address: company.address,
        taxNo: company.taxNo,
        vatId: company.vatId,
        email: company.email,
        phone: company.phone,
        bankName: company.bankName,
        iban: company.iban,
        bic: company.bic,
        footer: company.invoiceFooter,
        smallBusiness: company.smallBusiness,
      },
      buyer: {
        name: companyName ?? fullName,
        contact: companyName ? b.billingContact || fullName : null,
        address: b.billingAddress,
        vatId: b.billingVatId,
        email: b.customer.email,
      },
      service: {
        bookingCode: b.code,
        plate: b.plate,
        rateName: b.rate.name,
        arrivalAt: b.arrivalAt.toISOString(),
        departureAt: b.departureAt.toISOString(),
        days,
      },
      createdById: userId,
      issuedAt: now,
      paidAt: b.paid ? now : null,
    },
  });
}

async function issueStorno(tx: Tx, invoiceId: string, userId: string | null, reason: string) {
  const orig = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { company: true } });
  if (orig.kind !== "INVOICE") throw new InvoiceError("Eine Stornorechnung kann nicht storniert werden");
  if (!orig.company.invoicePrefix) throw new InvoiceError(INVOICE_ERROR_TEXT.no_prefix);
  // Same company (and so the same number series) as the original, even if the brand has moved since
  const { year, seq, number, issuedAt: now } = await nextNumber(tx, orig.companyId, orig.company.invoicePrefix);
  return tx.invoice.create({
    data: {
      number,
      kind: "STORNO",
      companyId: orig.companyId,
      year,
      seq,
      brandId: orig.brandId,
      bookingId: orig.bookingId,
      originalInvoiceId: orig.id, // unique: a second storno of the same invoice fails
      vatRateBp: orig.vatRateBp,
      netCents: -orig.netCents,
      vatCents: -orig.vatCents,
      grossCents: -orig.grossCents,
      lines: stornoLines(readLines(orig.lines)) as unknown as Prisma.InputJsonArray,
      seller: orig.seller as Prisma.InputJsonObject,
      buyer: orig.buyer as Prisma.InputJsonObject,
      service: orig.service as Prisma.InputJsonObject,
      reason,
      createdById: userId,
      issuedAt: now,
      paidAt: null,
    },
  });
}

const logInvoice = (tx: Tx, userId: string | null, bookingId: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) =>
  tx.activityLog.create({
    data: { userId, bookingId, entity: "Booking", entityId: bookingId, action, changes: changes as unknown as Prisma.InputJsonObject },
  });

export type SyncResult = { plan: InvoicePlan["action"]; numbers: string[]; error?: string };

/**
 * Brings the invoices of a booking in line with it (automatic triggers: online payment confirmed,
 * cash/EC at check-in, check-out, free cancellation). Never throws: a failure is logged on the booking
 * (`invoice_failed`) so the triggering action (payment, check-out …) is never blocked by an invoice.
 * `onlyStorno`: used after a cancellation — cancel a now-wrong invoice, but never create a new one.
 */
export async function syncBookingInvoice(bookingId: string, userId: string | null, opts: { onlyStorno?: boolean } = {}): Promise<SyncResult> {
  try {
    return await db.$transaction(async (tx) => {
      const b = await lockAndLoad(tx, bookingId);
      if (!b) return { plan: "none" as const, numbers: [] };
      const plan = planInvoice(b, rowsOf(b));
      const numbers: string[] = [];
      switch (plan.action) {
        case "none":
          break;
        case "mark_paid":
          if (opts.onlyStorno) break;
          await tx.invoice.update({ where: { id: plan.invoiceId }, data: { paidAt: new Date() } });
          break;
        case "storno": {
          const s = await issueStorno(tx, plan.invoiceId, userId, b.status === "cancelled" ? "Buchung kostenlos storniert" : "Preis 0 €");
          numbers.push(s.number);
          await logInvoice(tx, userId, b.id, "invoice_storno", { invoice: { from: null, to: s.number }, reason: { from: null, to: s.reason } });
          break;
        }
        case "reissue": {
          if (opts.onlyStorno) break;
          const s = await issueStorno(tx, plan.invoiceId, userId, "Betrag geändert – neue Rechnung");
          const inv = await issueInvoice(tx, b, userId);
          numbers.push(s.number, inv.number);
          await logInvoice(tx, userId, b.id, "invoice_reissue", { storno: { from: null, to: s.number }, invoice: { from: null, to: inv.number } });
          break;
        }
        case "create": {
          if (opts.onlyStorno) break;
          const inv = await issueInvoice(tx, b, userId);
          numbers.push(inv.number);
          await logInvoice(tx, userId, b.id, "invoice", { invoice: { from: null, to: inv.number }, grossCents: { from: null, to: inv.grossCents } });
          break;
        }
      }
      return { plan: plan.action, numbers };
    });
  } catch (e) {
    const message = e instanceof InvoiceError ? e.message : "Unerwarteter Fehler";
    if (!(e instanceof InvoiceError)) console.error("[invoice-sync]", bookingId, e);
    await db.activityLog
      .create({
        data: {
          userId,
          bookingId,
          entity: "Booking",
          entityId: bookingId,
          action: "invoice_failed",
          changes: { error: { from: null, to: message } } as unknown as Prisma.InputJsonObject,
        },
      })
      .catch(() => undefined);
    return { plan: "none", numbers: [], error: message };
  }
}

/** "Rechnung jetzt erstellen" (staff). Throws InvoiceError with a German message. */
export async function createInvoiceManually(bookingId: string, userId: string): Promise<string> {
  return db.$transaction(async (tx) => {
    const b = await lockAndLoad(tx, bookingId);
    if (!b) throw new InvoiceError("Buchung nicht gefunden");
    const err = manualCreateError(b, rowsOf(b));
    if (err) throw new InvoiceError(err);
    const inv = await issueInvoice(tx, b, userId);
    await logInvoice(tx, userId, b.id, "invoice", { invoice: { from: null, to: inv.number }, grossCents: { from: null, to: inv.grossCents }, manual: { from: null, to: true } });
    return inv.number;
  });
}

/** "Rechnung stornieren" (staff, with reason). Throws InvoiceError with a German message. */
export async function stornoInvoiceManually(invoiceId: string, userId: string, reason: string): Promise<{ number: string; bookingId: string }> {
  return db.$transaction(async (tx) => {
    const inv = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { bookingId: true, number: true } });
    if (!inv) throw new InvoiceError("Rechnung nicht gefunden");
    await tx.$queryRaw`SELECT 1 FROM "Booking" WHERE "id" = ${inv.bookingId} FOR UPDATE`;
    const fresh = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { storno: { select: { id: true } } } });
    if (fresh.kind !== "INVOICE") throw new InvoiceError("Eine Stornorechnung kann nicht storniert werden");
    if (fresh.storno) throw new InvoiceError("Diese Rechnung ist bereits storniert");
    const s = await issueStorno(tx, invoiceId, userId, reason);
    await logInvoice(tx, userId, inv.bookingId, "invoice_storno", { invoice: { from: inv.number, to: s.number }, reason: { from: null, to: reason } });
    return { number: s.number, bookingId: inv.bookingId };
  });
}
