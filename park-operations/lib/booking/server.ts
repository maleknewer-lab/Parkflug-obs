// Server-side price calculation for a booking: loads rate, price table, extras and coupon from the DB
// and calls the pure calculatePrice(). Never trusts prices coming from the browser.
import type { Prisma } from "@prisma/client";
import { stayDayKeys } from "./stay-days";
import { LOT_FULL_MESSAGE, lotHasRoom } from "./availability";
import { db } from "@/lib/db";
import {
  berlinDateKey,
  calculatePrice,
  dateColumnKey,
  peakOccupancyPct,
  pickPriceTable,
  PricingError,
  readTiers,
  resolveSettings,
  surchargeForOccupancy,
  type PriceResult,
  type PricingErrorCode,
} from "@/lib/pricing";
import type { BookingFormData } from "./form";

const PRICING_ERRORS: Record<PricingErrorCode, string> = {
  INVALID_DATES: "Abreise liegt vor der Anreise",
  INVALID_COUNT: "Ungültige Anzahl bei Personen, Sitzen oder Extras",
  INVALID_PRICE_TABLE: "Die Preisliste dieses Tarifs ist unvollständig",
  SEATS_DISABLED: "Kindersitze sind für diesen Tarif nicht aktiviert",
  COUPON_INVALID: "Gutschein ist nicht gültig (abgelaufen, inaktiv oder noch nicht gültig)",
  COUPON_PERIOD: "Gutschein gilt nicht für dieses Anreisedatum",
};

export type PricedExtra = { extraId: string; name: string; quantity: number; priceCents: number };

export type PricedBooking =
  | {
      ok: true;
      brandId: string;
      result: PriceResult;
      extras: PricedExtra[];
      couponId: string | null;
      /** season whose price list was used (null = base list) */
      seasonName: string | null;
      /** peak lot occupancy used for the surcharge (null = not applied) */
      occupancyPct: number | null;
    }
  | { ok: false; error: string };

type PriceFields = Pick<
  BookingFormData,
  "arrivalAt" | "departureAt" | "adults" | "kids" | "seatBaby" | "seatKind" | "seatBoost" | "oversize" | "extras" | "couponCode"
>;

