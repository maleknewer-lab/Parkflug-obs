// Check-in / check-out rules (pure, unit-tested): which step comes next, what must be collected at
// check-out and the late-pickup fee. Fees come from the brand (overstayFeeGarageCents /
// overstayFeeOutdoorCents), never hard-coded.
import { berlinDateKey, calendarDaysInclusive } from "@/lib/pricing/dates";
import type { LotType, TransferStatus } from "./day";

type Booking = {
  status: "unconfirmed" | "confirmed" | "cancelled";
  transferStatus: TransferStatus;
};

export const TRANSFER_LABEL: Record<TransferStatus, string> = {
  expected: "Erwartet",
  arrived_at_lot: "Eingecheckt",
  taken_to_airport: "Zum Flughafen gebracht",
  waiting_for_pickup: "Wartet auf Rückkehr",
  back_at_lot: "Zurück am Parkplatz",
  departed: "Ausgecheckt",
};

export const canCheckIn = (b: Booking) => b.status === "confirmed" && b.transferStatus === "expected";
export const canCheckOut = (b: Booking) =>
  b.status === "confirmed" && b.transferStatus !== "expected" && b.transferStatus !== "departed";

/** Optional steps between check-in and check-out (shuttle ride, waiting for the customer's return). */
const NEXT: Partial<Record<TransferStatus, TransferStatus>> = {
  arrived_at_lot: "taken_to_airport",
  taken_to_airport: "waiting_for_pickup",
  waiting_for_pickup: "back_at_lot",
};
export function nextStep(b: Booking): TransferStatus | null {
  return b.status === "confirmed" ? NEXT[b.transferStatus] ?? null : null;
}

/** Days the car stays after the booked departure day (Berlin calendar days; same day = 0). */
export function overstayDays(departureAt: Date, now: Date): number {
  return now <= departureAt ? 0 : Math.max(0, calendarDaysInclusive(departureAt, now) - 1);
}

export function overstayFeeCents(
  days: number,
  lotType: LotType,
  brand: { overstayFeeGarageCents: number; overstayFeeOutdoorCents: number },
): number {
  return Math.max(0, days) * (lotType === "GARAGE" ? brand.overstayFeeGarageCents : brand.overstayFeeOutdoorCents);
}

/**
 * Money that is still open on a booking. Partner bookings are settled with the partner, never on site.
 * `paid` is the booking's flag (staff can set it by hand); payments that were taken count against the price.
 */
export function openAmountCents(b: {
  priceCents: number;
  paid: boolean;
  paymentMethod: "CASH" | "EC" | "ONLINE" | "PARTNER" | null;
  takenCents: number; // PAID payments minus refunds
}): number {
  if (b.paid || b.paymentMethod === "PARTNER") return 0;
  return Math.max(0, b.priceCents - b.takenCents);
}

export type CollectMethod = "CASH" | "EC";
export function parseCollectMethod(v: string): CollectMethod | null {
  return v === "CASH" || v === "EC" ? v : null;
}

/** Parking space label as typed by the driver ("p3-48 " → "P3-48"). */
export function parseSpaceLabel(v: string): string | null | undefined {
  const s = v.trim().toUpperCase().replace(/\s+/g, "");
  if (s === "") return null;
  return /^[A-Z0-9][A-Z0-9\-./]{0,19}$/.test(s) ? s : undefined;
}

/** Signature from the canvas: a PNG data URL, at most ~200 KB. */
export function parseSignature(v: string): string | null {
  return /^data:image\/png;base64,[A-Za-z0-9+/=]{100,280000}$/.test(v) ? v : null;
}

/**
 * Is the pickup due, so the driver may check the car out? On or after the (expected) pickup day in
 * Berlin, or once the customer is back / waiting for the car. Before that the check-out is hidden.
 */
export function pickupIsDue(
  b: { transferStatus: string; departureAt: Date; pickupAt?: Date | null },
  now: Date,
): boolean {
  if (b.transferStatus === "waiting_for_pickup" || b.transferStatus === "back_at_lot") return true;
  const at = b.pickupAt ?? b.departureAt;
  return berlinDateKey(at) <= berlinDateKey(now);
}
