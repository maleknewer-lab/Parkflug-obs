// Sending e-mails (Phase 6.1). Every message is written to the `Message` table (also when it is skipped
// because of the brand's test mode) and to the booking history. Sending never throws: a failed or
// skipped message must never block a payment, a check-out or a cancellation.
import type { MessageChannel, Prisma } from "@prisma/client";
import { appBaseUrl } from "@/lib/app-url";
import { absoluteAssetUrl } from "@/lib/brand/look";
import { cancellationPolicy } from "@/lib/booking";
import { withContact } from "@/lib/booking/contact";
import { db } from "@/lib/db";
import { activeInvoice } from "@/lib/invoices";
import { invoiceFileName, renderInvoicePdf } from "@/lib/invoices/pdf";
import { logoForInvoice } from "@/lib/invoices/logo";
import { formatBerlin } from "@/lib/pricing";
import { formatEuro } from "@/lib/rates/form";
import { mailTransport, smtpReady } from "./mailer";
import { reviewDue, unsubscribeUrl } from "./unsubscribe";
import { qrPng } from "./qr";
import { bookingQrText, contactOf, deliveryDecision, liveAllowed, resolveSender, systemSender } from "./rules";
import { sendWaMessage } from "@/lib/whatsapp/client";
import { cancellationNote, helloWorldPayload, templateBody, templatePayload, toWaNumber, type TemplateKey } from "@/lib/whatsapp/rules";
import {
  bookingConfirmationMail,
  arrivalReminderMail,
  offerMail,
  reviewMail,
  cancellationMail,
  handoverMail,
  invoiceMail,
  staffLinkMail,
  testMail,
  type Mail,
  type MailFooter,
} from "./templates";

export type SendResult = { status: "sent" | "skipped" | "failed"; reason?: string; messageId?: string };

type BrandForMail = Prisma.BrandGetPayload<{ include: { company: true } }>;
type Attachment = { filename: string; content: Buffer; contentType: string; cid?: string };

const PAY: Record<string, string> = { CASH: "Bar", EC: "EC-Karte", ONLINE: "Online", PARTNER: "über den Partner" };
const euro = (cents: number) => `${formatEuro(cents)} €`;

function footerOf(brand: BrandForMail, phone: string | null, replyTo: string | null, base: string | null): MailFooter {
  return {
    brandName: brand.name,
    logoUrl: absoluteAssetUrl(brand.logoEmailUrl, base),
    companyName: brand.company?.name ?? null,
    companyAddress: brand.company?.address?.replace(/\s*\n\s*/g, ", ") ?? null,
    phone,
    replyTo,
    impressumUrl: brand.impressumUrl,
    privacyUrl: brand.privacyUrl,
    termsUrl: brand.termsUrl,
  };
}

function systemFooter(): MailFooter {
  const name = process.env.SYSTEM_MAIL_NAME?.trim() || "Park Operations";
  return { brandName: name, companyName: null, companyAddress: null, phone: null, replyTo: null, impressumUrl: null, privacyUrl: null, termsUrl: null };
}

function senderOf(brand: BrandForMail) {
  return resolveSender({ brand, company: brand.company }, process.env);
}

const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 300);

