"use server";

// Customer cancellation from the public manage page (/book/<slug>/manage/<code>). The visitor is
// untrusted: the booking code alone opens the page, so cancelling additionally needs the e-mail address
// of the booking, and both the client and the code are rate-limited. Free cancellations of online
// payments are refunded automatically through the payment's own Stripe account.

import type { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { isValidBookingCode, normalizeBookingCode } from "@/lib/booking/code";
import { CUSTOMER_CANCEL_TEXT, customerCancelDecision, sameEmail } from "@/lib/booking/customer-cancel";
import { db } from "@/lib/db";
import { syncBookingInvoice } from "@/lib/invoices/server";
import { sendCancellationEmail } from "@/lib/notifications/server";
import { refundOnline } from "@/lib/payments/refund";
import { totalRefundable } from "@/lib/payments/refund-rules";
import { hit, hitClient, TOO_MANY } from "@/lib/security/rate-limit";

export type ManageState = { error?: string; email?: string; tries?: number };

async function cancelInner(fd: FormData): Promise<ManageState> {
  const text = (n: string) => String(fd.get(n) ?? "").trim().slice(0, 200);
  const slug = text("brandSlug").slice(0, 60);
  const code = normalizeBookingCode(text("code"));
  if (!isValidBookingCode(code)) return { error: "Ungültiger Buchungscode." };

  if (!(await hitClient("cancelClient")) || !(await hit("cancelCode", code))) return { error: TOO_MANY };

  if (fd.get("confirm") !== "on") return { error: "Bitte bestätigen Sie, dass Sie die Buchung stornieren möchten." };

  const booking = await db.booking.findFirst({
    where: { code, brand: { slug } },
    include: { brand: { select: { freeCancelHours: true } }, customer: { select: { email: true } }, payments: true },
  });
  // Same answer for "no such booking" and "wrong e-mail": nothing to learn by guessing
  if (!booking || !sameEmail(text("email"), booking.customer.email)) {
    return { error: "Die E-Mail-Adresse passt nicht zu dieser Buchung." };
  }

  const now = new Date();
  const decision = customerCancelDecision({
    status: booking.status,
    transferStatus: booking.transferStatus,
    source: booking.source,
    paymentMethod: booking.paymentMethod,
    paid: booking.paid,
    arrivalAt: booking.arrivalAt,
    now,
    freeCancelHours: booking.brand.freeCancelHours,
    refundableOnlineCents: totalRefundable(booking.payments),
  });
  if (!decision.ok) return { error: CUSTOMER_CANCEL_TEXT[decision.reason] };

  // Claim atomically: a double click cannot cancel (and refund) twice
  const claimed = await db.booking.updateMany({
    where: { id: booking.id, status: booking.status },
    data: { status: "cancelled", cancelledAt: now, cancelFree: true },
  });
  if (claimed.count === 0) return { error: CUSTOMER_CANCEL_TEXT.already_cancelled };

  const refund = await refundOnline(booking.id, decision.refundCents, null);
  const manualCents = refund.failedCents + refund.restCents;
  const paid = booking.paid && decision.refundCents > 0 && manualCents === 0 ? false : booking.paid;
  if (paid !== booking.paid) await db.booking.update({ where: { id: booking.id }, data: { paid } });

  await db.activityLog.create({
    data: {
      userId: null, // the customer
      bookingId: booking.id,
      entity: "Booking",
      entityId: booking.id,
      action: "customer_cancel",
      changes: {
        status: { from: booking.status, to: "cancelled" },
        cancelFree: { from: null, to: true },
        ...(paid !== booking.paid ? { paid: { from: booking.paid, to: paid } } : {}),
        refundCents: { from: null, to: refund.refundedCents },
        ...(manualCents > 0 ? { refundOpenCents: { from: null, to: manualCents } } : {}),
      } as unknown as Prisma.InputJsonObject,
    },
  });
  // Free cancellation: an existing invoice gets its Stornorechnung
  const inv = await syncBookingInvoice(booking.id, null, { onlyStorno: true });
  await sendCancellationEmail(booking.id, {
    refundedCents: refund.refundedCents,
    refundPending: manualCents > 0,
    stornoNumbers: inv.numbers,
  });

  redirect(`/book/${slug}/manage/${code}?cancelled=${manualCents > 0 ? "manual" : "1"}`);
}

export async function cancelByCustomerAction(prev: ManageState, fd: FormData): Promise<ManageState> {
  // The typed e-mail is given back so the form keeps it after an error (React resets the form)
  const keep = { email: String(fd.get("email") ?? "").slice(0, 200), tries: (prev.tries ?? 0) + 1 };
  try {
    return { ...(await cancelInner(fd)), ...keep };
  } catch (e) {
    const digest = typeof e === "object" && e !== null && "digest" in e ? String((e as { digest: unknown }).digest) : "";
    if (digest.startsWith("NEXT_REDIRECT")) throw e;
    console.error("[manage-cancel] failed:", e);
    return { ...keep, error: "Die Stornierung konnte gerade nicht gespeichert werden. Bitte versuchen Sie es in einem Moment erneut." };
  }
}
