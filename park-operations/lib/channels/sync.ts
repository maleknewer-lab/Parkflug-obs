// Automatic intake of channel bookings (Phase 8.2) — the part that does NOT depend on a portal's format.
// Pure rules, unit-tested. Every portal gets an adapter (lib/channels/adapters.ts) that turns its answer into
// `IncomingBooking`; from there the same rules decide create / update / cancel / skip for every portal.
//
// Rules (Fawaz 2026-12-02):
// - one booking per channel + portal booking number (`externalRef`); a repeated delivery changes nothing
// - the portal's gross price is kept as it is (never re-priced with our price lists); commission = gross × channel %
//   unless the portal sends it
// - a cancellation from the portal cancels our booking, unless the car is already at the lot (then the office decides)
// - a booking cancelled here is never re-opened automatically (the office decides)
// - an unknown product code is not guessed: the booking is not created and the run shows the problem

import { commissionFor } from "./index";

export type IncomingBooking = {
  externalRef: string;
  status: "active" | "cancelled";
  productCode: string | null;
  arrivalAt: Date;
  departureAt: Date;
  grossCents: number;
  commissionCents: number | null;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  plate: string;
  vehicle: string | null;
  adults: number;
  kids: number;
  outboundFlight: string | null;
  returnFlight: string | null;
  customerNote: string | null;
  /** When the portal last changed the booking (used for the "changed since" cursor) */
  changedAt: Date | null;
  /**
   * For a cancellation: was the customer refunded (= free cancellation, our invoice gets a Stornorechnung)?
   * null = the portal does not say → treated as free (portals without a refund field).
   */
  refunded?: boolean | null;
};

/** What we have for that portal number already (null = new). */
export type ExistingBooking = {
  id: string;
  status: "unconfirmed" | "confirmed" | "cancelled";
  /** for a cancelled booking: free (refunded) or late (price stays due) */
  cancelFree?: boolean | null;
  transferStatus: string;
  rateId: string;
  arrivalAt: Date;
  departureAt: Date;
  priceCents: number;
  commissionCents: number | null;
  plate: string;
  vehicle: string | null;
  adults: number;
  kids: number;
  outboundFlight: string | null;
  returnFlight: string | null;
  customerNote: string | null;
};

/** Fields the portal owns: a change at the portal overwrites them (and is logged). */
export type SyncFields = {
  rateId: string;
  arrivalAt: Date;
  departureAt: Date;
  priceCents: number;
  commissionCents: number;
  plate: string;
  vehicle: string | null;
  adults: number;
  kids: number;
  outboundFlight: string | null;
  returnFlight: string | null;
  customerNote: string | null;
};

export type SyncPlan =
  | { action: "create"; fields: SyncFields }
  | { action: "update"; changes: Partial<Record<keyof SyncFields, { from: unknown; to: unknown }>>; fields: SyncFields }
  | { action: "cancel"; free: boolean }
  /** cancelled earlier without refund, now the portal reports the refund → free after all (storno) */
  | { action: "refund" }
  | { action: "skip"; reason: string }
  /** the office must decide (car already here, cancelled here but active at the portal); the run goes on */
  | { action: "conflict"; reason: string }
  /** the booking cannot be taken over (invalid data, unknown product); it comes again on the next run */
  | { action: "error"; reason: string };

const MAX_DAYS = 365;

/** Basic checks every adapter result must pass before it can touch a booking. Returns an error text or null. */
export function validateIncoming(b: IncomingBooking): string | null {
  if (!/^[A-Za-z0-9._\-/]{1,60}$/.test(b.externalRef)) return "Buchungsnummer fehlt oder ungültig";
  if (b.status === "cancelled") return null; // a cancellation needs nothing else
  if (Number.isNaN(b.arrivalAt.getTime()) || Number.isNaN(b.departureAt.getTime())) return "Datum ungültig";
  if (b.departureAt < b.arrivalAt) return "Abreise vor Anreise";
  if (b.departureAt.getTime() - b.arrivalAt.getTime() > MAX_DAYS * 86_400_000) return "Aufenthalt länger als 365 Tage";
  if (!Number.isInteger(b.grossCents) || b.grossCents <= 0) return "Preis fehlt";
  if (b.commissionCents !== null && (!Number.isInteger(b.commissionCents) || b.commissionCents < 0 || b.commissionCents > b.grossCents)) {
    return "Provision ungültig";
  }
  if (!b.lastName.trim()) return "Name fehlt";
  // a missing plate does not stop the import (the office adds it; the driver app shows the booking without one)
  if (!Number.isInteger(b.adults) || b.adults < 1 || b.adults > 20 || !Number.isInteger(b.kids) || b.kids < 0 || b.kids > 20) {
    return "Personenzahl ungültig";
  }
  return null;
}