/** The one place an e-mail leaves the system: test-mode check, Message log, SMTP, booking history. */
async function deliver(args: {
  brand: BrandForMail | null; // null = system e-mail to staff (no test mode, system sender)
  kind: string;
  to: string | null | undefined;
  build: (footer: MailFooter) => Mail | Promise<Mail>;
  attachments?: () => Promise<Attachment[]>;
  bookingId?: string | null;
  customerId?: string | null;
  invoiceId?: string | null;
  userId?: string | null;
  bypassMode?: boolean; // admin test e-mail to an address typed by hand
  redact?: string; // secret (e.g. a password link) that must not be stored in the Message log
  headers?: Record<string, string>; // e.g. List-Unsubscribe
  campaignId?: string | null;
}): Promise<SendResult> {
  const channel: MessageChannel = "EMAIL";
  const to = (args.to ?? "").trim();
  let result: SendResult;
  let mail: Mail | null = null;
  let messageRowId: string | null = null;
  try {
    const brand = args.brand;
    const decision =
      args.bypassMode || !brand
        ? to
          ? ({ send: true, live: false } as const)
          : ({ send: false, reason: "Kein Empfänger hinterlegt" } as const)
        : deliveryDecision({
            mode: brand.messageMode,
            allowLive: liveAllowed(process.env),
            testRecipients: brand.testRecipients,
            channel,
            to,
          });
    const sender = brand ? senderOf(brand) : systemSender(process.env);
    const footer = brand
      ? footerOf(brand, "error" in sender ? null : sender.phone, "error" in sender ? null : sender.replyTo, await appBaseUrl())
      : systemFooter();
    mail = await args.build(footer);

    const row = await db.message.create({
      data: {
        channel,
        kind: args.kind,
        to: to || "—",
        subject: mail.subject,
        body: args.redact ? mail.text.split(args.redact).join("[Link entfernt]") : mail.text,
        status: "queued",
        brandId: brand?.id ?? null,
        bookingId: args.bookingId ?? null,
        customerId: args.customerId ?? null,
        invoiceId: args.invoiceId ?? null,
        userId: args.userId ?? null,
        campaignId: args.campaignId ?? null,
      },
      select: { id: true },
    });
    messageRowId = row.id;

    if (!decision.send) result = { status: "skipped", reason: decision.reason };
    else if ("error" in sender) result = { status: "failed", reason: sender.error };
    else if (!smtpReady()) result = { status: "failed", reason: "SMTP-Variablen fehlen auf dem Server (siehe Tarife & Preise → Nachrichten)" };
    else {
      const info = await mailTransport().sendMail({
        from: sender.from,
        to,
        replyTo: sender.replyTo ?? undefined,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        attachments: args.attachments ? await args.attachments() : undefined,
        headers: args.headers,
      });
      result = { status: "sent", messageId: info.messageId };
    }
  } catch (e) {
    console.error(`[mail] ${args.kind} failed:`, e);
    result = { status: "failed", reason: short(e) };
  }

  try {
    if (messageRowId) {
      await db.message.update({
        where: { id: messageRowId },
        data: {
          status: result.status,
          error: result.reason ?? null,
          providerId: result.messageId ?? null,
          sentAt: result.status === "sent" ? new Date() : null,
        },
      });
    }
    if (args.bookingId) {
      await db.activityLog.create({
        data: {
          userId: args.userId ?? null,
          bookingId: args.bookingId,
          entity: "Message",
          entityId: messageRowId ?? args.bookingId,
          action: result.status === "sent" ? "email_sent" : result.status === "skipped" ? "email_skipped" : "email_failed",
          changes: {
            kind: { from: null, to: args.kind },
            to: { from: null, to: to || null },
            ...(result.reason ? { reason: { from: null, to: result.reason } } : {}),
          } as unknown as Prisma.InputJsonObject,
        },
      });
    }
  } catch (e) {
    console.error("[mail] log failed:", e);
  }
  return result;
}

// ───────── WhatsApp ─────────

/**
 * The one place a WhatsApp message leaves the system: brand switch + phone number ID, the brand's send
 * mode (test numbers in testRecipients), Message log (body = the filled-in template text), booking history.
 * The delivery status (delivered / read / failed) arrives later through /api/whatsapp/webhook.
 */
