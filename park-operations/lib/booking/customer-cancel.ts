// What a CUSTOMER may do on the manage page (pure, unit-tested). Stricter than staff: the customer can
// cancel online only inside the free window; later cancellations, partner bookings and bookings paid
// on site go through our office. Limits come from the brand (freeCancelHours), never hard-coded.
import { cancellationPolicy } from "./rules";

export type CustomerCancelInput = {
  status: "unconfirmed" | "confirmed" | "cancelled";
  transferStatus: string;
  source: "WEBSITE" | "PHONE" | "PARTNER_PORTAL" | "XPARK";
  paymentMethod: "CASH" | "EC" | "ONLINE" | "PARTNER" | null;
  paid: boolean;
  arrivalAt: Date;
  now: Date;
  freeCancelHours: number;
  /** Online money that can still be refunded (paid online payments minus earlier refunds). */
  refundableOnlineCents: number;
};

export type CustomerCancelReason =
  | "already_cancelled"
  | "arrived" // the car is already with us
  | "payment_pending" // online payment not finished: the booking expires by itself
  | "partner" // booked through a portal / X-Park: cancel there
  | "paid_on_site" // paid in cash/EC beforehand: refund only through the office
  | "too_late"; // inside the last freeCancelHours before arrival

export type CustomerCancelDecision =
  | { ok: true; refundCents: number; deadline: Date }
  | { ok: false; reason: CustomerCancelReason; deadline: Date };

export function customerCancelDecision(i: CustomerCancelInput): CustomerCancelDecision {
  const { free, deadline } = cancellationPolicy(i.arrivalAt, i.now, i.freeCancelHours);
  const no = (reason: CustomerCancelReason) => ({ ok: false as const, reason, deadline });
  if (i.status === "cancelled") return no("already_cancelled");
  if (i.transferStatus !== "expected") return no("arrived");
  if (i.source === "PARTNER_PORTAL" || i.source === "XPARK" || i.paymentMethod === "PARTNER") return no("partner");
  if (i.status === "unconfirmed" && i.paymentMethod === "ONLINE") return no("payment_pending");
  if (!free) return no("too_late");
  if (i.paid && i.paymentMethod !== "ONLINE") return no("paid_on_site");
  return { ok: true, refundCents: i.paid && i.paymentMethod === "ONLINE" ? i.refundableOnlineCents : 0, deadline };
}

export const CUSTOMER_CANCEL_TEXT: Record<CustomerCancelReason, string> = {
  already_cancelled: "Diese Buchung ist bereits storniert.",
  arrived: "Ihr Fahrzeug ist bereits bei uns – eine Stornierung ist nicht mehr möglich.",
  payment_pending: "Die Zahlung wurde nicht abgeschlossen. Ohne Zahlung verfällt die Buchung automatisch.",
  partner: "Diese Buchung wurde über einen Partner gebucht. Bitte stornieren Sie dort.",
  paid_on_site: "Diese Buchung wurde vor Ort bezahlt. Bitte kontaktieren Sie uns für die Stornierung.",
  too_late: "Die kostenlose Stornierungsfrist ist abgelaufen. Bitte kontaktieren Sie uns.",
};

/** Same address, ignoring case and surrounding spaces. */
export function sameEmail(a: string, b: string): boolean {
  const n = (s: string) => s.trim().toLowerCase();
  return n(a) !== "" && n(a) === n(b);
}
