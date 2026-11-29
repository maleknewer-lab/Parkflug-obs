// Automatic Stripe refunds (customer cancellation on the manage page, staff cancellation in the admin).
// Each part goes back through the Stripe account that took the payment (Payment.paymentAccountId).
// Callers must first "claim" the cancellation atomically (status → cancelled) so a double click can
// never refund twice; the Stripe idempotency key is a second guard.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { cancelPaymentIntent, createRefund, StripeApiError } from "@/lib/stripe/client";
import { loadAccountById } from "./account";
import { planRefunds, refundAccepted } from "./refund-rules";

export type RefundResult = {
  refundedCents: number; // accepted by Stripe (succeeded or pending)
  failedCents: number; // must be refunded by hand (Stripe error, missing keys)
  restCents: number; // no online payment left to refund it from
};

export async function refundOnline(bookingId: string, wantedCents: number, userId: string | null): Promise<RefundResult> {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    select: { code: true, payments: true },
  });
  if (!booking || wantedCents <= 0) return { refundedCents: 0, failedCents: 0, restCents: Math.max(0, wantedCents) };

  const { parts, restCents } = planRefunds(booking.payments, wantedCents);
  const out: RefundResult = { refundedCents: 0, failedCents: 0, restCents };

  const log = (action: string, paymentId: string, changes: Record<string, { from: unknown; to: unknown }>) =>
    db.activityLog.create({
      data: {
        userId,
        bookingId,
        entity: "Payment",
        entityId: paymentId,
        action,
        changes: changes as unknown as Prisma.InputJsonObject,
      },
    });

  for (const part of parts) {
    const payment = booking.payments.find((p) => p.id === part.paymentId)!;
    const account = payment.paymentAccountId ? await loadAccountById(payment.paymentAccountId) : null;
    try {
      if (!account?.keys) throw new Error("payment account keys missing");
      const refund = await createRefund(account.keys.secretKey, {
        paymentIntentId: payment.stripePaymentIntentId!,
        amountCents: part.amountCents,
        bookingCode: booking.code,
        // Same payment + same already-refunded amount → same key → Stripe returns the same refund
        idempotencyKey: `refund-${payment.id}-${payment.refundedCents}-${part.amountCents}`,
      });
      if (!refundAccepted(refund.status)) throw new Error(`refund status ${refund.status}`);
      const refundedTotal = payment.refundedCents + part.amountCents;
      await db.payment.update({
        where: { id: payment.id },
        data: {
          refundedCents: refundedTotal,
          ...(refundedTotal >= payment.amountCents ? { status: "REFUNDED" as const } : {}),
        },
      });
      await log("refund", payment.id, {
        refundCents: { from: null, to: part.amountCents },
        stripeRefund: { from: null, to: refund.id },
        stripeStatus: { from: null, to: refund.status },
      });
      out.refundedCents += part.amountCents;
    } catch (e) {
      console.error("[refund] failed:", e instanceof StripeApiError ? `${e.status} ${e.code} ${e.message}` : e);
      await log("refund_failed", payment.id, {
        refundCents: { from: null, to: part.amountCents },
        error: { from: null, to: e instanceof StripeApiError ? e.code ?? `http_${e.status}` : "error" },
      });
      out.failedCents += part.amountCents;
    }
  }
  return out;
}

/**
 * A cancelled booking must not be re-confirmed by a payment that arrives later: cancel its open
 * (PENDING) payment intents. Best effort — if Stripe says the intent already succeeded, the webhook
 * handles it as before and staff see it in the history.
 */
export async function releasePendingPayments(bookingId: string): Promise<void> {
  const pending = await db.payment.findMany({
    where: { bookingId, method: "ONLINE", status: "PENDING", stripePaymentIntentId: { not: null } },
  });
  for (const p of pending) {
    const account = p.paymentAccountId ? await loadAccountById(p.paymentAccountId) : null;
    if (!account?.keys) continue;
    try {
      await cancelPaymentIntent(account.keys.secretKey, p.stripePaymentIntentId!);
      await db.payment.updateMany({ where: { id: p.id, status: "PENDING" }, data: { status: "FAILED" } });
    } catch (e) {
      console.error("[refund] could not cancel pending intent:", e instanceof StripeApiError ? `${e.status} ${e.code}` : e);
    }
  }
}