export async function deliverWhatsApp(args: {
  brand: BrandForMail;
  kind: string;
  to: string | null | undefined;
  template: TemplateKey | "hello_world";
  values?: string[];
  bookingId?: string | null;
  customerId?: string | null;
  userId?: string | null;
  bypassMode?: boolean;
}): Promise<SendResult> {
  const brand = args.brand;
  const number = toWaNumber(args.to);
  const values = args.values ?? [];
  const body = args.template === "hello_world" ? "hello_world (Meta-Testvorlage)" : templateBody(args.template, values);
  let result: SendResult;
  let rowId: string | null = null;
  try {
    const decision = args.bypassMode
      ? number
        ? ({ send: true, live: false } as const)
        : ({ send: false, reason: "Keine gültige Telefonnummer" } as const)
      : deliveryDecision({ mode: brand.messageMode, allowLive: liveAllowed(process.env), testRecipients: brand.testRecipients, channel: "WHATSAPP", to: args.to });
    const row = await db.message.create({
      data: {
        channel: "WHATSAPP",
        kind: args.kind,
        to: (args.to ?? "").trim() || "—",
        body,
        status: "queued",
        brandId: brand.id,
        bookingId: args.bookingId ?? null,
        customerId: args.customerId ?? null,
        userId: args.userId ?? null,
      },
      select: { id: true },
    });
    rowId = row.id;
    if (!brand.whatsappEnabled || !brand.whatsappPhoneNumberId) result = { status: "skipped", reason: "WhatsApp ist für diese Marke nicht eingerichtet" };
    else if (!number) result = { status: "skipped", reason: "Keine gültige Telefonnummer (mit Ländervorwahl)" };
    else if (!decision.send) result = { status: "skipped", reason: decision.reason };
    else {
      const payload = args.template === "hello_world" ? helloWorldPayload(number) : templatePayload(number, args.template, values);
      result = { status: "sent", messageId: await sendWaMessage(brand.whatsappPhoneNumberId, payload) };
    }
  } catch (e) {
    console.error(`[whatsapp] ${args.kind} failed:`, e);
    result = { status: "failed", reason: short(e) };
  }
  try {
    if (rowId) {
      await db.message.update({
        where: { id: rowId },
        data: { status: result.status, error: result.reason ?? null, providerId: result.messageId ?? null, sentAt: result.status === "sent" ? new Date() : null },
      });
    }
    if (args.bookingId) {
      await db.activityLog.create({
        data: {
          userId: args.userId ?? null,
          bookingId: args.bookingId,
          entity: "Message",
          entityId: rowId ?? args.bookingId,
          action: result.status === "sent" ? "whatsapp_sent" : result.status === "skipped" ? "whatsapp_skipped" : "whatsapp_failed",
          changes: { kind: { from: null, to: args.kind }, to: { from: null, to: args.to ?? null }, ...(result.reason ? { reason: { from: null, to: result.reason } } : {}) } as unknown as Prisma.InputJsonObject,
        },
      });
    }
  } catch (e) {
    console.error("[whatsapp] log failed:", e);
  }
  return result;
}

/** Admin test: Meta's sample template "hello_world" to a number typed by the admin. */
export async function sendTestWhatsApp(brandId: string, to: string, userId: string): Promise<SendResult> {
  const brand = await db.brand.findUnique({ where: { id: brandId }, include: { company: true } });
  if (!brand) return { status: "failed", reason: "Marke nicht gefunden" };
  return deliverWhatsApp({ brand, kind: "wa_test", to, template: "hello_world", userId, bypassMode: true });
}

// ───────── Reminder before arrival ─────────

