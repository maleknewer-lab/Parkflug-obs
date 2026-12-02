import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { adapterFor, getJson, syncBlocker, xparkAdapter, type ChannelAdapter } from "../lib/channels/adapters";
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
    assert.ok(validateIncoming(inc({ plate: " " })));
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
  it("cancellation from the portal", () => {
    assert.equal(planSync(inc({ status: "cancelled" }), existing(), "r1", 2000).action, "cancel");
    assert.equal(planSync(inc({ status: "cancelled" }), null, "r1", 2000).action, "skip");
    assert.equal(planSync(inc({ status: "cancelled" }), existing({ status: "cancelled" }), "r1", 2000).action, "skip");
    assert.equal(planSync(inc({ status: "cancelled" }), existing({ transferStatus: "arrived_at_lot" }), "r1", 2000).action, "error");
  });
  it("cancelled here, active at the portal → never re-opened automatically", () => {
    assert.equal(planSync(inc(), existing({ status: "cancelled" }), "r1", 2000).action, "error");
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
  const c = { active: true, intake: "API_PULL", kind: "XPARK", apiBaseUrl: "https://x-park.test", apiKeyEnv: "XPARK_API_KEY_DUS" };
  it("X-Park adapter exists but is not ready until the format is confirmed", () => {
    assert.equal(adapterFor("XPARK"), xparkAdapter);
    assert.equal(adapterFor("PORTAL"), null);
    assert.ok(syncBlocker(c, { XPARK_API_KEY_DUS: "k" }, xparkAdapter)?.includes("nicht bestätigt"));
    assert.equal(xparkAdapter.parse({}).ok, false);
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
  it("X-Park fetch: path, cursor, bearer key; key never in the error", async () => {
    let seen: { url: string; auth: string | null } | null = null;
    const fake = (async (url: string, init?: RequestInit) => {
      seen = { url, auth: new Headers(init?.headers).get("authorization") };
      return new Response(JSON.stringify([{ a: 1 }]), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await xparkAdapter.fetchChanges({ baseUrl: "https://x-park.test/", apiKey: "xpk_secret", since: "2026-12-02T10:59:00.000Z", limit: 200, fetchImpl: fake });
    assert.ok(r.ok && r.items.length === 1);
    assert.equal(seen!.url, "https://x-park.test/api/partner/bookings?limit=200&changed_since=2026-12-02T10%3A59%3A00.000Z");
    assert.equal(seen!.auth, "Bearer xpk_secret");
    const denied = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
    const e = await getJson("https://x-park.test/x", "xpk_secret", denied);
    assert.ok(!e.ok && e.httpStatus === 401 && !e.error.includes("xpk_secret"));
  });
});
