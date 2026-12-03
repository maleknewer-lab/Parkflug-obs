import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { adapterFor, connectionBlocker, eurToCents, getJson, latestPerRef, parseXpark, parseXparkProducts, syncBlocker, xparkAdapter, type ChannelAdapter } from "../lib/channels/adapters";
import { openConflict, overCapacity } from "../lib/channels/conflict";
import { nextCursor, planSync, runSummary, validateIncoming, type ExistingBooking, type IncomingBooking } from "../lib/channels/sync";

const inc = (o: Partial<IncomingBooking> = {}): IncomingBooking => ({
  externalRef: "XP-1001", status: "active", productCode: "DUS-OUT",
  arrivalAt: new Date("2026-12-10T07:00:00Z"), departureAt: new Date("2026-12-17T17:00:00Z"),
  grossCents: 6000, commissionCents: null, firstName: "Max", lastName: "TESTimport", email: "max@example.test",
  phone: "+49 211 1", plate: "d xp 1", vehicle: null, adults: 2, kids: 0, outboundFlight: null, returnFlight: null,
  customerNote: null, changedAt: new Date("2026-12-02T10:00:00Z"), ...o,
});
const existing = (o: Partial<ExistingBooking> = {}): ExistingBooking => ({
  id: "b1", status: "confirmed", transferStatus: "expected", rateId: "r1",
  arrivalAt: new Date("2026-12-10T07:00:00Z"), departureAt: new Date("2026-12-17T17:00:00Z"), priceCents: 6000,
  commissionCents: 1200, plate: "D XP 1", vehicle: null, adults: 2, kids: 0, outboundFlight: null, returnFlight: null,
  customerNote: null, ...o,
});

describe("validateIncoming", () => {
  it("accepts a normal booking and a bare cancellation", () => {
    assert.equal(validateIncoming(inc()), null);
    assert.equal(validateIncoming(inc({ status: "cancelled", grossCents: 0, lastName: "" })), null);
  });
  it("rejects broken deliveries", () => {
    assert.ok(validateIncoming(inc({ externalRef: "" })));
    assert.ok(validateIncoming(inc({ externalRef: "a b" })));
    assert.ok(validateIncoming(inc({ departureAt: new Date("2026-12-01T00:00:00Z") })));
    assert.ok(validateIncoming(inc({ arrivalAt: new Date("x") })));
    assert.ok(validateIncoming(inc({ grossCents: 0 })));
    assert.ok(validateIncoming(inc({ commissionCents: 7000 })));
    assert.equal(validateIncoming(inc({ plate: "" })), null); // a missing plate does not stop the import
    assert.ok(validateIncoming(inc({ adults: 0 })));
  });
});

describe("planSync", () => {
  it("new booking → create with portal price, commission from the channel, plate upper-case", () => {
    const p = planSync(inc(), null, "r1", 2000);
    assert.equal(p.action, "create");
    if (p.action === "create") {
      assert.equal(p.fields.priceCents, 6000);
      assert.equal(p.fields.commissionCents, 1200);
      assert.equal(p.fields.plate, "D XP 1");
      assert.equal(p.fields.rateId, "r1");
    }
  });
  it("a commission sent by the portal wins", () => {
    const p = planSync(inc({ commissionCents: 900 }), null, "r1", 2000);
    assert.ok(p.action === "create" && p.fields.commissionCents === 900);
  });
  it("unknown product code → error, never guessed", () => {
    const p = planSync(inc(), null, null, 2000);
    assert.equal(p.action, "error");
  });
  it("same delivery again → unchanged", () => {
    assert.deepEqual(planSync(inc(), existing(), "r1", 2000), { action: "skip", reason: "unverändert" });
  });
  it("changed dates / price → update with old → new", () => {
    const p = planSync(inc({ departureAt: new Date("2026-12-18T17:00:00Z"), grossCents: 6500 }), existing(), "r1", 2000);
    assert.equal(p.action, "update");
    if (p.action === "update") {
      assert.deepEqual(Object.keys(p.changes).sort(), ["commissionCents", "departureAt", "priceCents"]);
      assert.deepEqual(p.changes.priceCents, { from: 6000, to: 6500 });
    }
  });
  it("existing booking keeps its rate when the code is no longer mapped", () => {
    const p = planSync(inc({ grossCents: 6100 }), existing(), null, 2000);
    assert.ok(p.action === "update" && p.fields.rateId === "r1");
  });
  it("cancellation from the portal: free when refunded (or unknown), late without refund", () => {
    assert.deepEqual(planSync(inc({ status: "cancelled" }), existing(), "r1", 2000), { action: "cancel", free: true });
    assert.deepEqual(planSync(inc({ status: "cancelled", refunded: true }), existing(), "r1", 2000), { action: "cancel", free: true });
    assert.deepEqual(planSync(inc({ status: "cancelled", refunded: false }), existing(), "r1", 2000), { action: "cancel", free: false });
    assert.equal(planSync(inc({ status: "cancelled" }), null, "r1", 2000).action, "skip");
    assert.equal(planSync(inc({ status: "cancelled" }), existing({ status: "cancelled", cancelFree: true }), "r1", 2000).action, "skip");
  });
  it("refund reported after a late cancellation → refund (storno)", () => {
    assert.equal(planSync(inc({ status: "cancelled", refunded: true }), existing({ status: "cancelled", cancelFree: false }), "r1", 2000).action, "refund");
    assert.equal(planSync(inc({ status: "cancelled", refunded: false }), existing({ status: "cancelled", cancelFree: false }), "r1", 2000).action, "skip");
  });
  it("car already here when the portal cancels → the office decides (conflict, not error)", () => {
    assert.equal(planSync(inc({ status: "cancelled" }), existing({ transferStatus: "arrived_at_lot" }), "r1", 2000).action, "conflict");
  });
  it("cancelled here, active at the portal → never re-opened automatically", () => {
    assert.equal(planSync(inc(), existing({ status: "cancelled" }), "r1", 2000).action, "conflict");
  });
});

