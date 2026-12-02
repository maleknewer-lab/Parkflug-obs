import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isValidBookingCode, normalizeBookingCode } from "@/lib/booking/code";
import { CUSTOMER_CANCEL_TEXT, customerCancelDecision } from "@/lib/booking/customer-cancel";
import { db } from "@/lib/db";
import { totalRefundable } from "@/lib/payments/refund-rules";
import { formatBerlin } from "@/lib/pricing";
import { formatEuro } from "@/lib/rates/form";
import { totalLabel } from "@/lib/invoices/rules";
import { hitClient, TOO_MANY } from "@/lib/security/rate-limit";
import { LegalFooter } from "@/app/book/_components/legal-footer";
import { CancelForm } from "./cancel-form";

// Customer manage page: view a booking and cancel it free of charge inside the brand's free window.
// Reached with the booking code alone, so it shows NO personal data (like the confirmation page) and is
// rate-limited. Cancelling additionally asks for the booking's e-mail address (see manage-booking.ts).

export const metadata: Metadata = { title: "Buchung verwalten" };
export const dynamic = "force-dynamic";

const STATUS = { unconfirmed: "Zahlung offen", confirmed: "Bestätigt", cancelled: "Storniert" } as const;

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

  if (!(await hitClient("manageView"))) {
    return (
      <main className="pub-wrap">
        <div className="pub-error" role="alert">⚠ {TOO_MANY}</div>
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
          Ihre Buchung wurde storniert.{refunded > 0 ? ` ${formatEuro(refunded)} € werden auf Ihr ursprüngliches Zahlungsmittel zurückerstattet (das kann einige Tage dauern).` : ""}
        </div>
      )}
      {cancelled === "manual" && (
        <div className="pub-banner warn" role="status">
          Ihre Buchung wurde storniert. Die Rückzahlung konnte nicht automatisch gestartet werden – wir erstatten den Betrag manuell.
        </div>
      )}

      <section className="pub-card">
        <h2>Ihre Buchung</h2>
        <div>
          <span className="pub-muted">Buchungscode</span>
          <div className="pub-code">{booking.code}</div>
        </div>
        <div className="pub-sum">
          <span>Status: {STATUS[booking.status]}</span>
          <span>Tarif: {booking.rate.name}</span>
          <span>Anreise: {formatBerlin(booking.arrivalAt)} Uhr</span>
          <span>Abreise: {formatBerlin(booking.departureAt)} Uhr</span>
          <span>{persons} {persons === 1 ? "Person" : "Personen"}</span>
          <span>{totalLabel("Gesamtpreis", booking.brand.company?.smallBusiness)}: {formatEuro(booking.priceCents)} €</span>
          {booking.paymentMethod === "CASH" && <span>Zahlung: Barzahlung bei Ankunft</span>}
          {booking.paymentMethod === "EC" && <span>Zahlung: mit Karte vor Ort (Büro am Parkplatz)</span>}
          {booking.paymentMethod === "ONLINE" && booking.paid && <span>Zahlung: online bezahlt</span>}
          {refunded > 0 && <span>Erstattet: {formatEuro(refunded)} €</span>}
        </div>
        {booking.status !== "cancelled" && (
          <p className="pub-note">
            Kostenlose Stornierung bis {formatBerlin(decision.deadline)} Uhr. Danach ist der volle Preis fällig.
          </p>
        )}
      </section>

      {decision.ok ? (
        <CancelForm
          slug={slug}
          code={booking.code}
          refundText={
            decision.refundCents > 0
              ? `Sie erhalten ${formatEuro(decision.refundCents)} € automatisch auf Ihr ursprüngliches Zahlungsmittel zurück.`
              : "Die Stornierung ist kostenlos."
          }
        />
      ) : (
        booking.status !== "cancelled" && (
          <section className="pub-card">
            <h2>Stornierung</h2>
            <p className="pub-note">{CUSTOMER_CANCEL_TEXT[decision.reason]}</p>
          </section>
        )
      )}

      <LegalFooter brand={booking.brand} />
    </main>
  );
}
