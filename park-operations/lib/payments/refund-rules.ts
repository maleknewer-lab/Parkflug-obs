// Which online payments a refund is taken from (pure, unit-tested). Refunds always go back to the
// payment's own Stripe account; newest payment first; never more than what is left on a payment.

export type RefundablePayment = {
  id: string;
  method: "CASH" | "EC" | "ONLINE" | "PARTNER";
  status: "PENDING" | "PAID" | "REFUNDED" | "FAILED";
  amountCents: number;
  refundedCents: number;
  stripePaymentIntentId: string | null;
  paymentAccountId: string | null;
  createdAt: Date;
};

export const refundableCents = (p: RefundablePayment) =>
  p.method === "ONLINE" && p.status === "PAID" && p.stripePaymentIntentId && p.paymentAccountId
    ? Math.max(0, p.amountCents - p.refundedCents)
    : 0;

export const totalRefundable = (payments: RefundablePayment[]) =>
  payments.reduce((s, p) => s + refundableCents(p), 0);

export type RefundPart = { paymentId: string; amountCents: number };

/** Splits `wantedCents` over the refundable online payments. `restCents` cannot be refunded online. */
export function planRefunds(payments: RefundablePayment[], wantedCents: number): { parts: RefundPart[]; restCents: number } {
  let left = Math.max(0, Math.round(wantedCents));
  const parts: RefundPart[] = [];
  const order = [...payments].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  for (const p of order) {
    if (left === 0) break;
    const take = Math.min(left, refundableCents(p));
    if (take > 0) {
      parts.push({ paymentId: p.id, amountCents: take });
      left -= take;
    }
  }
  return { parts, restCents: left };
}

/** Stripe refund states that mean "the money is on its way back". */
export const refundAccepted = (stripeStatus: string) =>
  stripeStatus === "succeeded" || stripeStatus === "pending" || stripeStatus === "requires_action";