/** Bookings to remind: confirmed, car not here yet, arrival 3–26 h away, booked at least a day ahead, not reminded yet. */
export async function sendArrivalReminders(now = new Date(), limit = 50): Promise<number> {
  const rows = await db.booking.findMany({
    where: {
      status: "confirmed",
      transferStatus: "expected",
      arrivalAt: { gte: new Date(now.getTime() + 3 * 3_600_000), lte: new Date(now.getTime() + 26 * 3_600_000) },
      messages: { none: { kind: { in: ["arrival_reminder", "wa_reminder"] } } },
      // Portal bookings get our service messages only when their channel has it switched on (Phase 8)
      OR: [{ channelId: null }, { channel: { sendServiceEmail: true } }],
    },
    include: { customer: true, brand: { include: { company: true } } },
    orderBy: { arrivalAt: "asc" },
    take: limit,
  });
  let sent = 0;
  for (const b of rows.map(withContact)) {
    if (b.arrivalAt.getTime() - b.createdAt.getTime() < 24 * 3_600_000) continue; // booked shortly before: no reminder
    const contact = contactOf({ brand: b.brand, company: b.brand.company }) ?? b.brand.name;
    let r: SendResult;
    if (b.whatsappOptInAt && b.whatsappPhone && b.brand.whatsappEnabled) {
      r = await deliverWhatsApp({
        brand: b.brand,
        kind: "wa_reminder",
        to: b.whatsappPhone,
        template: "reminder",
        values: [b.customer.firstName, b.brand.name, formatBerlin(b.arrivalAt), b.code, contact],
        bookingId: b.id,
        customerId: b.customerId,
      });
    } else {
      const base = await appBaseUrl();
      r = await deliver({
        brand: b.brand,
        kind: "arrival_reminder",
        to: b.customer.email,
        bookingId: b.id,
        customerId: b.customerId,
        build: (footer) =>
          arrivalReminderMail(
            { code: b.code, customerName: `${b.customer.firstName} ${b.customer.lastName}`.trim(), arrival: formatBerlin(b.arrivalAt), plate: b.plate, manageUrl: base ? bookingQrText(base, b.code) : null },
            footer,
          ),
      });
    }
    if (r.status === "sent") sent++;
  }
  return sent;
}

// ───────── Thank you + review (Phase 6.5) ─────────

/**
 * Review e-mails: brand switched on with a review link, booking checked out `reviewDelayHours` ago
 * (at most 7 days), website booking (the objection notice was shown in the form, UWG §7(3)), customer
 * has not objected, not sent before. Every mail carries the unsubscribe link.
 */