export async function computeBookingPrice(args: {
  rateId: string;
  data: PriceFields;
  /** Edit: extras already on the booking keep their old price (snapshot). */
  keepExtraPrices?: Map<string, number>;
  allowInactive?: boolean;
  /** Website bookings: add the brand's occupancy surcharge (Phase 7.3) when it is switched on. */
  applyOccupancy?: boolean;
  /** Re-check of a stored booking: keep the surcharge it was booked with instead of today's occupancy. */
  fixedSurchargePct?: number;
  /** Coupon already on the stored booking: its use limit is not checked again. */
  existingCouponId?: string | null;
  now: Date;
}): Promise<PricedBooking> {
  const err = (error: string): PricedBooking => ({ ok: false, error });
  const { data } = args;

  const rate = await db.rate.findUnique({
    where: { id: args.rateId },
    include: {
      brand: { include: { seasons: { where: { active: true }, include: { ranges: true }, orderBy: [{ priority: "desc" }, { name: "asc" }] } } },
      priceTables: true,
    },
  });
  if (!rate) return err("Tarif nicht gefunden");
  if (!rate.active && !args.allowInactive) return err("Dieser Tarif ist nicht aktiv");
  // Season list by arrival day (Phase 7.1); falls back to the base list
  const seasons = rate.brand.seasons.map((x) => ({
    ...x,
    ranges: x.ranges.map((r) => ({ start: dateColumnKey(r.startDate), end: dateColumnKey(r.endDate), yearly: r.yearly })),
  }));
  const picked = pickPriceTable(rate.priceTables, seasons, data.arrivalAt);
  if (!picked) return err("Für diesen Tarif sind noch keine Preise hinterlegt");
  const table = picked.table;

  // Occupancy surcharge (Phase 7.3): peak occupancy of the rate's lot over the stay days
  let surchargePct = args.fixedSurchargePct ?? 0;
  let occupancyPct: number | null = null;
  if (args.fixedSurchargePct === undefined && args.applyOccupancy && rate.brand.dynamicPricingEnabled) {
    occupancyPct = await lotPeakOccupancy(rate.locationId, data.arrivalAt, data.departureAt);
    surchargePct = surchargeForOccupancy(readTiers(rate.brand.dynamicPricingTiers), occupancyPct);
  }

  // Extras: must belong to the same brand; inactive ones only if already on the booking
  const rows = data.extras.length
    ? await db.extra.findMany({
        where: { id: { in: data.extras.map((e) => e.extraId) }, brandId: rate.brandId },
      })
    : [];
  const extras: PricedExtra[] = [];
  for (const wanted of data.extras) {
    const row = rows.find((r) => r.id === wanted.extraId);
    if (!row) return err("Ein gewähltes Extra gehört nicht zu dieser Marke");
    const kept = args.keepExtraPrices?.get(row.id);
    if (!row.active && kept === undefined) return err(`Extra „${row.name}“ ist nicht aktiv`);
    extras.push({ extraId: row.id, name: row.name, quantity: wanted.quantity, priceCents: kept ?? row.priceCents });
  }

  // Coupon: by code, brand-specific or global
  let coupon = null;
  let couponId: string | null = null;
  if (data.couponCode) {
    const c = await db.coupon.findUnique({ where: { code: data.couponCode } });
    if (!c) return err("Gutschein unbekannt");
    if (c.brandId && c.brandId !== rate.brandId) return err("Gutschein gilt nicht für diese Marke");
    if (c.maxUses !== null && c.id !== args.existingCouponId) {
      const used = await db.booking.count({ where: { couponId: c.id, status: { not: "cancelled" } } });
      if (used >= c.maxUses) return err(COUPON_USED_UP);
    }
    coupon = {
      kind: c.kind,
      value: c.value,
      validFrom: c.validFrom,
      validUntil: c.validUntil,
      active: c.active,
      arrivalFrom: c.arrivalFrom ? dateColumnKey(c.arrivalFrom) : null,
      arrivalTo: c.arrivalTo ? dateColumnKey(c.arrivalTo) : null,
    };
    couponId = c.id;
  }

  try {
    const result = calculatePrice({
      arrival: data.arrivalAt,
      departure: data.departureAt,
      adults: data.adults,
      kids: data.kids,
      seatBaby: data.seatBaby,
      seatKind: data.seatKind,
      seatBoost: data.seatBoost,
      oversize: data.oversize,
      table: { dayPriceCents: table.dayPriceCents, extraDayCents: table.extraDayCents },
      settings: resolveSettings(rate.brand, rate),
      extras: extras.map((e) => ({ name: e.name, priceCents: e.priceCents, quantity: e.quantity })),
      coupon,
      parkingSurchargePct: surchargePct,
      now: args.now,
    });
    return { ok: true, brandId: rate.brandId, result, extras, couponId, seasonName: picked.season?.name ?? null, occupancyPct };
  } catch (e) {
    if (e instanceof PricingError) return err(PRICING_ERRORS[e.code]);
    throw e;
  }
}

export { stayDayKeys };

export const COUPON_USED_UP = "Gutschein wurde bereits so oft eingelöst wie erlaubt";

/** Highest occupancy (%) of a lot on the stay days; cancelled bookings never count. 0 without capacity. */
export async function lotPeakOccupancy(locationId: string, arrival: Date, departure: Date): Promise<number> {
  const { capacity, counts } = await lotDayCounts(locationId, arrival, departure);
  return peakOccupancyPct(counts, capacity);
}

/** Cars (non-cancelled bookings) of a lot on each stay day + the lot's capacity (0 = not set). */
export async function lotDayCounts(
  locationId: string,
  arrival: Date,
  departure: Date,
  client: Prisma.TransactionClient = db,
): Promise<{ capacity: number; counts: number[] }> {
  const location = await client.location.findUnique({ where: { id: locationId }, select: { capacity: true } });
  if (!location || location.capacity <= 0) return { capacity: 0, counts: [] };
  const keys = stayDayKeys(arrival, departure);
  const rows = await client.booking.findMany({
    where: {
      rate: { locationId },
      status: { not: "cancelled" },
      arrivalAt: { lte: new Date(departure.getTime() + 86_400_000) },
      departureAt: { gte: new Date(arrival.getTime() - 86_400_000) },
    },
    select: { arrivalAt: true, departureAt: true },
  });
  const counts = keys.map((k) => rows.filter((b) => berlinDateKey(b.arrivalAt) <= k && berlinDateKey(b.departureAt) >= k).length);
  return { capacity: location.capacity, counts };
}

