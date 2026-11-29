// Loads the bookings of one transfer day from the database (brand access applied) and turns them into
// rows with lib/transfers/day.ts. Used by the transfer list and the driver app.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { buildTransferDay } from "./day";

export const TRANSFER_SELECT = {
  id: true,
  code: true,
  status: true,
  transferStatus: true,
  arrivalAt: true,
  departureAt: true,
  outboundFlight: true,
  returnFlight: true,
  adults: true,
  kids: true,
  seatBaby: true,
  seatKind: true,
  seatBoost: true,
  plate: true,
  vehicle: true,
  priceCents: true,
  paid: true,
  paymentMethod: true,
  source: true,
  customerNote: true,
  internalNote: true,
  customer: { select: { firstName: true, lastName: true, phone: true } },
  rate: { select: { name: true, service: true, lotType: true } },
  space: { select: { label: true } },
  payments: { where: { status: { in: ["PAID", "REFUNDED"] } }, select: { amountCents: true, refundedCents: true } },
} satisfies Prisma.BookingSelect;

type Loaded = Prisma.BookingGetPayload<{ select: typeof TRANSFER_SELECT }>;
export type TransferBooking = Loaded & { service: Loaded["rate"]["service"]; lotType: Loaded["rate"]["lotType"]; takenCents: number };

export function toTransferBooking(b: Loaded): TransferBooking {
  return {
    ...b,
    service: b.rate.service,
    lotType: b.rate.lotType,
    takenCents: b.payments.reduce((s, p) => s + p.amountCents - p.refundedCents, 0),
  };
}

export async function loadTransferDay(day: { start: Date; end: Date }, allowed: string[] | "all", now = new Date()) {
  const bookings = await db.booking.findMany({
    where: {
      status: "confirmed",
      ...(allowed === "all" ? {} : { brandId: { in: allowed } }),
      OR: [
        { arrivalAt: { gte: day.start, lt: day.end } },
        { departureAt: { gte: day.start, lt: day.end } },
        // still on the lot from earlier days (shown as overdue when the day is today)
        { departureAt: { lt: day.start }, transferStatus: { in: ["arrived_at_lot", "taken_to_airport", "waiting_for_pickup", "back_at_lot"] } },
      ],
    },
    select: TRANSFER_SELECT,
    take: 1000,
  });
  return buildTransferDay(bookings.map(toTransferBooking), day, now);
}