export async function sendReviewRequests(now = new Date(), limit = 50): Promise<number> {
  const secret = process.env.AUTH_SECRET;
  const base = await appBaseUrl();
  if (!secret || !base) return 0;
  const rows = await db.booking.findMany({
    where: {
      status: "confirmed",
      transferStatus: "departed",
      source: "WEBSITE",
      termsAcceptedAt: { not: null },
      departureAt: { gte: new Date(now.getTime() - 14 * 86_400_000) },
      brand: { reviewEnabled: true, reviewUrl: { not: null } },
      customer: { emailOptOutAt: null },
      messages: { none: { kind: { in: ["review", "wa_review"] } } },
    },
    include: {
      customer: true,
      brand: { include: { company: true } },
      activity: { where: { action: "check_out" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
    },
    orderBy: { departureAt: "asc" },
    take: 200,
  });
  let sent = 0;
  for (const b of rows.map(withContact)) {
    if (sent >= limit) break;
    const out = b.activity[0]?.createdAt;
    if (!out || !b.brand.reviewUrl || !reviewDue(out, b.brand.reviewDelayHours, now)) continue;
    // WhatsApp only with the customer's explicit marketing opt-in (Customer.smsOptInAt, never pre-ticked)
    // and the number the opt-in was given for; otherwise the e-mail (UWG §7(3)) with its unsubscribe link.
    // (contactPhone set = a different number was typed for this booking → that number has no opt-in)
    if (b.brand.whatsappEnabled && b.customer.smsOptInAt && !b.customer.smsOptOutAt && b.customer.phone && !b.contactPhone) {
      const w = await deliverWhatsApp({
        brand: b.brand,
        kind: "wa_review",
        to: b.customer.phone,
        template: "review",
        values: [b.customer.firstName, b.brand.name, b.brand.reviewUrl],
        bookingId: b.id,
        customerId: b.customerId,
      });
      if (w.status === "sent") {
        sent++;
        continue;
      }
    }
    const unsub = unsubscribeUrl(base, b.customerId, secret);
    const r = await deliver({
      brand: b.brand,
      kind: "review",
      to: b.customer.email,
      bookingId: b.id,
      customerId: b.customerId,
      headers: { "List-Unsubscribe": `<${unsub}>` },
      build: (footer) => reviewMail({ customerName: `${b.customer.firstName} ${b.customer.lastName}`.trim(), reviewUrl: b.brand.reviewUrl!, unsubscribeUrl: unsub }, footer),
    });
    if (r.status === "sent") sent++;
  }
  return sent;
}

// ───────── Booking confirmation ─────────

const bookingInclude = {
  brand: { include: { company: true } },
  customer: true,
  rate: { select: { name: true } },
  extras: { include: { extra: { select: { name: true } } } },
} satisfies Prisma.BookingInclude;

function personsText(adults: number, kids: number): string {
  const parts = [`${adults} ${adults === 1 ? "Erwachsener" : "Erwachsene"}`];
  if (kids > 0) parts.push(`${kids} ${kids === 1 ? "Kind" : "Kinder"}`);
  return parts.join(", ");
}

function seatsText(b: { seatBaby: number; seatKind: number; seatBoost: number }): string | null {
  const parts = [
    b.seatBaby ? `${b.seatBaby} × Babyschale` : null,
    b.seatKind ? `${b.seatKind} × Kindersitz` : null,
    b.seatBoost ? `${b.seatBoost} × Sitzerhöhung` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function paymentText(b: { paid: boolean; paymentMethod: string | null }): string {
  if (b.paymentMethod === "ONLINE") return b.paid ? "Online bezahlt" : "Online-Zahlung offen";
  if (b.paymentMethod === "PARTNER") return "Bezahlt über den Partner";
  if (b.paid) return `Bezahlt (${PAY[b.paymentMethod ?? ""] ?? "vor Ort"})`;
  return `Zahlung vor Ort${b.paymentMethod ? ` (${PAY[b.paymentMethod]})` : ""}`;
}

/**
 * Booking confirmation with booking code + QR code. Automatic for website bookings (cash: at once,
 * online: when the payment is confirmed); staff send it (again) from the booking page. Once a
 * confirmation was sent, the next one is an "Aktualisierte Buchungsbestätigung".
 * `attachInvoice`: attach the booking's current invoice (online payment → the invoice exists already).
 */
export async function sendBookingConfirmation(bookingId: string, opts: { userId?: string | null; attachInvoice?: boolean } = {}): Promise<SendResult> {
  try {
    const found = await db.booking.findUnique({ where: { id: bookingId }, include: bookingInclude });
    const b = found ? withContact(found) : null;
    if (!b) return { status: "failed", reason: "Buchung nicht gefunden" };
    if (b.status !== "confirmed") return { status: "skipped", reason: "Nur bestätigte Buchungen erhalten eine Bestätigung" };

    const base = await appBaseUrl();
    if (!base) return { status: "failed", reason: "PUBLIC_APP_URL fehlt" };
    const manageUrl = bookingQrText(base, b.code);
    const updated = (await db.message.count({ where: { bookingId, kind: { in: ["booking_confirmation", "booking_update"] }, status: "sent" } })) > 0;

    const invoice = opts.attachInvoice
      ? activeInvoice(
          (await db.invoice.findMany({ where: { bookingId }, include: { storno: { select: { id: true } } }, orderBy: { issuedAt: "asc" } })).map((i) => ({
            ...i,
            hasStorno: i.storno !== null,
          })),
        )
      : null;

    const policy = cancellationPolicy(b.arrivalAt, new Date(), b.brand.freeCancelHours);

    const result = await deliver({
      brand: b.brand,
      kind: updated ? "booking_update" : "booking_confirmation",
      to: b.customer.email,
      bookingId: b.id,
      customerId: b.customerId,
      invoiceId: invoice?.id ?? null,
      userId: opts.userId ?? null,
      build: (footer) =>
        bookingConfirmationMail(
          {
            updated,
            code: b.code,
            customerName: `${b.customer.firstName} ${b.customer.lastName}`.trim(),
            arrival: formatBerlin(b.arrivalAt),
            departure: formatBerlin(b.departureAt),
            rateName: b.rate.name,
            plate: b.plate,
            vehicle: b.vehicle,
            outboundFlight: b.outboundFlight,
            returnFlight: b.returnFlight,
            persons: personsText(b.adults, b.kids),
            seats: seatsText(b),
            extras: b.extras.map((e) => (e.quantity > 1 ? `${e.quantity} × ${e.extra.name}` : e.extra.name)),
            price: euro(b.priceCents),
            smallBusiness: b.brand.company?.smallBusiness ?? false,
            payment: paymentText(b),
            customerNote: b.customerNote,
            freeCancelUntil: policy.free ? formatBerlin(policy.deadline) : null,
            manageUrl,
            qrCid: "qr-booking",
            invoiceAttached: invoice?.number ?? null,
          },
          footer,
        ),
      attachments: async () => {
        const list: Attachment[] = [{ filename: `QR-${b.code}.png`, content: await qrPng(manageUrl), contentType: "image/png", cid: "qr-booking" }];
        if (invoice) list.push(await invoiceAttachment(invoice.id));
        return list;
      },
    });
    if (result.status === "sent" && invoice) await db.invoice.update({ where: { id: invoice.id }, data: { sentAt: new Date() } });
    // WhatsApp as well, when the customer agreed for this booking (never throws)
    if (b.whatsappOptInAt && b.whatsappPhone) {
      await deliverWhatsApp({
        brand: b.brand,
        kind: "wa_confirmation",
        to: b.whatsappPhone,
        template: "confirmation",
        values: [b.customer.firstName, b.brand.name, b.code, formatBerlin(b.arrivalAt), formatBerlin(b.departureAt), manageUrl],
        bookingId: b.id,
        customerId: b.customerId,
        userId: opts.userId ?? null,
      });
    }
    return result;
  } catch (e) {
    console.error("[mail] booking confirmation failed:", e);
    return { status: "failed", reason: short(e) };
  }
}

// ───────── Invoice ─────────

async function invoiceAttachment(invoiceId: string): Promise<Attachment> {
  const inv = await db.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { originalInvoice: { select: { number: true } } } });
  const pdf = await renderInvoicePdf({ ...inv, originalNumber: inv.originalInvoice?.number ?? null }, { logoPng: await logoForInvoice(inv) });
  return { filename: invoiceFileName(inv.number), content: Buffer.from(pdf), contentType: "application/pdf" };
}

/** Invoice or Stornorechnung as PDF to the customer ("Senden" button, automatic after check-out). */
export async function sendInvoiceEmail(invoiceId: string, opts: { userId?: string | null } = {}): Promise<SendResult> {
  try {
    const inv = await db.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        originalInvoice: { select: { number: true } },
        booking: { include: { customer: true, brand: { include: { company: true } } } },
      },
    });
    if (!inv) return { status: "failed", reason: "Rechnung nicht gefunden" };
    const b = withContact(inv.booking);
    const buyer = (inv.buyer ?? {}) as { email?: string | null };
    const to = b.customer.email || buyer.email || null;
    const result = await deliver({
      brand: b.brand,
      kind: "invoice",
      to,
      bookingId: b.id,
      customerId: b.customerId,
      invoiceId: inv.id,
      userId: opts.userId ?? null,
      build: (footer) =>
        invoiceMail(
          {
            number: inv.number,
            storno: inv.kind === "STORNO",
            originalNumber: inv.originalInvoice?.number ?? null,
            bookingCode: b.code,
            customerName: `${b.customer.firstName} ${b.customer.lastName}`.trim(),
            amount: euro(inv.grossCents),
            paid: inv.paidAt !== null,
          },
          footer,
        ),
      attachments: async () => [await invoiceAttachment(inv.id)],
    });
    if (result.status === "sent") await db.invoice.update({ where: { id: inv.id }, data: { sentAt: new Date() } });
    return result;
  } catch (e) {
    console.error("[mail] invoice failed:", e);
    return { status: "failed", reason: short(e) };
  }
}