/**
 * Test plan S6/S7: the lot-full and coupon-limit checks run before the booking is saved, so two visitors
 * booking the last space (or the last coupon use) at the same moment could both pass. Inside the booking
 * transaction this takes a transaction-scoped lock per lot and per limited coupon (always lot first, so two
 * bookings never wait for each other crosswise) and checks both again with the committed data. Returns a
 * German error or null. `checkLot` is false for staff bookings (staff may overbook, Fawaz 2026-12-01).
 */
export async function lockAndRecheckLimits(
  tx: Prisma.TransactionClient,
  args: { locationId: string; arrivalAt: Date; departureAt: Date; couponId: string | null; checkLot: boolean },
): Promise<string | null> {
  if (args.checkLot) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"lot:" + args.locationId}))`;
    const lot = await lotDayCounts(args.locationId, args.arrivalAt, args.departureAt, tx);
    if (!lotHasRoom(lot.counts, lot.capacity)) return LOT_FULL_MESSAGE;
  }
  if (args.couponId) {
    const c = await tx.coupon.findUnique({ where: { id: args.couponId }, select: { maxUses: true } });
    if (c?.maxUses != null) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"coupon:" + args.couponId}))`;
      const used = await tx.booking.count({ where: { couponId: args.couponId, status: { not: "cancelled" } } });
      if (used >= c.maxUses) return COUPON_USED_UP;
    }
  }
  return null;
}

/** Thrown inside a booking transaction when a re-checked limit refuses it (rolls the transaction back). */
export class LimitRefused extends Error {}

/** Surcharge stored with a booking (0 for older bookings). */
export function storedSurchargePct(priceBreakdown: unknown): number {
  const v = (priceBreakdown as { parkingSurchargePct?: unknown } | null)?.parkingSurchargePct;
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100 ? v : 0;
}

/** Occupancy stored with a website booking (null when none). */
export function storedOccupancy(priceBreakdown: unknown): number | null {
  const v = (priceBreakdown as { occupancyPct?: unknown } | null)?.occupancyPct;
  return typeof v === "number" ? v : null;
}

/** JSON stored in Booking.priceBreakdown (shown on the booking page, later on the invoice). */
export function breakdownJson(
  result: PriceResult,
  manualPriceCents: number | null,
  meta: { seasonName?: string | null; occupancyPct?: number | null; channelName?: string | null } = {},
): Prisma.InputJsonObject {
  return {
    ...(meta.channelName ? { portalChannel: meta.channelName } : {}), // price = the portal's price (Phase 8)
    seasonName: meta.seasonName ?? null,
    occupancyPct: meta.occupancyPct ?? null,
    parkingSurchargePct: result.parkingSurchargePct,
    days: result.days,
    persons: result.persons,
    lines: result.lines.map((l) => ({ ...l })),
    subtotalCents: result.subtotalCents,
    discountCents: result.discountCents,
    calculatedTotalCents: result.totalCents,
    manualPriceCents,
  };
}

/** What recomputeStoredBooking needs from a stored booking (structural, so any query shape fits). */
export type BookingForPricing = {
  rateId: string;
  createdAt: Date;
  arrivalAt: Date;
  departureAt: Date;
  adults: number;
  kids: number;
  seatBaby: number;
  seatKind: number;
  seatBoost: number;
  oversize: boolean;
  coupon: { id: string; code: string } | null;
  extras: { extraId: string; quantity: number; priceCents: number }[];
  priceBreakdown?: unknown;
};

/**
 * Re-prices a stored booking with today's price list. Extras keep the price they had when booked,
 * an already used coupon is judged at the booking's creation date, inactive rates are fine.
 */
export function recomputeStoredBooking(b: BookingForPricing): Promise<PricedBooking> {
  return computeBookingPrice({
    rateId: b.rateId,
    data: {
      arrivalAt: b.arrivalAt,
      departureAt: b.departureAt,
      adults: b.adults,
      kids: b.kids,
      seatBaby: b.seatBaby,
      seatKind: b.seatKind,
      seatBoost: b.seatBoost,
      oversize: b.oversize,
      extras: b.extras.map((e) => ({ extraId: e.extraId, quantity: e.quantity })),
      couponCode: b.coupon?.code ?? null,
    },
    keepExtraPrices: new Map(b.extras.map((e) => [e.extraId, e.priceCents])),
    allowInactive: true,
    fixedSurchargePct: storedSurchargePct(b.priceBreakdown),
    existingCouponId: b.coupon?.id ?? null,
    now: b.createdAt,
  });
}
