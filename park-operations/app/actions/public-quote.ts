"use server";

// Live price for the public booking form (no personal data). Called while the visitor changes dates,
// persons, extras or the coupon. Everything is decided on the server with the same code as the final
// booking: the browser only displays what comes back. Price checks that carry a
// coupon code are rate-limited per client, so coupon codes cannot be probed by a script.

import { isAlmostFull } from "@/lib/booking/availability";
import { loadPublicBrand, quoteForBrand, type PublicBrand } from "@/lib/booking/public-quote";
import { lotDayCounts } from "@/lib/booking/server";
import { berlinLocalToDate } from "@/lib/pricing";
import { hitClient } from "@/lib/security/rate-limit";

type Common = {
  /** total per bookable rate for these dates (rate cards) */
  rateTotals: Record<string, number>;
  /** rates whose lot is almost full on a stay day ("Fast ausgebucht" on the card) */
  almostFull: string[];
  /** the coupon code was refused: the price is shown without it and this says why */
  couponError: string | null;
};

export type PublicQuoteView =
  | (Common & {
      ok: true;
      rateName: string;
      days: number;
      persons: number;
      lines: { kind: string; label: string; quantity: number; totalCents: number }[];
      discountCents: number;
      totalCents: number;
      /** the coupon code is valid and part of this price */
      couponApplied: boolean;
    })
  | (Common & { ok: false; error: string });

const TRIP_FIELDS = ["rateId", "arrivalAt", "departureAt", "adults", "kids", "seatBaby", "seatKind", "seatBoost", "oversize", "couponCode"];
const EMPTY: Common = { rateTotals: {}, almostFull: [], couponError: null };

export async function quotePublicAction(input: { slug: string; fields: Record<string, string> }): Promise<PublicQuoteView> {
  try {
    const brand = await loadPublicBrand(String(input?.slug ?? "").slice(0, 60));
    if (!brand) return { ok: false, error: "Diese Buchungsseite ist nicht verfügbar", ...EMPTY };

    const allowed = new Set([...TRIP_FIELDS, ...brand.extras.map((e) => `extra_${e.id}`)]);
    const raw = input.fields ?? {};
    const get = (name: string) => (allowed.has(name) ? String(raw[name] ?? "").slice(0, 60) : "");
    const code = get("couponCode").trim();
    if (code && !(await hitClient("coupon"))) {
      return { ok: false, error: "Zu viele Gutschein-Prüfungen. Bitte versuchen Sie es in einigen Minuten erneut.", ...EMPTY };
    }
    const now = new Date();

    // Price of EVERY bookable rate for these dates (shown on the rate cards)
    const totalsFor = async (g: (n: string) => string) => {
      const totals: Record<string, number> = {};
      await Promise.all(
        brand.rates.map(async (r) => {
          const q = await quoteForBrand(brand, (n) => (n === "rateId" ? r.id : g(n)), now);
          if (q.state === "ok") totals[r.id] = q.result.totalCents;
        }),
      );
      return totals;
    };

    let g = get;
    let main = await quoteForBrand(brand, g, now);
    let couponError: string | null = null;
    if (code && main.state === "error") {
      // Was it the coupon? Then show the price without it and say why the code was refused.
      const noCoupon = (n: string) => (n === "couponCode" ? "" : get(n));
      const plain = await quoteForBrand(brand, noCoupon, now);
      if (plain.state === "ok") {
        couponError = main.error;
        main = plain;
        g = noCoupon;
      }
    }
    const [rateTotals, almostFull] = await Promise.all([totalsFor(g), almostFullRates(brand, get)]);
    const common = { rateTotals, almostFull, couponError };

    if (main.state !== "ok") {
      return { ok: false, error: main.state === "error" ? main.error : "Bitte Reisedaten angeben", ...common };
    }
    return {
      ok: true,
      rateName: main.rateName,
      days: main.result.days,
      persons: main.result.persons,
      lines: main.result.lines.map((l) => ({ kind: l.kind, label: l.label, quantity: l.quantity, totalCents: l.totalCents })),
      discountCents: main.result.discountCents,
      totalCents: main.result.totalCents,
      couponApplied: Boolean(code) && couponError === null && main.couponId !== null,
      ...common,
    };
  } catch (e) {
    console.error("[public-quote-action] failed:", e);
    const detail = process.env.PUBLIC_DEBUG === "1" && e instanceof Error ? ` [${e.name}: ${e.message.slice(0, 300)}]` : "";
    return { ok: false, error: `Der Preis konnte gerade nicht berechnet werden.${detail}`, ...EMPTY };
  }
}

/** Rate ids whose lot is almost full on a stay day (one query per lot, not per rate). */
async function almostFullRates(brand: PublicBrand, get: (n: string) => string): Promise<string[]> {
  const arrival = berlinLocalToDate(get("arrivalAt"));
  const departure = berlinLocalToDate(get("departureAt"));
  if (!arrival || !departure || departure < arrival) return [];
  const lots = [...new Set(brand.rates.map((r) => r.locationId))];
  const full = new Set<string>();
  await Promise.all(
    lots.map(async (id) => {
      const { capacity, counts } = await lotDayCounts(id, arrival, departure);
      if (isAlmostFull(counts, capacity)) full.add(id);
    }),
  );
  return brand.rates.filter((r) => full.has(r.locationId)).map((r) => r.id);
}