/** After check-out: the current invoice goes to the customer, unless it was sent already. */
export async function sendUnsentInvoice(bookingId: string, userId: string | null): Promise<SendResult | null> {
  const rows = await db.invoice.findMany({ where: { bookingId }, include: { storno: { select: { id: true } } }, orderBy: { issuedAt: "asc" } });
  const inv = activeInvoice(rows.map((i) => ({ ...i, hasStorno: i.storno !== null })));
  if (!inv || inv.sentAt) return null;
  return sendInvoiceEmail(inv.id, { userId });
}

// ───────── Cancellation ─────────

/** Cancellation confirmation (staff or customer). Attaches the Stornorechnung created by the cancel. */
export async function sendCancellationEmail(
  bookingId: string,
  opts: { userId?: string | null; refundedCents?: number; refundPending?: boolean; stornoNumbers?: string[] } = {},
): Promise<SendResult> {
  try {
    const found = await db.booking.findUnique({ where: { id: bookingId }, include: { customer: true, brand: { include: { company: true } } } });
    const b = found ? withContact(found) : null;
    if (!b) return { status: "failed", reason: "Buchung nicht gefunden" };
    if (b.status !== "cancelled") return { status: "skipped", reason: "Buchung ist nicht storniert" };
    const storno = opts.stornoNumbers?.length
      ? await db.invoice.findFirst({ where: { bookingId, kind: "STORNO", number: { in: opts.stornoNumbers } }, orderBy: { issuedAt: "desc" } })
      : null;
    const result = await deliver({
      brand: b.brand,
      kind: "cancellation",
      to: b.customer.email,
      bookingId: b.id,
      customerId: b.customerId,
      invoiceId: storno?.id ?? null,
      userId: opts.userId ?? null,
      build: (footer) =>
        cancellationMail(
          {
            code: b.code,
            customerName: `${b.customer.firstName} ${b.customer.lastName}`.trim(),
            arrival: formatBerlin(b.arrivalAt),
            free: b.cancelFree !== false,
            refund: opts.refundedCents ? euro(opts.refundedCents) : null,
            refundPending: !!opts.refundPending,
            stornoAttached: storno?.number ?? null,
          },
          footer,
        ),
      attachments: storno ? async () => [await invoiceAttachment(storno.id)] : undefined,
    });
    if (result.status === "sent" && storno) await db.invoice.update({ where: { id: storno.id }, data: { sentAt: new Date() } });
    // WhatsApp as well, when the customer agreed for this booking (Phase 7, template buchung_storniert)
    if (b.whatsappOptInAt && b.whatsappPhone && b.brand.whatsappEnabled) {
      await deliverWhatsApp({
        brand: b.brand,
        kind: "wa_cancellation",
        to: b.whatsappPhone,
        template: "cancellation",
        values: [
          b.customer.firstName,
          b.code,
          b.brand.name,
          formatBerlin(b.arrivalAt),
          cancellationNote({ free: b.cancelFree !== false, refund: opts.refundedCents ? euro(opts.refundedCents) : null, refundPending: !!opts.refundPending }),
          contactOf({ brand: b.brand, company: b.brand.company }) ?? b.brand.name,
        ],
        bookingId: b.id,
        customerId: b.customerId,
        userId: opts.userId ?? null,
      });
    }
    return result;
  } catch (e) {
    console.error("[mail] cancellation failed:", e);
    return { status: "failed", reason: short(e) };
  }
}