describe("nextCursor", () => {
  const at = (s: string) => ({ changedAt: new Date(s) });
  it("newest change minus one minute overlap", () => {
    assert.equal(nextCursor(null, [at("2026-12-02T10:00:00Z"), at("2026-12-02T11:00:00Z")], false), "2026-12-02T10:59:00.000Z");
  });
  it("keeps the old cursor without changes, on failures, and never moves back", () => {
    assert.equal(nextCursor("2026-12-02T09:00:00.000Z", [], false), "2026-12-02T09:00:00.000Z");
    assert.equal(nextCursor("2026-12-02T09:00:00.000Z", [at("2026-12-02T11:00:00Z")], true), "2026-12-02T09:00:00.000Z");
    assert.equal(nextCursor("2026-12-02T12:00:00.000Z", [at("2026-12-02T11:00:00Z")], false), "2026-12-02T12:00:00.000Z");
    assert.equal(nextCursor(null, [{ changedAt: null }], false), null);
  });
});

describe("runSummary", () => {
  it("German one-liner", () => {
    assert.equal(runSummary({ fetched: 3, created: 1, updated: 1, cancelled: 0, skipped: 1, failed: 0 }), "3 abgerufen · 1 neu · 1 geändert · 0 storniert · 1 unverändert");
  });
});

