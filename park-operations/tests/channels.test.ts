import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  applyChannel,
  commissionFor,
  formatPercentBp,
  parseChannelForm,
  isAllowedApiUrl,
  parseEnvName,
  parsePercentBp,
  statementCsv,
  summarizeStatement,
} from "../lib/channels";
import { parseBookingForm } from "../lib/booking/form";

describe("parsePercentBp", () => {
  it("reads percent with comma or dot", () => {
    assert.equal(parsePercentBp("20"), 2000);
    assert.equal(parsePercentBp("12,5"), 1250);
    assert.equal(parsePercentBp("12.25 %"), 1225);
    assert.equal(parsePercentBp(""), 0);
    assert.equal(formatPercentBp(1250), "12,5");
  });
  it("rejects invalid or above 100 %", () => {
    for (const v of ["abc", "101", "-5", "1,234"]) assert.equal(parsePercentBp(v), null);
  });
});

describe("parseEnvName", () => {
  it("only variable names, never values", () => {
    assert.equal(parseEnvName("XPARK_API_KEY_DUS"), "XPARK_API_KEY_DUS");
    assert.equal(parseEnvName(""), null);
    assert.equal(parseEnvName("xpk_abc123"), undefined);
    assert.equal(parseEnvName("A B"), undefined);
  });
});

describe("parseChannelForm", () => {
  const base: Record<string, string> = { name: "Parkos", kind: "PORTAL", intake: "MANUAL", commission: "20", paidToPortal: "on", active: "on" };
  const parse = (o: Record<string, string> = {}) => parseChannelForm((n) => ({ ...base, ...o })[n] ?? "");
  it("valid channel", () => {
    const r = parse();
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.data.commissionBp, 2000);
      assert.equal(r.data.paidToPortal, true);
      assert.equal(r.data.sendServiceEmail, false);
      assert.equal(r.data.apiKeyEnv, null);
    }
  });
  it("rejects bad values", () => {
    assert.equal(parse({ name: "P" }).ok, false);
    assert.equal(parse({ kind: "HOLIDAY" }).ok, false);
    assert.equal(parse({ intake: "FAX" }).ok, false);
    assert.equal(parse({ commission: "120" }).ok, false);
    assert.equal(parse({ apiBaseUrl: "http://x-park.test" }).ok, false);
    assert.equal(parse({ apiKeyEnv: "xpk_secret" }).ok, false);
  });
  it("S3: X-Park only with its own server, key names only with a channel prefix", () => {
    const x = (o: Record<string, string>) => parse({ kind: "XPARK", intake: "API_PULL", ...o });
    assert.equal(x({ apiBaseUrl: "https://x-parkairport.de", apiKeyEnv: "XPARK_API_KEY_DUS" }).ok, true);
    assert.equal(x({ apiBaseUrl: "https://attacker.example" }).ok, false);
    assert.equal(parse({ apiBaseUrl: "https://api.parkos.example" }).ok, false); // no portal host released yet
    for (const name of ["AUTH_SECRET", "STRIPE_SECRET_KEY", "DATABASE_URL", "SMTP_PASSWORD", "XPARK_API_KEY", "CRON_SECRET"]) {
      assert.equal(parseEnvName(name), undefined, name);
    }
    assert.equal(parseEnvName("CHANNEL_API_KEY_PARKOS"), "CHANNEL_API_KEY_PARKOS");
  });
  it("isAllowedApiUrl: exact host, https, default port, no user info", () => {
    assert.equal(isAllowedApiUrl("https://x-parkairport.de", "XPARK"), true);
    assert.equal(isAllowedApiUrl("https://www.x-parkairport.de/", "XPARK"), true);
    for (const u of ["http://x-parkairport.de", "https://x-parkairport.de:8443", "https://u:p@x-parkairport.de",
      "https://x-parkairport.de.evil.example", "https://evil.example/x-parkairport.de", "nonsense"]) {
      assert.equal(isAllowedApiUrl(u, "XPARK"), false, u);
    }
    assert.equal(isAllowedApiUrl("https://x-parkairport.de", "PORTAL"), false);
    assert.equal(isAllowedApiUrl("https://x-parkairport.de", "OTHER"), false);
  });
});

