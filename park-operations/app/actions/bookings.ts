"use server";

// Booking admin actions (admin + dispo). Every action re-checks access on the server, validates all
// input, recalculates the price on the server and writes an ActivityLog entry.

import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { allowedBrandIds, brandAllowed, requireOffice } from "@/lib/booking/auth";
import {
  cancellationOutcome,
  cancellationPolicy,
  diffFields,
  generateUniqueBookingCode,
} from "@/lib/booking";
import { parseBookingForm } from "@/lib/booking/form";
import { breakdownJson, computeBookingPrice, LimitRefused, lockAndRecheckLimits, recomputeStoredBooking, storedOccupancy, storedSurchargePct } from "@/lib/booking/server";
import { manualPriceOf } from "@/lib/booking/values";
import { db } from "@/lib/db";
import { syncBookingInvoice } from "@/lib/invoices/server";
import { sendBookingConfirmation, sendCancellationEmail } from "@/lib/notifications/server";
import { refundOnline, releasePendingPayments } from "@/lib/payments/refund";
import { priceDifference } from "@/lib/pricing";
import { formatEuro, parseEuro } from "@/lib/rates/form";
import { applyChannel } from "@/lib/channels";

function text(fd: FormData, name: string): string {
  return String(fd.get(name) ?? "").trim();
}

/** Error shown above the form; the typed values stay (KeepForm calls the action without a form reset). */
class FormError extends Error {}
function fail(message: string): never {
  throw new FormError(message);
}
export type BookingFormState = { error?: string; at?: number };

async function keepForm(run: () => Promise<void>): Promise<BookingFormState> {
  try {
    await run();
    return {};
  } catch (e) {
    if (e instanceof FormError || e instanceof LimitRefused) return { error: e.message, at: Date.now() };
    throw e; // redirect() and real errors
  }
}

export async function createBookingAction(_prev: BookingFormState, fd: FormData): Promise<BookingFormState> {
  return keepForm(() => createBooking(fd));
}

export async function updateBookingAction(_prev: BookingFormState, fd: FormData): Promise<BookingFormState> {
  return keepForm(() => updateBooking(fd));
}

