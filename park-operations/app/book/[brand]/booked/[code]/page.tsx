import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isValidBookingCode, normalizeBookingCode } from "@/lib/booking/code";
import { db } from "@/lib/db";
import { formatBerlin } from "@/lib/pricing";
import { formatEuro } from "@/lib/rates/form";
import { totalLabel } from "@/lib/invoices/rules";
import { hitClient, TOO_MANY } from "@/lib/security/rate-limit";
import { LegalFooter } from "@/app/book/_components/legal-footer";
import { AutoRefresh } from "./auto-refresh";
import { appBaseUrl } from "@/lib/app-url";
import { bookingQrText } from "@/lib/notifications/rules";
import { qrSvg } from "@/lib/notifications/qr";

// Confirmation page. It is reached with the booking code, so it shows NO personal data
// (no name, e-mail, phone or plate) — only what the customer needs to see right after booking.
// Rate-limited per client (lib/security/rate-limit.ts).

export const metadata: Metadata = { title: "Buchung bestätigt" };
export const dynamic = "force-dynamic";

export default async function BookedPage({ params }: { params: Promise<{ brand: string; code: string }> }) {
  const { brand: slug, code: rawCode } = await params;
  const code = normalizeBookingCode(rawCode);
  if (!isValidBookingCode(code)) notFound();

  if (!(await hitClient("codePage"))) {
    return (
      <main className="pub-wrap">
        <div className="pub-error" role="alert">⚠ {TOO_MANY}</div>
      </main>
    );
  }

  let booking;
  try {
    booking = await db.booking.findFirst({
    where: { code, brand: { slug } },
    select: {
      code: true,
      status: true,
      arrivalAt: true,
      departureAt: true,
      adults: true,
      kids: true,
      priceCents: true,
      paymentMethod: true,
      paid: true,
      rate: { select: { name: true } },
      brand: { select: { name: true, impressumUrl: true, privacyUrl: true, termsUrl: true, company: { select: { smallBusiness: true } } } },
    },
  });
  } catch (e) {
    console.error("[booked-page] failed:", e);
    return (
      <main className="pub-wrap">
        <section className="pub-card">
          <h2>Ihre Buchung wurde gespeichert</h2>
          <div className="pub-code">{code}</div>
          <p className="pub-muted" style={{ margin: 0 }}>Die Details können gerade nicht angezeigt werden. Bitte notieren Sie den Code.</p>
        </section>
      </main>
    );
  }
  if (!booking) notFound();

  const persons = booking.adults + booking.kids;
  const online = booking.paymentMethod === "ONLINE";
  // Online booking that is not confirmed yet: either Stripe's confirmation is on its way or nothing was paid
  const waitingForPayment = online && booking.status === "unconfirmed";
  // QR code with the booking code (the same as in the confirmation e-mail); shown once the booking is confirmed
  const base = booking.status === "confirmed" ? await appBaseUrl() : null;
  const qr = base ? await qrSvg(bookingQrText(base, booking.code)).catch(() => null) : null;
  return (
    <main className="pub-wrap">

      <section className="pub-card">
        <h2>
          {booking.status === "cancelled"
            ? "Diese Buchung wurde storniert"
            : waitingForPayment
              ? "Ihre Zahlung wird bestätigt …"
              : "Vielen Dank – Ihre Buchung ist bestätigt"}
        </h2>
        {waitingForPayment && (
          <>
            <AutoRefresh />
            <p className="pub-muted" style={{ margin: 0 }}>
              Das dauert normalerweise nur wenige Sekunden. Die Seite aktualisiert sich automatisch.
              Wenn Sie die Zahlung nicht abgeschlossen haben, können Sie sie hier fortsetzen.
            </p>
            <a className="pub-btn" href={`/book/${slug}/pay/${booking.code}`}>Zahlung öffnen</a>
          </>
        )}
        <div>
          <span className="pub-muted">Ihr Buchungscode</span>
          <div className="pub-code">{booking.code}</div>
        </div>
        {qr && <div className="pub-qr" role="img" aria-label={`QR-Code ${booking.code}`} dangerouslySetInnerHTML={{ __html: qr }} />}
        <div className="pub-sum">
          <span>Tarif: {booking.rate.name}</span>
          <span>Anreise: {formatBerlin(booking.arrivalAt)} Uhr</span>
          <span>Abreise: {formatBerlin(booking.departureAt)} Uhr</span>
          <span>{persons} {persons === 1 ? "Person" : "Personen"}</span>
          <span>{totalLabel("Gesamtpreis", booking.brand.company?.smallBusiness)}: {formatEuro(booking.priceCents)} €</span>
          {booking.paymentMethod === "CASH" && <span>Zahlung: Barzahlung bei Ankunft</span>}
          {booking.paymentMethod === "EC" && <span>Zahlung: mit Karte vor Ort (Büro am Parkplatz)</span>}
          {online && booking.paid && <span>Zahlung: online bezahlt</span>}
        </div>
        <p className="pub-muted" style={{ margin: 0 }}>
          {waitingForPayment
            ? "Ihr Code wird mit der bestätigten Zahlung gültig."
            : "Bitte notieren Sie den Code oder speichern Sie diese Seite – Sie brauchen den Code bei der Anreise und zum Verwalten oder Stornieren Ihrer Buchung."}
        </p>
        {!waitingForPayment && booking.status !== "cancelled" && (
          <div className="pub-actions">
            <a className="pub-btn" href={`/book/${slug}/manage/${booking.code}`}>Buchung verwalten / stornieren</a>
          </div>
        )}
      </section>

      <LegalFooter brand={booking.brand} />
    </main>
  );
}
