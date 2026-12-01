import { describe, expect, it } from "vitest";
import { cleanCouponCode, couponCode, eligible, fillOffer, periodText } from "../lib/marketing";
import { calculatePrice, PricingError } from "../lib/pricing";

const now = new Date("2026-12-01T10:00:00Z");
const base = { emailOptOutAt: null, websiteConsent: true, bookings: 1, lastBookingAt: new Date("2026-10-01T10:00:00Z") };

describe("who may get an offer", () => {
  it("never after an objection or without the notice at a website booking", () => {
    expect(eligible({ ...base, emailOptOutAt: now }, "all", 6, now)).toEqual({ ok: false, reason: "opt_out" });
    expect(eligible({ ...base, websiteConsent: false }, "all", 6, now)).toEqual({ ok: false, reason: "no_notice" });
    expect(eligible(base, "all", 6, now).ok).toBe(true);
  });
  it("returning and inactive audiences", () => {
    expect(eligible(base, "returning", 6, now).ok).toBe(false);
    expect(eligible({ ...base, bookings: 2 }, "returning", 6, now).ok).toBe(true);
    expect(eligible(base, "inactive", 6, now).ok).toBe(false);
    expect(eligible({ ...base, lastBookingAt: new Date("2026-03-01T10:00:00Z") }, "inactive", 6, now).ok).toBe(true);
  });
});

describe("texts and codes", () => {
  it("fills placeholders", () => {
    const t = fillOffer("Hallo {vorname}, {rabatt} % mit {code} {zeitraum} bei {marke}, bis {gueltig}", { vorname: "Lea", rabatt: 10, code: "X", zeitraum: "vom 01.06.2027 bis 31.08.2027", marke: "ParkFlug", gueltig: "31.05.2027" });
    expect(t).toBe("Hallo Lea, 10 % mit X vom 01.06.2027 bis 31.08.2027 bei ParkFlug, bis 31.05.2027");
    expect(periodText("2027-06-01", null)).toBe("ab 01.06.2027");
  });
  it("codes", () => {
    expect(couponCode("Sommer 2027!", 10, () => 0)).toBe("SOMMER202710-AAAA");
    expect(couponCode("Ärger", 5, () => 0.99)).toMatch(/^ARGER5-[A-Z2-9]{4}$/);
    expect(cleanCouponCode(" winter15 ")).toBe("WINTER15");
    expect(cleanCouponCode("a b")).toBeNull();
  });
});

describe("coupon travel period (pricing)", () => {
  const input = {
    arrival: new Date("2027-07-10T08:00:00+02:00"),
    departure: new Date("2027-07-12T08:00:00+02:00"),
    adults: 1, kids: 0, seatBaby: 0, seatKind: 0, seatBoost: 0, oversize: false,
    table: { dayPriceCents: Array(30).fill(1000), extraDayCents: 100 },
    settings: { personsIncluded: 3, extraPersonPriceCents: 1000, kidsCountAsPerson: true, seatsEnabled: true, seatPriceCents: 0, oversizeSurchargePct: 25 },
    now,
  };
  it("applies inside, refuses outside the travel period", () => {
    const c = { kind: "PERCENT" as const, value: 10, active: true, arrivalFrom: "2027-06-01", arrivalTo: "2027-08-31" };
    expect(calculatePrice({ ...input, coupon: c }).discountCents).toBe(100);
    expect(() => calculatePrice({ ...input, coupon: { ...c, arrivalTo: "2027-07-09" } })).toThrow(PricingError);
  });
});
