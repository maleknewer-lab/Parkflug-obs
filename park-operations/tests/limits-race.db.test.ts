// Test plan P3 3.2 (S6/S7): the last free space and the last coupon use go to exactly one of several
// bookings saved at the same moment. Needs a real PostgreSQL (advisory locks), so it only runs with
// RUN_DB_TESTS=1 and a DATABASE_URL of a LOCAL test database:  RUN_DB_TESTS=1 npx vitest run tests/limits-race.db.test.ts
// It creates its own TEST rows and deletes them again.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../lib/db";
import { COUPON_USED_UP, LimitRefused, lockAndRecheckLimits } from "../lib/booking/server";
import { LOT_FULL_MESSAGE } from "../lib/booking/availability";

const run = process.env.RUN_DB_TESTS === "1";
const tag = `race${Date.now().toString(36)}`;
const PARALLEL = 6;

describe.skipIf(!run)("S6/S7: limits under parallel bookings (real database)", () => {
  let brandId = "";
  let locationId = "";
  let rateId = "";
  let customerId = "";
  let couponId = "";
  const arrivalAt = new Date("2031-05-10T08:00:00Z");
  const departureAt = new Date("2031-05-14T08:00:00Z");

  beforeAll(async () => {
    const brand = await db.brand.findFirstOrThrow({ select: { id: true } });
    brandId = brand.id;
    const loc = await db.location.create({ data: { brandId, name: `TEST ${tag}`, type: "OUTDOOR", capacity: 1 } });
    locationId = loc.id;
    const rate = await db.rate.create({ data: { brandId, locationId, name: `TEST ${tag}`, service: "SHUTTLE", lotType: "OUTDOOR", active: false } });
    rateId = rate.id;
    const customer = await db.customer.create({ data: { firstName: "Race", lastName: `TEST${tag}`, email: `${tag}@example.test` } });
    customerId = customer.id;
    const coupon = await db.coupon.create({ data: { code: `TEST${tag.toUpperCase()}`, kind: "PERCENT", value: 10, maxUses: 1 } });
    couponId = coupon.id;
  });

  afterAll(async () => {
    if (!run) return;
    await db.booking.deleteMany({ where: { rateId } });
    await db.coupon.deleteMany({ where: { id: couponId } });
    await db.rate.deleteMany({ where: { id: rateId } });
    await db.location.deleteMany({ where: { id: locationId } });
    await db.customer.deleteMany({ where: { id: customerId } });
    await db.$disconnect();
  });

  /** One booking attempt like the checkout does it: lock + check again, then insert, in one transaction. */
  const attempt = (i: number, opts: { checkLot: boolean; couponId: string | null }) =>
    db.$transaction(async (tx) => {
      const refused = await lockAndRecheckLimits(tx, { locationId, arrivalAt, departureAt, couponId: opts.couponId, checkLot: opts.checkLot });
      if (refused) throw new LimitRefused(refused);
      // a little time between check and insert makes the race window real
      await new Promise((r) => setTimeout(r, 30));
      return tx.booking.create({
        data: {
          code: `R${tag.slice(-4).toUpperCase()}${i}${Math.floor(Math.random() * 1000)}`.slice(0, 12),
          brandId, customerId, rateId, arrivalAt, departureAt, plate: "D TE 1", priceCents: 1000,
          status: "confirmed", couponId: opts.couponId,
        },
      });
    });

  const settle = async (n: number, opts: { checkLot: boolean; couponId: string | null }) => {
    const results = await Promise.allSettled(Array.from({ length: n }, (_, i) => attempt(i, opts)));
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const reasons = results.flatMap((r) => (r.status === "rejected" ? [(r.reason as Error).message] : []));
    return { ok, reasons };
  };

  it("lot with capacity 1: exactly one of the parallel bookings is saved", async () => {
    const r = await settle(PARALLEL, { checkLot: true, couponId: null });
    expect(r.ok).toBe(1);
    expect(r.reasons).toEqual(Array(PARALLEL - 1).fill(LOT_FULL_MESSAGE));
    await db.booking.deleteMany({ where: { rateId } });
  });

  it("coupon with max. 1 use: exactly one parallel booking gets it (staff path, lot not checked)", async () => {
    const r = await settle(PARALLEL, { checkLot: false, couponId });
    expect(r.ok).toBe(1);
    expect(r.reasons).toEqual(Array(PARALLEL - 1).fill(COUPON_USED_UP));
  });

  it("a cancelled booking frees the coupon use again", async () => {
    await db.booking.updateMany({ where: { rateId }, data: { status: "cancelled" } });
    const r = await settle(2, { checkLot: false, couponId });
    expect(r.ok).toBe(1);
  });
});
