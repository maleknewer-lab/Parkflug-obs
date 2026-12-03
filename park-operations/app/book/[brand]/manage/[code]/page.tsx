import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { formatDateTime, formatMoney } from "@/lib/i18n";
import { notFound } from "next/navigation";
import { isValidBookingCode, normalizeBookingCode } from "@/lib/booking/code";
import { customerCancelDecision } from "@/lib/booking/customer-cancel";
import { db } from "@/lib/db";
import { totalRefundable } from "@/lib/payments/refund-rules";
import { hitClient } from "@/lib/security/rate-limit";
import { LegalFooter } from "@/app/book/_components/legal-footer";
import { CancelForm } from "./cancel-form";

// Customer manage page: view a booking and cancel it free of charge inside the brand's free window.
// Reached with the booking code alone, so it shows NO personal data (like the confirmation page) and is
// rate-limited. Cancelling additionally asks for the booking's e-mail address (see manage-booking.ts).

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("manage"))("metaTitle") };
}
export const dynamic = "force-dynamic";

export default async function ManageBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ brand: string; code: string }>;
  searchParams: Promise<{ cancelled?: string }>;
}) {
  const { brand: slug, code: rawCode } = await params;
  const { cancelled } = await searchParams;
  const code = normalizeBookingCode(rawCode);
  if (!isValidBookingCode(code)) notFound();
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const money = (c: number) => formatMoney(c, locale);

  if (!(await hitClient("manageView"))) {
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
      transferStatus: true,
      source: true,
      arrivalAt: true,
      departureAt: true,
      adults: true,
      kids: true,
      priceCents: true,
      paymentMethod: true,
      paid: true,
      rate: { select: { name: true } },
      payments: true,
      brand: { select: { freeCancelHours: true, impressumUrl: true, privacyUrl: true, termsUrl: true, company: { select: { smallBusiness: true } } } },
    },
  });
  if (!booking) notFound();

  const decision = customerCancelDecision({
    status: booking.status,
    transferStatus: booking.transferStatus,
    source: booking.source,
    paymentMethod: booking.paymentMethod,
    paid: booking.paid,
    arrivalAt: booking.arrivalAt,
    now: new Date(),
    freeCancelHours: booking.brand.freeCancelHours,
    refundableOnlineCents: totalRefundable(booking.payments),
  });
  const refunded = booking.payments.reduce((s, p) => s + p.refundedCents, 0);
  const persons = booking.adults + booking.kids;

  return (
    <main className="pub-wrap">
      {cancelled === "1" && (
        <div className="pub-banner" role="status">
          {t("manage.cancelledBanner")}{refunded > 0 ? ` ${t("manage.refundBanner", { price: money(refunded) })}` : ""}
        </div>
      )}
      {cancelled === "manual" && (
        <div className="pub-banner warn" role="status">
          {t("manage.manualRefund")}
        </div>
      )}

      <section className="pub-card">
        <h2>{t("manage.yourBooking")}</h2>
        <div>
          <span className="pub-muted">{t("manage.code")}</span>
          <div className="pub-code">{booking.code}</div>
        </div>
        <div className="pub-sum">
          <span>{t("stay.status", { status: t(`stay.status_${booking.status}`) })}</span>
          <span>{t("stay.rate", { name: booking.rate.name })}</span>
          <span>{t("stay.arrival", { at: formatDateTime(booking.arrivalAt, locale) })}</span>
          <span>{t("stay.departure", { at: formatDateTime(booking.departureAt, locale) })}</span>
          <span>{t("stay.persons", { n: persons })}</span>
          <span>{t(booking.brand.company?.smallBusiness ? "stay.total" : "stay.totalVat", { price: money(booking.priceCents) })}</span>
          {booking.paymentMethod === "CASH" && <span>{t("stay.payCash")}</span>}
          {booking.paymentMethod === "EC" && <span>{t("stay.payEc")}</span>}
          {booking.paymentMethod === "ONLINE" && booking.paid && <span>{t("stay.payOnline")}</span>}
          {refunded > 0 && <span>{t("stay.refunded", { price: money(refunded) })}</span>}
        </div>
        {booking.status !== "cancelled" && (
          <p className="pub-note">
            {t("manage.freeUntil", { at: formatDateTime(decision.deadline, locale) })}
          </p>
        )}
      </section>

      {decision.ok ? (
        <CancelForm
          slug={slug}
          code={booking.code}
          refundText={
            decision.refundCents > 0
              ? t("manage.refundText", { price: money(decision.refundCents) })
              : t("manage.freeText")
          }
        />
      ) : (
        booking.status !== "cancelled" && (
          <section className="pub-card">
            <h2>{t("manage.cancellation")}</h2>
            <p className="pub-note">{t(`manage.reason_${decision.reason}`)}</p>
          </section>
        )
      )}

      <LegalFooter brand={booking.brand} />
    </main>
  );
}
