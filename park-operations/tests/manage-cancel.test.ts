import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { customerCancelDecision, sameEmail, type CustomerCancelInput } from "../lib/booking/customer-cancel";
import { planRefunds, refundAccepted, totalRefundable, type RefundablePayment } from "../lib/payments/refund-rules";
import { bucketFor, clientAddress, clientAddressConfig, hashSubject, RATE_RULES, withinLimit } from "../lib/security/rate-limit-rules";

const arrival = new Date("2026-12-10T10:00:00Z");
const base: CustomerCancelInput = {
  status: "confirmed",
  transferStatus: "expected",
  source: "WEBSITE",
  paymentMethod: "ONLINE",
  paid: true,
  arrivalAt: arrival,
  now: new Date("2026-12-08T10:00:00Z"), // 48 h before
  freeCancelHours: 24,
  refundableOnlineCents: 8900,
};

describe("customerCancelDecision", () => {
  it("free + paid online → full online refund", () => {
    const d = customerCancelDecision(base);
    assert.equal(d.ok, true);
    assert.equal(d.ok && d.refundCents, 8900);
    assert.equal(d.deadline.toISOString(), "2026-12-09T10:00:00.000Z");
  });
  it("exactly at the deadline is still free", () => {
    assert.equal(customerCancelDecision({ ...base, now: new Date("2026-12-09T10:00:00Z") }).ok, true);
  });
  it("one minute after the deadline → too late", () => {
    const d = customerCancelDecision({ ...base, now: new Date("2026-12-09T10:01:00Z") });
    assert.deepEqual(d.ok ? null : d.reason, "too_late");
  });
  it("uses the brand's window, not a fixed 24 h", () => {
    assert.equal(customerCancelDecision({ ...base, freeCancelHours: 72 }).ok, false);
  });
  it("cash, unpaid → free, nothing to refund", () => {
    const d = customerCancelDecision({ ...base, paymentMethod: "CASH", paid: false, refundableOnlineCents: 0 });
    assert.equal(d.ok && d.refundCents, 0);
  });
  const reason = (i: Partial<CustomerCancelInput>) => {
    const d = customerCancelDecision({ ...base, ...i });
    return d.ok ? "ok" : d.reason;
  };
  it("refuses cancelled, arrived, pending, partner and paid-on-site bookings", () => {
    assert.equal(reason({ status: "cancelled" }), "already_cancelled");
    assert.equal(reason({ transferStatus: "arrived_at_lot" }), "arrived");
    assert.equal(reason({ status: "unconfirmed", paid: false }), "payment_pending");
    assert.equal(reason({ source: "PARTNER_PORTAL" }), "partner");
    assert.equal(reason({ source: "XPARK" }), "partner");
    assert.equal(reason({ paymentMethod: "PARTNER" }), "partner");
    assert.equal(reason({ paymentMethod: "CASH", paid: true }), "paid_on_site");
    assert.equal(reason({ paymentMethod: "EC", paid: true }), "paid_on_site");
  });
  it("phone booking paid online is allowed", () => assert.equal(reason({ source: "PHONE" }), "ok"));
});

describe("sameEmail", () => {
  it("ignores case and spaces", () => assert.equal(sameEmail("  Max@Example.test ", "max@example.test"), true));
  it("rejects different or empty", () => {
    assert.equal(sameEmail("a@example.test", "b@example.test"), false);
    assert.equal(sameEmail("", ""), false);
  });
});

const pay = (p: Partial<RefundablePayment>): RefundablePayment => ({
  id: "p1",
  method: "ONLINE",
  status: "PAID",
  amountCents: 5000,
  refundedCents: 0,
  stripePaymentIntentId: "pi_1",
  paymentAccountId: "acc",
  createdAt: new Date("2026-12-01T10:00:00Z"),
  ...p,
});