describe("commissionFor", () => {
  it("gross × percent, rounded to the cent", () => {
    assert.equal(commissionFor(5000, 2000), 1000);
    assert.equal(commissionFor(4999, 1250), 625);
    assert.equal(commissionFor(6000, 0), 0);
  });
});

describe("applyChannel", () => {
  const form: Record<string, string> = {
    firstName: "Max", lastName: "TESTmann", email: "max@example.test", arrivalAt: "2026-12-10T10:00",
    departureAt: "2026-12-17T18:00", adults: "2", plate: "D AB 1234", externalRef: "PK-123",
    couponCode: "WINTER10", paymentMethod: "CASH", source: "PHONE", status: "unconfirmed",
  };
  const data = (o: Record<string, string> = {}) => {
    const r = parseBookingForm((n) => ({ ...form, ...o })[n] ?? "", { extraIds: [] });
    assert.ok(r.ok);
    return r.ok ? r.data : (null as never);
  };
  const parkos = { name: "Parkos", kind: "PORTAL", commissionBp: 2000, paidToPortal: true };

  it("keeps the portal price, computes commission, paid – Partner, confirmed, no coupon", () => {
    const r = applyChannel(data(), parkos, 5000);
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.data.manualPriceCents, 5000);
      assert.equal(r.data.commissionCents, 1000);
      assert.equal(r.data.source, "PARTNER_PORTAL");
      assert.equal(r.data.paymentMethod, "PARTNER");
      assert.equal(r.data.paid, true);
      assert.equal(r.data.status, "confirmed");
      assert.equal(r.data.couponCode, null);
    }
  });
  it("X-Park channel → source XPARK; a typed commission wins", () => {
    const r = applyChannel(data({ commission: "7,50" }), { ...parkos, kind: "XPARK", name: "X-Park" }, 6000);
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.data.source, "XPARK");
      assert.equal(r.data.commissionCents, 750);
    }
  });
  it("customer pays on site → not paid, our cash method kept, never PARTNER", () => {
    const r = applyChannel(data(), { ...parkos, paidToPortal: false }, 5000);
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.data.paid, false);
      assert.equal(r.data.paymentMethod, "CASH");
    }
    const p = applyChannel(data({ paymentMethod: "PARTNER" }), { ...parkos, paidToPortal: false }, 5000);
    assert.ok(p.ok && p.data.paymentMethod === null);
  });
  it("needs the portal booking number and the portal price", () => {
    assert.equal(applyChannel(data({ externalRef: "" }), parkos, 5000).ok, false);
    assert.equal(applyChannel(data(), parkos, null).ok, false);
    assert.equal(applyChannel(data(), parkos, 0).ok, false);
  });
});

describe("summarizeStatement / statementCsv", () => {
  const row = (code: string, day: number, price: number, commission: number | null, status = "confirmed") => ({
    code, externalRef: `P-${code}`, status, arrivalAt: new Date(Date.UTC(2026, 11, day, 9)), departureAt: new Date(Date.UTC(2026, 11, day + 3, 9)),
    customerName: "Max TESTmann", plate: "D AB 1", priceCents: price, commissionCents: commission,
  });
  it("totals without cancelled bookings, sorted by arrival", () => {
    const s = summarizeStatement([row("B", 5, 6000, 1200), row("A", 2, 5000, 1000), row("C", 7, 4000, 800, "cancelled"), row("D", 9, 3000, null)]);
    assert.deepEqual(s.rows.map((r) => r.code), ["A", "B", "C", "D"]);
    assert.equal(s.bookings, 3);
    assert.equal(s.cancelled, 1);
    assert.equal(s.grossCents, 14000);
    assert.equal(s.commissionCents, 2200);
    assert.equal(s.netCents, 11800);
  });
  it("CSV opens in German Excel and is formula-safe", () => {
    const s = summarizeStatement([{ ...row("A", 2, 5000, 1000), customerName: "=HYPERLINK()" }]);
    const csv = statementCsv("Parkos", "Dezember 2026", s);
    assert.ok(csv.startsWith("﻿"));
    assert.ok(csv.includes("\r\n"));
    assert.ok(csv.includes("50,00;10,00;40,00"));
    assert.ok(csv.includes(`"'=HYPERLINK()"`));
  });
});
