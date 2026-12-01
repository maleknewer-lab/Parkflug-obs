import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  berlinDayRange,
  buildTransferDay,
  canCheckIn,
  canCheckOut,
  matchesFilters,
  nextStep,
  openAmountCents,
  openSummary,
  overstayDays,
  overstayFeeCents,
  parseSignature,
  parseSpaceLabel,
  shiftDay,
  tileCounts,
  type TransferInput,
} from "../lib/transfers";

const day = berlinDayRange("2026-12-10")!;
const t = (s: string) => new Date(s);
const bk = (p: Partial<TransferInput> = {}): TransferInput => ({
  status: "confirmed",
  transferStatus: "expected",
  arrivalAt: t("2026-12-10T08:00:00Z"),
  departureAt: t("2026-12-17T08:00:00Z"),
  service: "SHUTTLE",
  lotType: "OUTDOOR",
  adults: 2,
  kids: 0,
  seatBaby: 0,
  seatKind: 0,
  seatBoost: 0,
  customerNote: null,
  internalNote: null,
  ...p,
});

describe("berlinDayRange", () => {
  it("winter day = UTC+1", () => {
    assert.equal(day.start.toISOString(), "2026-12-09T23:00:00.000Z");
    assert.equal(day.end.toISOString(), "2026-12-10T23:00:00.000Z");
  });
  it("DST change day has 23 hours", () => {
    const r = berlinDayRange("2026-03-29")!;
    assert.equal((r.end.getTime() - r.start.getTime()) / 3_600_000, 23);
  });
  it("rejects bad input", () => assert.equal(berlinDayRange("10.12.2026"), null));
  it("shiftDay crosses months", () => {
    assert.equal(shiftDay("2026-11-30", 1), "2026-12-01");
    assert.equal(shiftDay("2026-03-01", -1), "2026-02-28");
  });
});

describe("buildTransferDay", () => {
  const now = t("2026-12-10T12:00:00Z");
  it("arrival and pickup of the day; cancelled never shows, unconfirmed shows (marked in the UI)", () => {
    const r = buildTransferDay(
      [
        bk(),
        bk({ arrivalAt: t("2026-12-03T08:00:00Z"), departureAt: t("2026-12-10T15:00:00Z"), transferStatus: "arrived_at_lot" }),
        bk({ status: "cancelled" }),
        bk({ status: "unconfirmed" }),
      ],
      day,
      now,
    );
    assert.equal(r.arrivals.length, 2);
    assert.equal(r.arrivals.filter((a) => a.booking.status === "unconfirmed").length, 1);
    assert.equal(r.pickups.length, 1);
  });
  it("arrival is late 30 min after the planned time, done after check-in", () => {
    const r = buildTransferDay([bk(), bk({ arrivalAt: t("2026-12-10T11:45:00Z") }), bk({ transferStatus: "arrived_at_lot" })], day, now);
    // 08:00 open → late; 11:45 open → not yet late at 12:00; checked in → done
    const byTime = r.arrivals.map((a) => [a.at.toISOString().slice(11, 16), a.late, a.done]);
    assert.deepEqual(byTime, [["08:00", true, false], ["08:00", false, true], ["11:45", false, false]]);
  });
  it("overdue: car from an earlier pickup day still on the lot shows today only", () => {
    const b = bk({ arrivalAt: t("2026-12-01T08:00:00Z"), departureAt: t("2026-12-08T08:00:00Z"), transferStatus: "back_at_lot" });
    const today = buildTransferDay([b], day, now);
    assert.equal(today.pickups.length, 1);
    assert.equal(today.pickups[0].overdue, true);
    assert.equal(today.pickups[0].late, true);
    const otherDay = buildTransferDay([b], berlinDayRange("2026-12-11")!, now);
    assert.equal(otherDay.pickups.length, 0);
  });
  it("departed pickups are done; sorted by time", () => {
    const r = buildTransferDay(
      [
        bk({ arrivalAt: t("2026-12-01T08:00:00Z"), departureAt: t("2026-12-10T18:00:00Z"), transferStatus: "arrived_at_lot" }),
        bk({ arrivalAt: t("2026-12-01T08:00:00Z"), departureAt: t("2026-12-10T09:00:00Z"), transferStatus: "departed" }),
      ],
      day,
      now,
    );
    assert.deepEqual(r.pickups.map((p) => p.done), [true, false]);
  });
});