describe("planRefunds", () => {
  it("refunds from one payment", () => {
    assert.deepEqual(planRefunds([pay({})], 5000), { parts: [{ paymentId: "p1", amountCents: 5000 }], restCents: 0 });
  });
  it("never more than what is left on a payment; the rest is reported", () => {
    assert.deepEqual(planRefunds([pay({ refundedCents: 1000 })], 5000), { parts: [{ paymentId: "p1", amountCents: 4000 }], restCents: 1000 });
  });
  it("newest payment first, spread over several", () => {
    const r = planRefunds([pay({ id: "old" }), pay({ id: "new", amountCents: 2000, createdAt: new Date("2026-12-02T10:00:00Z") })], 6000);
    assert.deepEqual(r.parts, [{ paymentId: "new", amountCents: 2000 }, { paymentId: "old", amountCents: 4000 }]);
    assert.equal(r.restCents, 0);
  });
  it("skips pending, refunded, cash and payments without Stripe data", () => {
    const ps = [
      pay({ id: "a", status: "PENDING" }),
      pay({ id: "b", status: "REFUNDED" }),
      pay({ id: "c", method: "CASH", stripePaymentIntentId: null }),
      pay({ id: "d", paymentAccountId: null }),
    ];
    assert.equal(totalRefundable(ps), 0);
    assert.deepEqual(planRefunds(ps, 1000), { parts: [], restCents: 1000 });
  });
  it("zero or negative → nothing", () => assert.deepEqual(planRefunds([pay({})], 0), { parts: [], restCents: 0 }));
  it("accepted Stripe states", () => {
    assert.equal(refundAccepted("succeeded"), true);
    assert.equal(refundAccepted("pending"), true);
    assert.equal(refundAccepted("failed"), false);
    assert.equal(refundAccepted("canceled"), false);
  });
});

describe("rate limit rules", () => {
  const now = new Date("2026-12-01T10:05:00Z");
  it("same window → same key, next window → new key", () => {
    const a = bucketFor("manageView", "h", now);
    const b = bucketFor("manageView", "h", new Date("2026-12-01T10:09:59Z"));
    const c = bucketFor("manageView", "h", new Date("2026-12-01T10:10:00Z"));
    assert.equal(a.key, b.key);
    assert.notEqual(a.key, c.key);
    assert.equal(a.expiresAt.toISOString(), "2026-12-01T10:10:00.000Z");
  });
  it("rules and subjects are separate counters", () => {
    assert.notEqual(bucketFor("manageView", "h", now).key, bucketFor("codePage", "h", now).key);
    assert.notEqual(hashSubject("1.2.3.4", "s"), hashSubject("1.2.3.5", "s"));
  });
  it("hash does not contain the address", () => assert.equal(hashSubject("1.2.3.4", "s").includes("1.2.3.4"), false));
  it("limit is inclusive", () => {
    const r = RATE_RULES.cancelCode;
    assert.equal(withinLimit(r.limit, r), true);
    assert.equal(withinLimit(r.limit + 1, r), false);
  });
  const h = (m: Record<string, string>) => (n: string) => m[n] ?? null;
  it("client address: right-most X-Forwarded-For by default, client-set headers ignored", () => {
    // Default: X-Forwarded-For, one proxy of ours → the right-most entry; other headers are ignored (S2)
    assert.equal(clientAddress(h({ "x-forwarded-for": "6.6.6.6, 1.1.1.1" })), "1.1.1.1");
    assert.equal(clientAddress(h({ "cf-connecting-ip": "9.9.9.9", "x-real-ip": "8.8.8.8", "x-forwarded-for": "1.1.1.1" })), "1.1.1.1");
    assert.equal(clientAddress(h({ "cf-connecting-ip": "9.9.9.9" })), "unknown");
    assert.equal(clientAddress(h({})), "unknown");
  });

  it("forged left entries of X-Forwarded-For never change the address", () => {
    const real = "203.0.113.7";
    for (const forged of ["1.2.3.4", "1.2.3.4, 5.6.7.8", "x"]) {
      assert.equal(clientAddress(h({ "x-forwarded-for": `${forged}, ${real}` })), real);
    }
  });

  it("two proxies of ours (TRUSTED_PROXY_HOPS=2) → second entry from the right", () => {
    const cfg = clientAddressConfig({ TRUSTED_PROXY_HOPS: "2" });
    assert.equal(clientAddress(h({ "x-forwarded-for": "6.6.6.6, 1.1.1.1, 10.0.0.1" }), cfg), "1.1.1.1");
    assert.equal(clientAddress(h({ "x-forwarded-for": "1.1.1.1" }), cfg), "1.1.1.1");
  });

  it("CLIENT_IP_HEADER: only that header counts", () => {
    const cfg = clientAddressConfig({ CLIENT_IP_HEADER: "CF-Connecting-IP" });
    assert.deepEqual(cfg, { header: "cf-connecting-ip", hops: 1 });
    assert.equal(clientAddress(h({ "cf-connecting-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1" }), cfg), "9.9.9.9");
    assert.equal(clientAddress(h({ "x-forwarded-for": "1.1.1.1" }), cfg), "unknown");
  });

  it("bad settings fall back to the safe default", () => {
    assert.deepEqual(clientAddressConfig({ CLIENT_IP_HEADER: "x y", TRUSTED_PROXY_HOPS: "0" }), { header: null, hops: 1 });
    assert.deepEqual(clientAddressConfig({ TRUSTED_PROXY_HOPS: "abc" }), { header: null, hops: 1 });
  });
});
