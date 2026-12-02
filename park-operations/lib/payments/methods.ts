// Payment methods the customer can pick on the booking form. The customer chooses the method FIRST;
// for an online method the Stripe payment is then created for exactly that method.
// Each brand switches its methods on/off in the admin (Phase 8.1): Bar vor Ort, Karte vor Ort, Online.
// The page shows only what is on AND usable; the server rejects anything else (not just hidden).
// Pure: no database, no Stripe calls.
import type { OnlineStatus } from "./status";

/** CARD / PAYPAL = online through Stripe · CASH = Bar vor Ort · EC = Karte vor Ort (office terminal). */
export type PaymentChoice = "CARD" | "PAYPAL" | "CASH" | "EC";
export type MethodAvailability = { card: boolean; paypal: boolean; cash: boolean; ec: boolean };
export type BrandMethodSwitches = { payCashEnabled: boolean; payCardOnSiteEnabled: boolean; payOnlineEnabled: boolean };

const ALL_ON: BrandMethodSwitches = { payCashEnabled: true, payCardOnSiteEnabled: false, payOnlineEnabled: true };

/**
 * Card (Visa, Mastercard, Amex, Apple Pay, Google Pay) needs the brand's online switch and a working payment
 * account; PayPal also the account's own switch. Cash and card on site follow the brand's switches.
 */
export function methodsFor(
  status: OnlineStatus,
  account: { paypalEnabled: boolean } | null,
  brand: BrandMethodSwitches = ALL_ON,
): MethodAvailability {
  const online = brand.payOnlineEnabled && status === "ok";
  return {
    card: online,
    paypal: online && !!account?.paypalEnabled,
    cash: brand.payCashEnabled,
    ec: brand.payCardOnSiteEnabled,
  };
}

/** Can a visitor book at all right now? (false = every enabled method is unusable, e.g. online only without keys) */
export function anyMethod(avail: MethodAvailability): boolean {
  return avail.card || avail.paypal || avail.cash || avail.ec;
}

/** First method to preselect on the form: online card, else cash, else card on site, else PayPal. */
export function defaultChoice(avail: MethodAvailability): PaymentChoice | null {
  return avail.card ? "CARD" : avail.cash ? "CASH" : avail.ec ? "EC" : avail.paypal ? "PAYPAL" : null;
}

/** Only an available method is accepted; anything else (switched off, unknown, missing) is rejected (null). */
export function parsePaymentChoice(value: string, avail: MethodAvailability): PaymentChoice | null {
  if (value === "CASH") return avail.cash ? "CASH" : null;
  if (value === "EC") return avail.ec ? "EC" : null;
  if (value === "CARD") return avail.card ? "CARD" : null;
  if (value === "PAYPAL") return avail.paypal ? "PAYPAL" : null;
  return null;
}

export function isOnlineChoice(choice: PaymentChoice): choice is "CARD" | "PAYPAL" {
  return choice === "CARD" || choice === "PAYPAL";
}

/** Admin switches: at least one method must stay on. Returns an error text or null. */
export function checkBrandSwitches(s: BrandMethodSwitches): string | null {
  return s.payCashEnabled || s.payCardOnSiteEnabled || s.payOnlineEnabled
    ? null
    : "Mindestens eine Zahlungsart muss eingeschaltet bleiben.";
}

/** Stripe `payment_method_types` for an online choice. */
export function stripeTypesFor(choice: "CARD" | "PAYPAL"): string[] {
  return choice === "PAYPAL" ? ["paypal"] : ["card"];
}