// ───────── Handover protocol (after check-in) ─────────

/** Übergabeprotokoll to the customer after the check-in (automatic; staff can send it again). */
export async function sendHandoverProtocol(bookingId: string, opts: { userId?: string | null } = {}): Promise<SendResult> {
  try {
    const found = await db.booking.findUnique({
      where: { id: bookingId },
      include: {
        customer: true,
        brand: { include: { company: true } },
        handover: { include: { createdBy: { select: { name: true } } } },
      },
    });
    const b = found ? withContact(found) : null;
    if (!b) return { status: "failed", reason: "Buchung nicht gefunden" };
    const p = b.handover;
    if (!p) return { status: "skipped", reason: "Noch kein Check-in" };
    const sig = p.signatureUrl?.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/)?.[1] ?? null;
    const result = await deliver({
      brand: b.brand,
      kind: "handover",
      to: b.customer.email,
      bookingId: b.id,
      customerId: b.customerId,
      userId: opts.userId ?? null,
      build: (footer) =>
        handoverMail(
          {
            code: b.code,
            customerName: `${b.customer.firstName} ${b.customer.lastName}`.trim(),
            plate: b.plate,
            vehicle: b.vehicle,
            checkedInAt: formatBerlin(p.createdAt),
            mileage: p.mileage !== null ? `${p.mileage.toLocaleString("de-DE")} km` : null,
            receivedBy: p.createdBy.name.split(/\s+/)[0] ?? p.createdBy.name,
            pickup: formatBerlin(b.departureAt),
            payment: paymentText(b),
            signatureCid: sig ? "signature" : null,
          },
          footer,
        ),
      attachments: sig ? async () => [{ filename: "Unterschrift.png", content: Buffer.from(sig, "base64"), contentType: "image/png", cid: "signature" }] : undefined,
    });
    if (result.status === "sent") await db.handoverProtocol.update({ where: { id: p.id }, data: { emailedAt: new Date() } });
    return result;
  } catch (e) {
    console.error("[mail] handover failed:", e);
    return { status: "failed", reason: short(e) };
  }
}

