"use server";

// Driver actions: check-in, intermediate steps, check-out with cash/EC collection and late-pickup fee.
// Open to every staff role (admin, dispo, fahrer — like /driver). Each action re-checks the user, the
// brand access and the booking's current state on the server; state changes use a guarded update so two
// devices cannot check in or out the same car twice. Every step stores the employee and is logged.

import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { allowedBrandIds, brandAllowed } from "@/lib/booking/auth";
import { db } from "@/lib/db";
import { formatEuro, parseOptionalInt } from "@/lib/rates/form";
import { syncBookingInvoice } from "@/lib/invoices/server";
import { sendHandoverProtocol, sendUnsentInvoice } from "@/lib/notifications/server";
import { requirePath } from "@/lib/session";
import {
  canCheckIn,
  canCheckOut,
  nextStep,
  openAmountCents,
  overstayDays,
  overstayFeeCents,
  parseCollectMethod,
  parseSignature,
  parseSpaceLabel,
  TRANSFER_LABEL,
  type CollectMethod,
} from "@/lib/transfers";

const text = (fd: FormData, n: string) => String(fd.get(n) ?? "").trim();

function back(code: string, kind: "saved" | "error", message: string): never {
  revalidatePath("/driver");
  revalidatePath("/admin/transfers");
  redirect(`/driver/${code}?${kind}=${encodeURIComponent(message)}`);
}

async function load(fd: FormData) {
  const me = await requirePath("/driver");
  const id = text(fd, "id");
  const booking = await db.booking.findUnique({
    where: { id },
    include: {
      brand: { select: { overstayFeeGarageCents: true, overstayFeeOutdoorCents: true, companyId: true } },
      rate: { select: { lotType: true, locationId: true } },
      payments: { where: { status: { in: ["PAID", "REFUNDED"] } }, select: { amountCents: true, refundedCents: true } },
    },
  });
  if (!booking) redirect("/driver?error=" + encodeURIComponent("Buchung nicht gefunden"));
  if (!brandAllowed(await allowedBrandIds(me.id), booking.brandId)) {
    redirect("/driver?error=" + encodeURIComponent("Kein Zugriff auf diese Marke"));
  }
  const takenCents = booking.payments.reduce((s, p) => s + p.amountCents - p.refundedCents, 0);
  return { me, booking, takenCents };
}

/** Bookings paid on site (or without a method yet) take the method the driver collected with. */
const onSite = (m: string | null) => m === null || m === "CASH" || m === "EC";

const log = (tx: Prisma.TransactionClient, userId: string, bookingId: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) =>
  tx.activityLog.create({
    data: { userId, bookingId, entity: "Booking", entityId: bookingId, action, changes: changes as unknown as Prisma.InputJsonObject },
  });

/** Payment taken on site: a Payment row (who, how) + a cash-register entry for the Tageskasse. */
async function collect(
  tx: Prisma.TransactionClient,
  userId: string,
  bookingId: string,
  method: CollectMethod,
  amountCents: number,
  companyId: string | null, // register of the Tageskasse
) {
  const now = new Date();
  await tx.payment.create({
    data: { bookingId, method, status: "PAID", amountCents, receivedById: userId, paidAt: now },
  });
  await tx.cashEntry.create({ data: { kind: "PAYMENT", method, amountCents, bookingId, userId, companyId } });
}

// ───────── Check-in ─────────
export async function checkInAction(fd: FormData) {
  const { me, booking, takenCents } = await load(fd);
  const code = booking.code;
  if (!canCheckIn(booking)) back(code, "error", "Check-in nicht möglich (Status: " + TRANSFER_LABEL[booking.transferStatus] + ")");

  const space = parseSpaceLabel(text(fd, "space"));
  if (space === undefined) back(code, "error", "Stellplatz: nur Buchstaben, Ziffern und - (z. B. P3-48)");
  const mileage = parseOptionalInt(text(fd, "mileage"), 0, 2_000_000);
  if (mileage === undefined) back(code, "error", "Kilometerstand: bitte nur Zahlen");
  const note = text(fd, "note").slice(0, 300);
  const signature = parseSignature(text(fd, "signature"));
  if (!signature) back(code, "error", "Bitte den Kunden unterschreiben lassen");

  const open = openAmountCents({ ...booking, takenCents });
  const method = fd.get("collect") === "on" ? parseCollectMethod(text(fd, "method")) : null;
  if (fd.get("collect") === "on" && !method) back(code, "error", "Bitte Bar oder EC wählen");

  const ok = await db.$transaction(async (tx) => {
    const spaceRow = space
      ? await tx.parkingSpace.upsert({
          where: { locationId_label: { locationId: booking.rate.locationId, label: space } },
          create: { locationId: booking.rate.locationId, label: space },
          update: {},
        })
      : null;
    const won = await tx.booking.updateMany({
      where: { id: booking.id, status: "confirmed", transferStatus: "expected" },
      data: {
        transferStatus: "arrived_at_lot",
        arrivalDriverId: me.id,
        ...(spaceRow ? { spaceId: spaceRow.id } : {}),
        ...(note ? { internalNote: [booking.internalNote, `Check-in: ${note}`].filter(Boolean).join("\n") } : {}),
        ...(method && open > 0 ? { paid: true, ...(onSite(booking.paymentMethod) ? { paymentMethod: method } : {}) } : {}),
      },
    });
    if (won.count === 0) return false;
    await tx.handoverProtocol.create({
      data: { bookingId: booking.id, mileage, photoUrls: [], signatureUrl: signature, createdById: me.id },
    });
    if (method && open > 0) await collect(tx, me.id, booking.id, method, open, booking.brand.companyId);
    await log(tx, me.id, booking.id, "check_in", {
      transferStatus: { from: booking.transferStatus, to: "arrived_at_lot" },
      ...(space ? { space: { from: null, to: space } } : {}),
      ...(mileage !== null ? { mileage: { from: null, to: mileage } } : {}),
      ...(note ? { note: { from: null, to: note } } : {}),
      ...(method && open > 0 ? { collected: { from: null, to: `${formatEuro(open)} € ${method}` } } : {}),
    });
    return true;
  });
  if (!ok) back(code, "error", "Dieses Fahrzeug wurde gerade schon eingecheckt");
  // Paid on site at check-in → invoice now (otherwise at check-out)
  if (method && open > 0) await syncBookingInvoice(booking.id, me.id);
  // Übergabeprotokoll to the customer (never throws; the brand's test mode applies)
  await sendHandoverProtocol(booking.id, { userId: me.id });
  back(code, "saved", method && open > 0 ? `Eingecheckt · ${formatEuro(open)} € ${method === "CASH" ? "bar" : "per EC"} kassiert` : "Eingecheckt");
}

