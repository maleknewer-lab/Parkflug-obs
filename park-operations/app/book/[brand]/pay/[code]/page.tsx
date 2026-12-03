import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { formatDateTime, formatMoney } from "@/lib/i18n";
import { notFound, redirect } from "next/navigation";
import { isValidBookingCode, normalizeBookingCode } from "@/lib/booking/code";
import { db } from "@/lib/db";
import { loadAccountById } from "@/lib/payments/account";
import { retrievePaymentIntent } from "@/lib/stripe/client";
import { hitClient } from "@/lib/security/rate-limit";
import { LegalFooter } from "@/app/book/_components/legal-footer";
import { PaymentForm } from "./payment-form";

// Online payment for a booking that waits for it. Reached with the booking code (rate-limited per client). The page only shows the amount and the Stripe form — no personal data.

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("pay"))("metaTitle") };
}
export const dynamic = "force-dynamic";

export default async function PayPage({ params }: { params: Promise<{ brand: string; code: string }> }) {
  const { brand: slug, code: rawCode } = await params;
  const code = normalizeBookingCode(rawCode);
  if (!isValidBookingCode(code)) notFound();
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);

  if (!(await hitClient("codePage"))) {
    return (
      <main className="pub-wrap">
        <div className="pub-error" role="alert">⚠ {t("common.tooMany")}</div>
      </main>
    );
  }

  const booking = await db.booking.findFirst({
    where: { code, brand: { slug } },
    select: {
      code: true,
      status: true,
      paymentMethod: true,
      priceCents: true,
      arrivalAt: true,
      departureAt: true,
      brand: { select: { name: true, impressumUrl: true, privacyUrl: true, termsUrl: true, company: { select: { smallBusiness: true } } } },
      payments: { where: { method: "ONLINE" }, orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  if (!booking) notFound();
  if (booking.paymentMethod !== "ONLINE" || booking.status === "confirmed") redirect(`/book/${slug}/booked/${code}`);

  const problem = (message: string) => (
    <main className="pub-wrap">
      <div className="pub-error" role="alert">⚠ {message}</div>
      <a className="pub-btn" href={`/book/${slug}`}>{t("pay.newBooking")}</a>
      <LegalFooter brand={booking.brand} />
    </main>
  );

  if (booking.status === "cancelled") {
    return problem(t("pay.expiredCancelled"));
  }

  const payment = booking.payments[0];
  const account = payment?.paymentAccountId ? await loadAccountById(payment.paymentAccountId) : null;
  if (!payment?.stripePaymentIntentId || !account?.keys) {
    return problem(t("pay.unavailable"));
  }

  let intent;
  try {
    intent = await retrievePaymentIntent(account.keys.secretKey, payment.stripePaymentIntentId);
  } catch {
    return problem(t("pay.loadFailed"));
  }
  // Paid already (the webhook may still be on its way): the confirmation page waits for it
  if (intent.status === "succeeded" || intent.status === "processing") redirect(`/book/${slug}/booked/${code}`);
  if (intent.status === "canceled" || !intent.client_secret) {
    return problem(t("pay.expired"));
  }

  return (
    <main className="pub-wrap">
      <section className="pub-card">
        <h2>{t("pay.title", { code: booking.code })}</h2>
        <div className="pub-sum">
          <span>{t("stay.arrival", { at: formatDateTime(booking.arrivalAt, locale) })}</span>
          <span>{t("stay.departure", { at: formatDateTime(booking.departureAt, locale) })}</span>
          <span>{t(booking.brand.company?.smallBusiness ? "stay.total" : "stay.totalVat", { price: formatMoney(booking.priceCents, locale) })}</span>
        </div>
        <p className="pub-muted" style={{ margin: 0 }}>
          {t("pay.info")}
        </p>
      </section>
      <PaymentForm
        publishableKey={account.keys.publishableKey}
        clientSecret={intent.client_secret}
        brandSlug={slug}
        code={booking.code}
        amountLabel={formatMoney(booking.priceCents, locale)}
      />
      <LegalFooter brand={booking.brand} />
    </main>
  );
}
