import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  anyMethod,
  checkBrandSwitches,
  defaultChoice,
  methodsFor,
  parsePaymentChoice,
  stripeTypesFor,
} from "../lib/payments/methods";

const brand = (cash: boolean, ec: boolean, online: boolean) => ({
  payCashEnabled: cash,
  payCardOnSiteEnabled: ec,
  payOnlineEnabled: online,
});

describe("methodsFor", () => {
  it("nothing online without a working account", () => {
    assert.deepEqual(methodsFor("no_account", null), { card: false, paypal: false, cash: true, ec: false });
    assert.deepEqual(methodsFor("missing_keys", { paypalEnabled: true }).card, false);
    assert.deepEqual(methodsFor("inactive", { paypalEnabled: true }).paypal, false);
  });
  it("card with a working account, PayPal only when switched on", () => {
    assert.deepEqual(methodsFor("ok", { paypalEnabled: false }), { card: true, paypal: false, cash: true, ec: false });
    assert.deepEqual(methodsFor("ok", { paypalEnabled: true }), { card: true, paypal: true, cash: true, ec: false });
  });
  it("follows the brand's switches (DUS Valet = cash only, ParkFlug = online + cash)", () => {
    assert.deepEqual(methodsFor("ok", { paypalEnabled: true }, brand(true, false, false)), { card: false, paypal: false, cash: true, ec: false });
    assert.deepEqual(methodsFor("ok", { paypalEnabled: false }, brand(true, false, true)), { card: true, paypal: false, cash: true, ec: false });
    assert.deepEqual(methodsFor("ok", null, brand(false, true, false)), { card: false, paypal: false, cash: false, ec: true });
  });
  it("online switched on but no keys → nothing to book with when it is the only method", () => {
    const a = methodsFor("missing_keys", null, brand(false, false, true));
    assert.equal(anyMethod(a), false);
    assert.equal(defaultChoice(a), null);
  });
});

describe("defaultChoice", () => {
  it("prefers card, then cash, then card on site", () => {
    assert.equal(defaultChoice({ card: true, paypal: true, cash: true, ec: true }), "CARD");
    assert.equal(defaultChoice({ card: false, paypal: false, cash: true, ec: true }), "CASH");
    assert.equal(defaultChoice({ card: false, paypal: false, cash: false, ec: true }), "EC");
  });
});

describe("parsePaymentChoice", () => {
  const all = { card: true, paypal: true, cash: true, ec: true };
  const none = { card: false, paypal: false, cash: false, ec: false };
  it("every method when available", () => {
    for (const v of ["CARD", "PAYPAL", "CASH", "EC"]) assert.equal(parsePaymentChoice(v, all), v);
  });
  it("a switched-off method is rejected on the server", () => {
    for (const v of ["CARD", "PAYPAL", "CASH", "EC"]) assert.equal(parsePaymentChoice(v, none), null);
    assert.equal(parsePaymentChoice("PAYPAL", { ...none, card: true }), null);
    assert.equal(parsePaymentChoice("CASH", { ...all, cash: false }), null);
  });
  it("rejects missing and unknown values (also the old ONLINE value)", () => {
    for (const v of ["", "ONLINE", "cash", "BITCOIN", "PARTNER"]) assert.equal(parsePaymentChoice(v, all), null);
  });
});

describe("checkBrandSwitches", () => {
  it("at least one method must stay on", () => {
    assert.ok(checkBrandSwitches(brand(false, false, false)));
    assert.equal(checkBrandSwitches(brand(true, false, false)), null);
    assert.equal(checkBrandSwitches(brand(false, true, false)), null);
    assert.equal(checkBrandSwitches(brand(false, false, true)), null);
  });
});

describe("stripeTypesFor", () => {
  it("maps the choice to Stripe payment method types", () => {
    assert.deepEqual(stripeTypesFor("CARD"), ["card"]);
    assert.deepEqual(stripeTypesFor("PAYPAL"), ["paypal"]);
  });
});
