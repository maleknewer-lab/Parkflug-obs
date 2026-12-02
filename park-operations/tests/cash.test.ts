import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { allowedDay, closingMath, NO_COMPANY, registerCompanyId, summarizeDay, type CashEntryRow } from "../lib/cash/day";

const e = (p: Partial<CashEntryRow>): CashEntryRow => ({ kind: "PAYMENT", method: "CASH", amountCents: 1000, userId: "u1", userName: "Ali", ...p });

describe("summarizeDay", () => {
  const s = summarizeDay(
    [
      e({ amountCents: 5830 }),
      e({ userId: "u2", userName: "Fawaz", amountCents: 4300 }),
      e({ userId: "u2", userName: "Fawaz", amountCents: 2000, method: "EC" }),
      e({ kind: "HANDOVER", amountCents: 5000 }),
    ],
    [{ amountCents: 7300, refundedCents: 0 }, { amountCents: 4000, refundedCents: 4000 }],
    [
      { source: "PARTNER_PORTAL", priceCents: 7300, commissionCents: 1460 },
      { source: "PARTNER_PORTAL", priceCents: 6300, commissionCents: null },
      { source: "XPARK", priceCents: 6405, commissionCents: 1153 },
    ],
  );
  it("totals per kind; handovers are not income", () => {
    assert.equal(s.cashCents, 10130);
    assert.equal(s.ecCents, 2000);
    assert.equal(s.onlineCents, 11300);
    assert.equal(s.onlineRefundedCents, 4000);
    assert.equal(s.partnerCents, 20005);
    assert.equal(s.partnerCommissionCents, 2613);
    assert.equal(s.totalCents, 10130 + 2000 + 11300 + 20005);
    assert.equal(s.payments, 3 + 2 + 3);
  });
  it("per employee: Bar, EC, handed over, still holding", () => {
    assert.deepEqual(
      s.employees.map((x) => [x.name, x.payments, x.cashCents, x.ecCents, x.handedOverCents, x.holdingCents]),
      [["Ali", 1, 5830, 0, 5000, 830], ["Fawaz", 2, 4300, 2000, 0, 4300]],
    );
  });
  it("partner grouped by source", () => {
    assert.deepEqual(s.partnerBySource, [
      { source: "PARTNER_PORTAL", bookings: 2, cents: 13600, commissionCents: 1460 },
      { source: "XPARK", bookings: 1, cents: 6405, commissionCents: 1153 },
    ]);
  });
  it("holding never negative", () => {
    const t = summarizeDay([e({ kind: "HANDOVER", amountCents: 500 })], [], []);
    assert.equal(t.employees[0].holdingCents, 0);
  });
});

describe("closing", () => {
  it("expected = float + cash; difference = counted − expected", () => {
    assert.deepEqual(closingMath(15000, 14430, 29430), { expectedCents: 29430, differenceCents: 0 });
    assert.deepEqual(closingMath(15000, 0, 14500), { expectedCents: 15000, differenceCents: -500 });
  });
  it("register key", () => {
    assert.equal(registerCompanyId(NO_COMPANY), null);
    assert.equal(registerCompanyId("cmp1"), "cmp1");
  });
  it("day per role: only admin picks a day, never in the future", () => {
    assert.equal(allowedDay("any-day", "2026-11-20", "2026-11-29"), "2026-11-20");
    assert.equal(allowedDay("any-day", "2026-12-20", "2026-11-29"), "2026-11-29");
    assert.equal(allowedDay("today", "2026-11-20", "2026-11-29"), "2026-11-29");
    assert.equal(allowedDay("own-today", "2026-11-20", "2026-11-29"), "2026-11-29");
    assert.equal(allowedDay("any-day", null, "2026-11-29"), "2026-11-29");
  });
});

describe("summarizeDay partner groups (Phase 8)", () => {
  it("groups partner bookings by channel name, others by source", () => {
    const s = summarizeDay([], [], [
      { source: "PARTNER_PORTAL", channel: "Parkos", priceCents: 5000, commissionCents: 1000 },
      { source: "PARTNER_PORTAL", channel: "Parkos", priceCents: 3000, commissionCents: 600 },
      { source: "XPARK", channel: null, priceCents: 6000, commissionCents: 1200 },
    ]);
    assert.deepEqual(s.partnerBySource, [
      { source: "Parkos", bookings: 2, cents: 8000, commissionCents: 1600 },
      { source: "XPARK", bookings: 1, cents: 6000, commissionCents: 1200 },
    ]);
  });
});