const same = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);

/**
 * Decide what one delivered booking does. `rateId` = our rate for its product code (null = not mapped;
 * a channel with exactly one mapping may use it for every booking — decided by the caller).
 */
export function planSync(
  incoming: IncomingBooking,
  existing: ExistingBooking | null,
  rateId: string | null,
  commissionBp: number,
): SyncPlan {
  const invalid = validateIncoming(incoming);
  if (invalid) return { action: "error", reason: invalid };

  if (incoming.status === "cancelled") {
    const free = incoming.refunded !== false;
    if (!existing) return { action: "skip", reason: "storniert, bei uns nicht vorhanden" };
    if (existing.status === "cancelled") {
      if (free && existing.cancelFree === false) return { action: "refund" };
      return { action: "skip", reason: "bereits storniert" };
    }
    if (existing.transferStatus !== "expected") return { action: "conflict", reason: "Storno vom Portal, Fahrzeug ist schon da – bitte im Büro klären" };
    return { action: "cancel", free };
  }

  if (existing?.status === "cancelled") return { action: "conflict", reason: "bei uns storniert, beim Portal aktiv – bitte im Büro klären" };

  const targetRate = rateId ?? existing?.rateId ?? null;
  if (!targetRate) return { action: "error", reason: `Produktcode „${incoming.productCode ?? "—"}“ ist keinem Tarif zugeordnet (Kanäle → Produkte)` };

  const fields: SyncFields = {
    rateId: targetRate,
    arrivalAt: incoming.arrivalAt,
    departureAt: incoming.departureAt,
    priceCents: incoming.grossCents,
    commissionCents: incoming.commissionCents ?? commissionFor(incoming.grossCents, commissionBp),
    plate: incoming.plate.trim().toUpperCase(),
    vehicle: incoming.vehicle,
    adults: incoming.adults,
    kids: incoming.kids,
    outboundFlight: incoming.outboundFlight,
    returnFlight: incoming.returnFlight,
    customerNote: incoming.customerNote,
  };
  if (!existing) return { action: "create", fields };

  const changes: Partial<Record<keyof SyncFields, { from: unknown; to: unknown }>> = {};
  for (const k of Object.keys(fields) as (keyof SyncFields)[]) {
    if (!same(existing[k], fields[k])) {
      const show = (v: unknown) => (v instanceof Date ? v.toISOString() : v);
      changes[k] = { from: show(existing[k]), to: show(fields[k]) };
    }
  }
  if (Object.keys(changes).length === 0) return { action: "skip", reason: "unverändert" };
  return { action: "update", changes, fields };
}

/**
 * Next "changed since" value: the newest change seen (minus a small overlap, so a booking changed in the same
 * second is fetched again — harmless, it is "unverändert"). No change seen → keep the old cursor.
 * If any item failed (e.g. unknown product code), the cursor stays, so that item comes again on the next run
 * (after the office fixed the mapping) — the others are then simply "unverändert".
 */
export function nextCursor(old: string | null, items: { changedAt: Date | null }[], anyFailed: boolean, overlapMs = 60_000): string | null {
  if (anyFailed) return old;
  const newest = items.reduce<number | null>((m, i) => {
    const t = i.changedAt?.getTime();
    return t !== undefined && !Number.isNaN(t) && (m === null || t > m) ? t : m;
  }, null);
  if (newest === null) return old;
  const candidate = new Date(newest - overlapMs);
  if (old && new Date(old).getTime() >= candidate.getTime()) return old;
  return candidate.toISOString();
}

export type RunCounts = { fetched: number; created: number; updated: number; cancelled: number; skipped: number; failed: number };
export const emptyCounts = (): RunCounts => ({ fetched: 0, created: 0, updated: 0, cancelled: 0, skipped: 0, failed: 0 });

/** Short German summary of a run for the Kanäle page. */
export function runSummary(c: RunCounts): string {
  return `${c.fetched} abgerufen · ${c.created} neu · ${c.updated} geändert · ${c.cancelled} storniert · ${c.skipped} unverändert${c.failed ? ` · ${c.failed} Fehler` : ""}`;
}