// ───────── Intermediate steps ─────────
export async function stepAction(fd: FormData) {
  const { me, booking } = await load(fd);
  const next = nextStep(booking);
  if (!next || text(fd, "from") !== booking.transferStatus) back(booking.code, "error", "Der Status wurde inzwischen geändert");
  const won = await db.$transaction(async (tx) => {
    const r = await tx.booking.updateMany({ where: { id: booking.id, transferStatus: booking.transferStatus }, data: { transferStatus: next } });
    if (r.count) await log(tx, me.id, booking.id, "transfer_step", { transferStatus: { from: booking.transferStatus, to: next } });
    return r.count > 0;
  });
  if (!won) back(booking.code, "error", "Der Status wurde inzwischen geändert");
  back(booking.code, "saved", TRANSFER_LABEL[next]);
}

// ───────── Check-out ─────────
export async function checkOutAction(fd: FormData) {
  const { me, booking, takenCents } = await load(fd);
  const code = booking.code;
  if (!canCheckOut(booking)) back(code, "error", "Check-out nicht möglich (Status: " + TRANSFER_LABEL[booking.transferStatus] + ")");

  const now = new Date();
  const days = overstayDays(booking.departureAt, now);
  const fee = fd.get("overstay") === "on" ? overstayFeeCents(days, booking.rate.lotType, booking.brand) : 0;
  const due = openAmountCents({ ...booking, takenCents }) + fee;
  const method = parseCollectMethod(text(fd, "method"));
  if (due > 0 && !method) back(code, "error", `Bitte ${formatEuro(due)} € kassieren und Bar oder EC wählen`);
  if (due > 0 && fd.get("received") !== "on") back(code, "error", `Bitte bestätigen, dass ${formatEuro(due)} € erhalten wurden`);

  const ok = await db.$transaction(async (tx) => {
    const won = await tx.booking.updateMany({
      where: { id: booking.id, status: "confirmed", transferStatus: { in: ["arrived_at_lot", "taken_to_airport", "waiting_for_pickup", "back_at_lot"] } },
      data: {
        transferStatus: "departed",
        pickupDriverId: me.id,
        ...(fee > 0 ? { priceCents: { increment: fee } } : {}),
        // the booking's own payment method stays (online / partner); only on-site bookings take Bar / EC
        ...(due > 0 && method ? { paid: true, ...(onSite(booking.paymentMethod) ? { paymentMethod: method } : {}) } : {}),
      },
    });
    if (won.count === 0) return false;
    if (due > 0 && method) await collect(tx, me.id, booking.id, method, due, booking.brand.companyId);
    await log(tx, me.id, booking.id, "check_out", {
      transferStatus: { from: booking.transferStatus, to: "departed" },
      ...(fee > 0 ? { overstayFeeCents: { from: null, to: fee }, overstayDays: { from: null, to: days }, priceCents: { from: booking.priceCents, to: booking.priceCents + fee } } : {}),
      ...(due > 0 && method ? { collected: { from: null, to: `${formatEuro(due)} € ${method}` } } : {}),
    });
    return true;
  });
  if (!ok) back(code, "error", "Dieses Fahrzeug wurde gerade schon ausgecheckt");
  // At the latest at check-out every booking gets its invoice (re-issued if a late fee changed the amount)
  await syncBookingInvoice(booking.id, me.id);
  // The final invoice goes to the customer by e-mail (unless it was sent already; test mode applies)
  await sendUnsentInvoice(booking.id, me.id);
  back(code, "saved", due > 0 ? `Ausgecheckt · ${formatEuro(due)} € ${method === "CASH" ? "bar" : "per EC"} kassiert` : "Ausgecheckt");
}