function back(path: string, kind: "saved" | "error", message = "1"): never {
  revalidatePath("/admin/bookings");
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(message)}`);
}

async function createBooking(fd: FormData) {
  const me = await requireOffice();
  const rateId = text(fd, "rateId");

  const rate = await db.rate.findUnique({
    where: { id: rateId },
    select: { id: true, brandId: true, locationId: true, brand: { select: { extras: { select: { id: true } } } } },
  });
  if (!rate) fail("Tarif nicht gefunden");
  if (!brandAllowed(await allowedBrandIds(me.id), rate.brandId)) {
    fail("Kein Zugriff auf diese Marke");
  }

  const parsed = parseBookingForm((n) => text(fd, n), { extraIds: rate.brand.extras.map((e) => e.id) });
  if (!parsed.ok) fail(parsed.error);
  let d = parsed.data;

  // Portal booking entered by the office (Phase 8): the portal's price is kept, commission from the channel
  const channelId = text(fd, "channelId");
  const channel = channelId
    ? await db.channel.findUnique({ where: { id: channelId }, select: { id: true, brandId: true, name: true, kind: true, commissionBp: true, paidToPortal: true, sendServiceEmail: true, active: true } })
    : null;
  if (channelId && (!channel || channel.brandId !== rate.brandId || !channel.active)) fail("Kanal nicht gefunden (nur aktive Kanäle der Marke)");
  if (channel) {
    const portalRaw = text(fd, "portalPrice");
    const portalPrice = portalRaw === "" ? null : parseEuro(portalRaw);
    if (portalRaw !== "" && portalPrice === null) fail("Preis laut Portal: ungültiger Betrag");
    const applied = applyChannel(d, channel, portalPrice);
    if (!applied.ok) fail(applied.error);
    d = applied.data;
    const dup = await db.booking.findFirst({ where: { channelId: channel.id, externalRef: d.externalRef }, select: { code: true } });
    if (dup) fail(`${channel.name}-Buchung ${d.externalRef} ist schon eingetragen (Buchung ${dup.code})`);
  }

  // Occupancy surcharge for staff bookings too (Fawaz 2026-12-01); a typed manual price still wins
  const priced = await computeBookingPrice({ rateId, data: d, applyOccupancy: true, now: new Date() });
  if (!priced.ok) fail(priced.error);
  const meta = { seasonName: priced.seasonName, occupancyPct: priced.occupancyPct, channelName: channel?.name ?? null };
  const priceCents = d.manualPriceCents ?? priced.result.totalCents;

  const code = await generateUniqueBookingCode(
    async (c) => (await db.booking.findUnique({ where: { code: c }, select: { id: true } })) !== null,
  );

  let customerChanges: Record<string, { from: unknown; to: unknown }> = {};
  let phoneHint = "";
  const booking = await db.$transaction(async (tx) => {
    // Last coupon use: checked again under a lock (S7). Staff may overbook the lot (Fawaz 2026-12-01).
    const refused = await lockAndRecheckLimits(tx, {
      locationId: rate.locationId,
      arrivalAt: d.arrivalAt,
      departureAt: d.departureAt,
      couponId: priced.couponId,
      checkLot: false,
    });
    if (refused) throw new LimitRefused(refused);

    // Same e-mail (case-insensitive) = same customer
    let customer = await tx.customer.findFirst({ where: { email: { equals: d.email, mode: "insensitive" } } });
    if (!customer) {
      if (d.phone) {
        const samePhone = await tx.customer.findFirst({ where: { phone: d.phone }, select: { firstName: true, lastName: true } });
        if (samePhone) phoneHint = ` · Hinweis: diese Telefonnummer gehört auch zu ${samePhone.firstName} ${samePhone.lastName} (Kunden → zusammenführen)`;
      }
      customer = await tx.customer.create({
        data: { firstName: d.firstName, lastName: d.lastName, email: d.email, phone: d.phone, company: d.company },
      });
    } else {
      // Staff typed the customer's current data: the customer record is updated (and the change logged)
      const next = { firstName: d.firstName, lastName: d.lastName, phone: d.phone ?? customer.phone, company: d.company ?? customer.company };
      const changed = diffFields(customer, next, ["firstName", "lastName", "phone", "company"]);
      if (Object.keys(changed).length > 0) {
        customer = await tx.customer.update({ where: { id: customer.id }, data: next });
        customerChanges = changed;
      }
    }

    return tx.booking.create({
      data: {
        code,
        brandId: priced.brandId,
        customerId: customer.id,
        rateId,
        status: d.status,
        arrivalAt: d.arrivalAt,
        departureAt: d.departureAt,
        outboundFlight: d.outboundFlight,
        returnFlight: d.returnFlight,
        adults: d.adults,
        kids: d.kids,
        seatBaby: d.seatBaby,
        seatKind: d.seatKind,
        seatBoost: d.seatBoost,
        plate: d.plate,
        vehicle: d.vehicle,
        oversize: d.oversize,
        whatsappPhone: d.whatsapp ? d.phone : null,
        whatsappOptInAt: d.whatsapp && d.phone ? new Date() : null,
        priceCents,
        discountCents: priced.result.discountCents,
        priceBreakdown: breakdownJson(priced.result, d.manualPriceCents, meta),
        paid: d.paid,
        paymentMethod: d.paymentMethod,
        couponId: priced.couponId,
        customerNote: d.customerNote,
        internalNote: d.internalNote,
        billingCompany: d.billingCompany,
        billingContact: d.billingContact,
        billingAddress: d.billingAddress,
        billingVatId: d.billingVatId,
        source: d.source,
        externalRef: d.externalRef,
        commissionCents: d.commissionCents,
        channelId: channel?.id ?? null,
        extras: {
          create: priced.extras.map((e) => ({ extraId: e.extraId, quantity: e.quantity, priceCents: e.priceCents })),
        },
      },
    });
  });

  await db.activityLog.create({
    data: {
      userId: me.id,
      bookingId: booking.id,
      entity: "Booking",
      entityId: booking.id,
      action: "create",
      changes: {
        status: { from: null, to: booking.status },
        priceCents: { from: null, to: priceCents },
        arrivalAt: { from: null, to: d.arrivalAt.toISOString() },
        departureAt: { from: null, to: d.departureAt.toISOString() },
        ...(channel
          ? {
              channel: { from: null, to: channel.name },
              externalRef: { from: null, to: d.externalRef },
              commissionCents: { from: null, to: d.commissionCents },
            }
          : {}),
        ...Object.fromEntries(Object.entries(customerChanges).map(([k, c]) => [`customer.${k}`, c])),
      } as unknown as Prisma.InputJsonObject,
    },
  });

  // Our own service e-mail (confirmation with QR, no marketing) for this channel's bookings, if switched on.
  // Never throws; the brand's test mode decides whether it really goes out.
  // X-Park bookings are paid at X-Park; we are the seller and invoice the customer at once (Fawaz 2026-12-03)
  if (channel?.kind === "XPARK" && booking.paid && booking.status === "confirmed") await syncBookingInvoice(booking.id, me.id);
  if (channel?.sendServiceEmail && booking.status === "confirmed") await sendBookingConfirmation(booking.id);

  const updated = Object.keys(customerChanges).length > 0 ? " · Kundendaten aktualisiert (gleiche E-Mail)" : "";
  back(`/admin/bookings/${booking.id}`, "saved", `Buchung ${booking.code} angelegt${updated}${phoneHint}`);
}

// ───────── Shared helpers for edit / price / cancel ─────────

async function loadBooking(id: string, userId: string) {
  const booking = await db.booking.findUnique({
    where: { id },
    include: { brand: true, customer: true, coupon: true, extras: { include: { extra: true } } },
  });
  if (!booking) back("/admin/bookings", "error", "Buchung nicht gefunden");
  if (!brandAllowed(await allowedBrandIds(userId), booking.brandId)) {
    back("/admin/bookings", "error", "Kein Zugriff auf diese Marke");
  }
  return booking;
}

async function log(
  userId: string,
  bookingId: string,
  action: string,
  changes: Record<string, { from: unknown; to: unknown }>,
) {
  await db.activityLog.create({
    data: {
      userId,
      bookingId,
      entity: "Booking",
      entityId: bookingId,
      action,
      changes: changes as unknown as Prisma.InputJsonObject,
    },
  });
}

const BOOKING_FIELDS = [
  "rateId", "status", "arrivalAt", "departureAt", "outboundFlight", "returnFlight",
  "adults", "kids", "seatBaby", "seatKind", "seatBoost", "plate", "vehicle", "oversize", "whatsappPhone",
  "paid", "paymentMethod", "couponId", "customerNote", "internalNote",
  "billingCompany", "billingContact", "billingAddress", "billingVatId",
  "source", "externalRef", "commissionCents",
] as const;

const CUSTOMER_FIELDS = ["firstName", "lastName", "email", "phone", "company"] as const;

// ───────── Edit ─────────
// Saves every field. The PRICE is not changed automatically: the booking page shows the re-calculated
// price and the difference, and staff decide ("Neuen Preis übernehmen"). Only an explicitly typed
// manual price is applied right away.
async function updateBooking(fd: FormData) {
  const me = await requireOffice();
  const id = text(fd, "id");
  const path = `/admin/bookings/${id}`;
  const booking = await loadBooking(id, me.id);
  if (booking.status === "cancelled") fail("Stornierte Buchungen können nicht bearbeitet werden");

  const rateId = text(fd, "rateId") || booking.rateId;
  if (rateId !== booking.rateId) {
    const r = await db.rate.findUnique({ where: { id: rateId }, select: { brandId: true, active: true } });
    if (!r || r.brandId !== booking.brandId) fail("Der Tarif gehört nicht zu dieser Marke");
    if (!r.active) fail("Der gewählte Tarif ist nicht aktiv");
  }

  const brandExtras = await db.extra.findMany({ where: { brandId: booking.brandId }, select: { id: true } });
  const parsed = parseBookingForm((n) => text(fd, n), {
    extraIds: brandExtras.map((e) => e.id),
    allowSystemValues: true,
  });
  if (!parsed.ok) fail(parsed.error);
  const d = parsed.data;

  // Values that only the system may set must not be introduced by hand
  if (d.paymentMethod === "ONLINE" && booking.paymentMethod !== "ONLINE") fail("Zahlart „Online“ kann nicht manuell gesetzt werden");
  if (d.source === "WEBSITE" && booking.source !== "WEBSITE") fail("Quelle „Website“ kann nicht manuell gesetzt werden");

  const couponChanged = (d.couponCode ?? null) !== (booking.coupon?.code ?? null);
  const priced = await computeBookingPrice({
    rateId,
    data: d,
    keepExtraPrices: new Map(booking.extras.map((e) => [e.extraId, e.priceCents])),
    allowInactive: true,
    fixedSurchargePct: storedSurchargePct(booking.priceBreakdown),
    existingCouponId: booking.couponId,
    now: couponChanged ? new Date() : booking.createdAt,
  });
  if (!priced.ok) fail(priced.error);
  const meta = { seasonName: priced.seasonName, occupancyPct: storedOccupancy(booking.priceBreakdown) };

  const next = {
    rateId,
    status: d.status,
    arrivalAt: d.arrivalAt,
    departureAt: d.departureAt,
    outboundFlight: d.outboundFlight,
    returnFlight: d.returnFlight,
    adults: d.adults,
    kids: d.kids,
    seatBaby: d.seatBaby,
    seatKind: d.seatKind,
    seatBoost: d.seatBoost,
    plate: d.plate,
    vehicle: d.vehicle,
    oversize: d.oversize,
    whatsappPhone: d.whatsapp ? d.phone : null,
    whatsappOptInAt: d.whatsapp && d.phone ? (booking.whatsappOptInAt ?? new Date()) : null,
    paid: d.paid,
    paymentMethod: d.paymentMethod,
    couponId: priced.couponId,
    customerNote: d.customerNote,
    internalNote: d.internalNote,
    billingCompany: d.billingCompany,
    billingContact: d.billingContact,
    billingAddress: d.billingAddress,
    billingVatId: d.billingVatId,
    source: d.source,
    externalRef: d.externalRef,
    commissionCents: d.commissionCents,
  };
  const customerNext = {
    firstName: d.firstName,
    lastName: d.lastName,
    email: d.email,
    phone: d.phone,
    company: d.company,
  };

  const changes = diffFields(booking, next, BOOKING_FIELDS);
  const customerChanges = diffFields(booking.customer, customerNext, CUSTOMER_FIELDS);
  for (const [k, c] of Object.entries(customerChanges)) changes[`customer.${k}`] = c;

  const before = booking.extras.map((e) => `${e.extra.name} ×${e.quantity}`).sort();
  const after = priced.extras.map((e) => `${e.name} ×${e.quantity}`).sort();
  if (JSON.stringify(before) !== JSON.stringify(after)) changes.extras = { from: before, to: after };

  // An explicitly typed manual price is applied immediately
  const storedManual = manualPriceOf(booking.priceBreakdown);
  let priceUpdate: { priceCents: number; discountCents: number; priceBreakdown: Prisma.InputJsonObject } | null = null;
  if (d.manualPriceCents !== null && d.manualPriceCents !== storedManual) {
    priceUpdate = {
      priceCents: d.manualPriceCents,
      discountCents: priced.result.discountCents,
      priceBreakdown: breakdownJson(priced.result, d.manualPriceCents, meta),
    };
    changes.priceCents = { from: booking.priceCents, to: priceUpdate.priceCents };
  }

  if (Object.keys(changes).length === 0) back(path, "saved", "Keine Änderungen");

  await db.$transaction(async (tx) => {
    if (Object.keys(customerChanges).length > 0) {
      await tx.customer.update({ where: { id: booking.customerId }, data: customerNext });
    }
    await tx.booking.update({
      where: { id },
      data: {
        ...next,
        // the edited name / phone now live on the customer record
        contactFirstName: null,
        contactLastName: null,
        contactPhone: null,
        ...(priceUpdate ?? {}),
        extras: {
          deleteMany: {},
          create: priced.extras.map((e) => ({ extraId: e.extraId, quantity: e.quantity, priceCents: e.priceCents })),
        },
      },
    });
  });
  await log(me.id, id, "update", changes);
  back(path, "saved", "Änderungen gespeichert");
}

// ───────── Apply the re-calculated price ─────────
export async function applyPriceAction(fd: FormData) {
  const me = await requireOffice();
  const id = text(fd, "id");
  const path = `/admin/bookings/${id}`;
  const booking = await loadBooking(id, me.id);
  if (booking.status === "cancelled") back(path, "error", "Stornierte Buchungen können nicht geändert werden");
  // Portal bookings keep the portal's price (Phase 8): never re-priced with our price lists
  if (booking.channelId) back(path, "error", "Portal-Buchung: der Preis des Portals wird nicht neu berechnet");

  const priced = await recomputeStoredBooking(booking);
  if (!priced.ok) back(path, "error", priced.error);
  const priceCents = priced.result.totalCents;
  if (priceCents === booking.priceCents && manualPriceOf(booking.priceBreakdown) === null) {
    back(path, "saved", "Preis ist bereits aktuell");
  }

  await db.booking.update({
    where: { id },
    data: {
      priceCents,
      discountCents: priced.result.discountCents,
      priceBreakdown: breakdownJson(priced.result, null, { seasonName: priced.seasonName, occupancyPct: storedOccupancy(booking.priceBreakdown) }),
    },
  });
  await log(me.id, id, "apply_price", {
    priceCents: { from: booking.priceCents, to: priceCents },
    manualPriceCents: { from: manualPriceOf(booking.priceBreakdown), to: null },
  });
  const diff = priceDifference(booking.priceCents, priceCents);
  const hint =
    booking.paid && diff.kind === "extra_payment" ? " – Nachzahlung kassieren"
    : booking.paid && diff.kind === "refund" ? " – Differenz erstatten"
    : "";
  back(path, "saved", `Neuer Preis ${formatEuro(priceCents)} € übernommen${hint}`);
}

// ───────── Cancel ─────────
export async function cancelBookingAction(fd: FormData) {
  const me = await requireOffice();
  const id = text(fd, "id");
  const path = `/admin/bookings/${id}`;
  const booking = await loadBooking(id, me.id);
  if (booking.status === "cancelled") back(path, "error", "Buchung ist bereits storniert");
  if (booking.transferStatus !== "expected") back(path, "error", "Das Fahrzeug ist bereits angekommen – Stornierung nicht möglich");

  const reason = text(fd, "reason");
  if (reason.length > 200) back(path, "error", "Grund: höchstens 200 Zeichen");

  const now = new Date();
  const policy = cancellationPolicy(booking.arrivalAt, now, booking.brand.freeCancelHours);
  const waived = fd.get("waive") === "on";
  const free = policy.free || waived;
  const outcome = cancellationOutcome({
    priceCents: booking.priceCents,
    paidCents: booking.paid ? booking.priceCents : 0,
    free,
  });

  // Claim the cancellation atomically: a double click cannot cancel (and refund) twice
  const claimed = await db.booking.updateMany({
    where: { id, status: { not: "cancelled" } },
    data: { status: "cancelled", cancelledAt: now, cancelFree: free },
  });
  if (claimed.count === 0) back(path, "error", "Buchung ist bereits storniert");
  if (booking.status === "unconfirmed" && booking.paymentMethod === "ONLINE") await releasePendingPayments(id);

  // Online payments go back automatically through the Stripe account that took them
  const online = booking.paymentMethod === "ONLINE" && outcome.refundCents > 0;
  const refund = online
    ? await refundOnline(id, outcome.refundCents, me.id)
    : { refundedCents: 0, failedCents: 0, restCents: 0 };
  const manualCents = refund.failedCents + refund.restCents;

  // A refunded booking no longer counts as paid (revenue reports use the paid flag). If Stripe failed,
  // it stays "paid" so the open refund is visible until staff have done it by hand.
  const paid = free && outcome.refundCents > 0 && manualCents === 0 ? false : booking.paid;
  if (paid !== booking.paid) await db.booking.update({ where: { id }, data: { paid } });

  await log(me.id, id, "cancel", {
    status: { from: booking.status, to: "cancelled" },
    cancelFree: { from: null, to: free },
    ...(waived && !policy.free ? { waived: { from: null, to: true } } : {}),
    ...(paid !== booking.paid ? { paid: { from: booking.paid, to: paid } } : {}),
    refundCents: { from: null, to: outcome.refundCents },
    owedCents: { from: null, to: outcome.owedCents },
    ...(reason ? { reason: { from: null, to: reason } } : {}),
  });
  // Free cancellation: nothing is owed any more → an existing invoice gets its Stornorechnung
  const inv = free ? await syncBookingInvoice(id, me.id, { onlyStorno: true }) : null;
  // "Kunde per E-Mail informieren" (ticked by default)
  if (fd.get("notify") === "on") {
    await sendCancellationEmail(id, {
      userId: me.id,
      refundedCents: refund.refundedCents,
      refundPending: manualCents > 0,
      stornoNumbers: inv?.numbers ?? [],
    });
  }

  const refundNote = !online
    ? ""
    : manualCents === 0
      ? " – über Stripe automatisch erstattet"
      : ` – ACHTUNG: ${formatEuro(manualCents)} € konnten nicht automatisch erstattet werden, bitte manuell in Stripe erstatten`;
  const message = free
    ? outcome.refundCents > 0
      ? `Storniert (kostenlos). Rückzahlung: ${formatEuro(outcome.refundCents)} €${refundNote}`
      : "Storniert (kostenlos)"
    : `Storniert nach Frist – keine Erstattung${outcome.owedCents > 0 ? `, offen: ${formatEuro(outcome.owedCents)} €` : ""}`;
  if (manualCents > 0) back(path, "error", message);
  back(path, "saved", message);
}

// ───────── Portal conflict: the office records its decision (Phase 8.2, Fawaz 2026-12-03) ─────────
// The portal cancelled while the car is already here, or re-activated a booking we cancelled: the import does
// not decide; the office acts (cancel / keep / call the customer) and writes down what it decided.
export async function resolveChannelConflictAction(fd: FormData) {
  const me = await requireOffice();
  const id = text(fd, "id");
  const path = `/admin/bookings/${id}`;
  await loadBooking(id, me.id);
  const decision = text(fd, "decision").trim();
  if (decision.length < 3 || decision.length > 500) back(path, "error", "Entscheidung: 3–500 Zeichen");
  await log(me.id, id, "channel_conflict_resolved", { decision: { from: null, to: decision } });
  back(path, "saved", "Entscheidung gespeichert");
}