describe("syncBlocker / adapters", () => {
  const ready: ChannelAdapter = { ...xparkAdapter, ready: true };
  const c = { active: true, intake: "API_PULL", kind: "XPARK", apiBaseUrl: "https://x-parkairport.de", apiKeyEnv: "XPARK_API_KEY_DUS" };
  it("X-Park adapter is ready (format confirmed 2026-12-03)", () => {
    assert.equal(adapterFor("XPARK"), xparkAdapter);
    assert.equal(adapterFor("PORTAL"), null);
    assert.equal(syncBlocker(c, { XPARK_API_KEY_DUS: "k" }, xparkAdapter), null);
  });
  it("needs active, API_PULL, URL, variable name and the variable on the server", () => {
    const env = { XPARK_API_KEY_DUS: "k" };
    assert.equal(syncBlocker(c, env, ready), null);
    assert.ok(syncBlocker({ ...c, active: false }, env, ready));
    assert.ok(syncBlocker({ ...c, intake: "MANUAL" }, env, ready));
    assert.ok(syncBlocker({ ...c, apiBaseUrl: null }, env, ready));
    assert.ok(syncBlocker({ ...c, apiKeyEnv: null }, env, ready));
    assert.ok(syncBlocker(c, {}, ready)?.includes("XPARK_API_KEY_DUS"));
    assert.ok(syncBlocker({ ...c, kind: "PORTAL" }, env, null));
  });
  it("S3: a stored row with another host or a non-channel variable is refused before any call", () => {
    const env = { XPARK_API_KEY_DUS: "k", AUTH_SECRET: "s", CHANNEL_API_KEY_X: "k" };
    assert.ok(syncBlocker({ ...c, apiBaseUrl: "https://attacker.example" }, env, ready));
    assert.ok(syncBlocker({ ...c, apiBaseUrl: "https://x-parkairport.de.attacker.example" }, env, ready));
    assert.ok(syncBlocker({ ...c, apiKeyEnv: "AUTH_SECRET" }, env, ready));
    assert.equal(connectionBlocker({ ...c, apiKeyEnv: "CHANNEL_API_KEY_X" }, env, ready), null);
    assert.ok(connectionBlocker({ ...c, apiKeyEnv: "STRIPE_SECRET_KEY" }, env, ready));
  });
  it("X-Park fetch: path, changed_since, cursor pages, bearer key; key never in the error", async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const pages = [
      { data: [{ id: "a" }], next_cursor: "c2", has_more: true },
      { data: [{ id: "b" }], next_cursor: null, has_more: false },
    ];
    const fake = (async (url: string, init?: RequestInit) => {
      seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
      return new Response(JSON.stringify(pages[seen.length - 1]), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await xparkAdapter.fetchChanges({ baseUrl: "https://x-park.test/", apiKey: "xpk_secret", since: "2026-12-02T10:59:00.000Z", limit: 200, fetchImpl: fake });
    assert.ok(r.ok && r.items.length === 2 && r.complete);
    assert.equal(seen[0].url, "https://x-park.test/api/partner/bookings?limit=200&changed_since=2026-12-02T10%3A59%3A00.000Z");
    assert.equal(seen[1].url, "https://x-park.test/api/partner/bookings?limit=200&changed_since=2026-12-02T10%3A59%3A00.000Z&cursor=c2");
    assert.equal(seen[0].auth, "Bearer xpk_secret");
    // page limit → not complete (the cursor continues on the next run)
    const endless = (async () => new Response(JSON.stringify({ data: [{ id: "x" }], next_cursor: "n", has_more: true }), { status: 200 })) as unknown as typeof fetch;
    const r2 = await xparkAdapter.fetchChanges({ baseUrl: "https://x-park.test", apiKey: "k", since: null, limit: 9999, maxPages: 3, fetchImpl: endless });
    assert.ok(r2.ok && r2.items.length === 3 && !r2.complete);
    // a plain list is not the X-Park format
    const plain = (async () => new Response("[]", { status: 200 })) as unknown as typeof fetch;
    const r3 = await xparkAdapter.fetchChanges({ baseUrl: "https://x-park.test", apiKey: "k", since: null, limit: 10, fetchImpl: plain });
    assert.ok(!r3.ok);
    const denied = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
    const e = await getJson("https://x-park.test/x", "xpk_secret", denied);
    assert.ok(!e.ok && e.httpStatus === 401 && !e.error.includes("xpk_secret"));
  });
});

// Fawaz's sample answer of GET /api/partner/bookings (fake data, 2026-12-03)
const SAMPLE = {
  data: [
    {
      id: "bk_demo1", reference: "bk_demo1", operator_id: "prov_demo", product_id: "lst_demo_shuttle", airport: "DUS",
      status: "confirmed", arrival_at: "2026-12-20T05:30:00.000Z", departure_at: "2026-12-27T21:15:00.000Z",
      vehicle_registration: "D-AB 1234",
      customer: { name: "Max Muster", first_name: "Max", last_name: "Muster", email: "max@example.com", phone: "+49 170 0000000" },
      travellers: 2, price: { total: "64.90", provider_share: "49.92", booking_fee: "2.50", currency: "EUR" },
      created_at: "2026-12-03T08:00:00.000Z", updated_at: "2026-12-03T09:10:00.000Z", cancellation: null, refund: null,
    },
    {
      id: "bk_demo2", reference: "bk_demo2", operator_id: "prov_demo", product_id: "lst_demo_shuttle", airport: "DUS",
      status: "cancelled", arrival_at: "2026-12-22T06:00:00.000Z", departure_at: "2026-12-29T18:00:00.000Z",
      vehicle_registration: "D-CD 5678",
      customer: { name: "Erika Beispiel", first_name: "Erika", last_name: "Beispiel", email: "erika@example.com", phone: "+49 171 0000000" },
      travellers: 3, price: { total: "59.90", provider_share: "45.92", booking_fee: "2.50", currency: "EUR" },
      created_at: "2026-12-01T10:00:00.000Z", updated_at: "2026-12-03T09:20:00.000Z",
      cancellation: { cancelled_at: "2026-12-03T09:20:00.000Z", reason: "Trip cancelled" },
      refund: { amount: "59.90", currency: "EUR", refunded_at: "2026-12-03T09:21:00.000Z" },
    },
  ],
  next_cursor: null,
  has_more: false,
};

describe("X-Park parse (sample answer)", () => {
  it("amounts as strings → cents", () => {
    assert.equal(eurToCents("64.90"), 6490);
    assert.equal(eurToCents("2.5"), 250);
    assert.equal(eurToCents("64"), 6400);
    assert.equal(eurToCents(49.92), 4992);
    assert.equal(eurToCents("-1"), null);
    assert.equal(eurToCents("abc"), null);
  });
  it("confirmed booking: our price = total − booking fee, commission = price − provider share (20 %)", () => {
    const p = parseXpark(SAMPLE.data[0]);
    assert.ok(p.ok);
    if (!p.ok) return;
    const b = p.booking;
    assert.equal(b.externalRef, "bk_demo1");
    assert.equal(b.status, "active");
    assert.equal(b.productCode, "lst_demo_shuttle");
    assert.equal(b.grossCents, 6240);
    assert.equal(b.commissionCents, 1248); // 20 % of 62.40
    assert.equal(b.arrivalAt.toISOString(), "2026-12-20T05:30:00.000Z");
    assert.equal(b.changedAt?.toISOString(), "2026-12-03T09:10:00.000Z");
    assert.deepEqual([b.firstName, b.lastName, b.email, b.phone, b.plate, b.adults, b.kids], ["Max", "Muster", "max@example.com", "+49 170 0000000", "D-AB 1234", 2, 0]);
    assert.equal(validateIncoming(b), null);
    const plan = planSync(b, null, "r1", 2000);
    assert.ok(plan.action === "create" && plan.fields.priceCents === 6240 && plan.fields.commissionCents === 1248);
  });
  it("cancelled with refund → free cancellation", () => {
    const p = parseXpark(SAMPLE.data[1]);
    assert.ok(p.ok && p.booking.status === "cancelled" && p.booking.refunded === true);
  });
  it("cancelled without refund (yet) → late cancellation", () => {
    const p = parseXpark({ ...SAMPLE.data[1], refund: null });
    assert.ok(p.ok && p.booking.refunded === false);
  });
  it("rejects what it cannot read, with the X-Park id", () => {
    const bad = (o: object) => parseXpark({ ...SAMPLE.data[0], ...o });
    assert.deepEqual(bad({ status: "pending" }), { ok: false, ref: "bk_demo1", error: "Unbekannter Status „pending“" });
    assert.equal(bad({ arrival_at: "20.12.2026" }).ok, false);
    assert.equal(bad({ price: { total: "x" } }).ok, false);
    assert.equal(bad({ price: { total: "10.00", currency: "USD" } }).ok, false);
    assert.equal(bad({ price: { total: "10.00", provider_share: "20.00", booking_fee: "0" } }).ok, false);
    assert.deepEqual(parseXpark("x"), { ok: false, ref: null, error: "Eintrag ist kein Objekt" });
  });
  it("tolerates missing optional parts (name split, travellers, fee)", () => {
    const p = parseXpark({ ...SAMPLE.data[0], customer: { name: "Anna Maria TESTimport" }, travellers: null, price: { total: "50.00", currency: "EUR" } });
    assert.ok(p.ok);
    if (!p.ok) return;
    assert.deepEqual([p.booking.firstName, p.booking.lastName, p.booking.adults, p.booking.grossCents, p.booking.commissionCents], ["Anna Maria", "TESTimport", 1, 5000, null]);
  });
  it("same id twice in one pull → only the newest version", () => {
    const a = { externalRef: "x", changedAt: new Date("2026-12-03T09:00:00Z"), v: 1 };
    const b = { externalRef: "x", changedAt: new Date("2026-12-03T10:00:00Z"), v: 2 };
    assert.deepEqual(latestPerRef([b, a]).map((i) => i.v), [2]);
  });
  it("products of /api/partner/operators, read tolerantly", () => {
    assert.deepEqual(parseXparkProducts({ data: [{ id: "prov_demo", name: "DUS Valet", products: [{ id: "lst_1", name: "Valet" }, { id: "lst_2", title: "Garage" }] }] }), [
      { id: "lst_1", name: "Valet", operator: "DUS Valet" },
      { id: "lst_2", name: "Garage", operator: "DUS Valet" },
    ]);
    assert.deepEqual(parseXparkProducts({ id: "prov", listings: [{ id: "lst_3" }] }), [{ id: "lst_3", name: "lst_3", operator: "prov" }]);
    assert.deepEqual(parseXparkProducts(null), []);
  });
});

describe("portal conflict + capacity", () => {
  const at = (s: string) => new Date(s);
  it("open conflict until the office records a decision after it", () => {
    const c = { action: "channel_conflict", createdAt: at("2026-12-03T10:00:00Z"), changes: { reason: { from: null, to: "Storno vom Portal" } } };
    assert.deepEqual(openConflict([c]), { reason: "Storno vom Portal", at: c.createdAt });
    assert.equal(openConflict([c, { action: "channel_conflict_resolved", createdAt: at("2026-12-03T11:00:00Z"), changes: {} }]), null);
    assert.ok(openConflict([{ ...c, createdAt: at("2026-12-03T12:00:00Z") }, { action: "channel_conflict_resolved", createdAt: at("2026-12-03T11:00:00Z"), changes: {} }]));
    assert.equal(openConflict([]), null);
  });
  it("over capacity only when a day holds more cars than spaces", () => {
    assert.equal(overCapacity([3, 4], 4), null);
    assert.deepEqual(overCapacity([3, 5, 6], 4), { days: 2, peak: 6 });
    assert.equal(overCapacity([9], 0), null);
  });
});