describe("filters, tiles, summary", () => {
  const now = t("2026-12-10T06:00:00Z");
  const rows = (() => {
    const r = buildTransferDay(
      [
        bk({ service: "SHUTTLE", lotType: "GARAGE", kids: 1, seatBaby: 1 }),
        bk({ service: "VALET", lotType: "OUTDOOR", customerNote: "Ski" }),
        bk({ service: "SHUTTLE", lotType: "OUTDOOR", transferStatus: "arrived_at_lot" }),
        bk({ arrivalAt: t("2026-12-01T08:00:00Z"), departureAt: t("2026-12-10T10:00:00Z"), transferStatus: "arrived_at_lot", lotType: "GARAGE" }),
      ],
      day,
      now,
    );
    return [...r.arrivals, ...r.pickups];
  })();
  const none = { svc: "alle", lot: "alle", view: "alle" } as const;
  it("service tiles respect the lot filter and vice versa", () => {
    const c = tileCounts(rows, { ...none, lot: "GARAGE" });
    assert.deepEqual(c.service.alle, { total: 2, arrivals: 1, pickups: 1 });
    assert.equal(c.service.VALET.total, 0);
    assert.equal(c.lot.alle.total, 4); // lot row ignores its own filter
    const d = tileCounts(rows, { ...none, svc: "VALET" });
    assert.deepEqual([d.lot.GARAGE.total, d.lot.OUTDOOR.total], [0, 1]);
  });
  it("view filters: open and with note", () => {
    assert.equal(rows.filter((r) => matchesFilters(r, { ...none, view: "offen" })).length, 3);
    assert.equal(rows.filter((r) => matchesFilters(r, { ...none, view: "hinweise" })).length, 1);
  });
  it("summary counts open persons, kids and seats", () => {
    assert.deepEqual(openSummary(rows), { persons: 7, kids: 1, seatBaby: 1, seatKind: 0, seatBoost: 0, open: 3 });
  });
});

describe("check-in / check-out flow", () => {
  it("who may check in / out", () => {
    assert.equal(canCheckIn({ status: "confirmed", transferStatus: "expected" }), true);
    assert.equal(canCheckIn({ status: "cancelled", transferStatus: "expected" }), false);
    assert.equal(canCheckIn({ status: "confirmed", transferStatus: "arrived_at_lot" }), false);
    assert.equal(canCheckOut({ status: "confirmed", transferStatus: "arrived_at_lot" }), true);
    assert.equal(canCheckOut({ status: "confirmed", transferStatus: "back_at_lot" }), true);
    assert.equal(canCheckOut({ status: "confirmed", transferStatus: "expected" }), false);
    assert.equal(canCheckOut({ status: "confirmed", transferStatus: "departed" }), false);
  });
  it("steps in order, none before check-in or after back_at_lot", () => {
    assert.equal(nextStep({ status: "confirmed", transferStatus: "arrived_at_lot" }), "taken_to_airport");
    assert.equal(nextStep({ status: "confirmed", transferStatus: "waiting_for_pickup" }), "back_at_lot");
    assert.equal(nextStep({ status: "confirmed", transferStatus: "back_at_lot" }), null);
    assert.equal(nextStep({ status: "confirmed", transferStatus: "expected" }), null);
  });
  it("overstay counts Berlin calendar days after the departure day", () => {
    const dep = t("2026-12-10T08:00:00Z");
    assert.equal(overstayDays(dep, t("2026-12-10T22:30:00Z")), 0); // 23:30 Berlin, same day
    assert.equal(overstayDays(dep, t("2026-12-10T23:30:00Z")), 1); // 00:30 next day
    assert.equal(overstayDays(dep, t("2026-12-12T10:00:00Z")), 2);
    assert.equal(overstayDays(dep, t("2026-12-09T10:00:00Z")), 0);
  });
  it("fee per lot type from the brand", () => {
    const brand = { overstayFeeGarageCents: 2000, overstayFeeOutdoorCents: 1500 };
    assert.equal(overstayFeeCents(2, "GARAGE", brand), 4000);
    assert.equal(overstayFeeCents(2, "OUTDOOR", brand), 3000);
    assert.equal(overstayFeeCents(0, "OUTDOOR", brand), 0);
  });
  it("open amount", () => {
    assert.equal(openAmountCents({ priceCents: 8900, paid: false, paymentMethod: "CASH", takenCents: 0 }), 8900);
    assert.equal(openAmountCents({ priceCents: 8900, paid: false, paymentMethod: "CASH", takenCents: 4000 }), 4900);
    assert.equal(openAmountCents({ priceCents: 8900, paid: true, paymentMethod: "CASH", takenCents: 0 }), 0);
    assert.equal(openAmountCents({ priceCents: 8900, paid: false, paymentMethod: "PARTNER", takenCents: 0 }), 0);
  });
  it("space label and signature parsing", () => {
    assert.equal(parseSpaceLabel(" p3-48 "), "P3-48");
    assert.equal(parseSpaceLabel(""), null);
    assert.equal(parseSpaceLabel("<script>"), undefined);
    assert.equal(parseSignature("data:image/png;base64," + "A".repeat(200)), "data:image/png;base64," + "A".repeat(200));
    assert.equal(parseSignature("data:image/svg+xml;base64," + "A".repeat(200)), null);
    assert.equal(parseSignature(""), null);
  });
});

import { pickupIsDue } from "@/lib/transfers";
describe("pickupIsDue", () => {
  const now = new Date("2026-12-10T08:00:00Z");
  it("hidden before the pickup day, shown on it, or when the customer is back", () => {
    assert.equal(pickupIsDue({ transferStatus: "arrived_at_lot", departureAt: new Date("2026-12-12T10:00:00Z") }, now), false);
    assert.equal(pickupIsDue({ transferStatus: "arrived_at_lot", departureAt: new Date("2026-12-10T20:00:00Z") }, now), true);
    assert.equal(pickupIsDue({ transferStatus: "waiting_for_pickup", departureAt: new Date("2026-12-12T10:00:00Z") }, now), true);
    assert.equal(pickupIsDue({ transferStatus: "arrived_at_lot", departureAt: new Date("2026-12-09T20:00:00Z") }, now), true);
  });
});