// ───────── Staff: invitation / password link ─────────

/** System e-mail with a one-time link to set a password (no brand, no test mode). */
export async function sendStaffLink(args: {
  user: { id: string; name: string; email: string };
  purpose: "invite" | "reset";
  link: string;
  hours: number;
  role: string;
  adminId: string;
}): Promise<SendResult> {
  return deliver({
    brand: null,
    kind: args.purpose === "invite" ? "staff_invite" : "staff_reset",
    to: args.user.email,
    userId: args.adminId,
    redact: args.link,
    build: (footer) => staffLinkMail({ name: args.user.name, purpose: args.purpose, link: args.link, hours: args.hours, role: args.role }, footer),
  });
}

// ───────── Test ─────────

/** Admin → Tarife & Preise → Nachrichten: a test e-mail to an address typed by the admin. */
export async function sendTestEmail(brandId: string, to: string, userId: string): Promise<SendResult> {
  const brand = await db.brand.findUnique({ where: { id: brandId }, include: { company: true } });
  if (!brand) return { status: "failed", reason: "Marke nicht gefunden" };
  const sender = senderOf(brand);
  return deliver({
    brand,
    kind: "test",
    to,
    userId,
    bypassMode: true,
    build: (footer) => testMail(footer, "error" in sender ? "?" : sender.fromAddress),
  });
}

export const SEND_RESULT_TEXT = (r: SendResult, what: string) =>
  r.status === "sent" ? `${what} gesendet` : r.status === "skipped" ? `${what} nicht gesendet: ${r.reason}` : `${what} fehlgeschlagen: ${r.reason}`;

// ───────── Campaigns "Angebote senden" (Phase 7.5) ─────────

/** E-mail of one campaign to one customer (or a test to the admin: bypassMode, no campaign row link). */
export async function sendOfferEmail(args: {
  brand: BrandForMail & { slug: string };
  to: string;
  subject: string;
  body: string;
  customerId: string | null;
  campaignId: string | null;
  userId?: string | null;
  test?: boolean;
}): Promise<SendResult> {
  const secret = process.env.AUTH_SECRET;
  const base = await appBaseUrl();
  if (!secret || !base) return { status: "failed", reason: "AUTH_SECRET oder App-Adresse fehlt (Abmeldelink)" };
  const unsub = args.customerId ? unsubscribeUrl(base, args.customerId, secret) : `${base}/unsubscribe/test`;
  return deliver({
    brand: args.brand,
    kind: args.test ? "campaign_test" : "campaign",
    to: args.to,
    customerId: args.customerId,
    campaignId: args.campaignId,
    userId: args.userId ?? null,
    bypassMode: !!args.test,
    headers: { "List-Unsubscribe": `<${unsub}>` },
    build: (footer) => offerMail({ subject: args.subject, body: args.body, bookUrl: `${base}/book/${args.brand.slug}`, unsubscribeUrl: unsub }, footer),
  });
}
