import Link from "next/link";
import { notFound } from "next/navigation";
import { applyPriceAction, cancelBookingAction, updateBookingAction } from "@/app/actions/bookings";
import { createInvoiceAction, stornoInvoiceAction } from "@/app/actions/invoices";
import { sendConfirmationAction, sendHandoverAction, sendInvoiceAction } from "@/app/actions/messages";
import { refreshFlightAction } from "@/app/actions/flights";
import { flightApiReady } from "@/lib/flights/client";
import { flightLabel, normalizeFlightNumber, type FlightState } from "@/lib/flights/rules";
import { cancellationPolicy } from "@/lib/booking";
import { allowedBrandIds, brandAllowed, requireOffice } from "@/lib/booking/auth";
import { recomputeStoredBooking } from "@/lib/booking/server";
import { bookingFormValues, manualPriceOf } from "@/lib/booking/values";
import { withContact } from "@/lib/booking/contact";
import { db } from "@/lib/db";
import { historyValue, plural } from "@/lib/format";
import { activeInvoice, INVOICE_STATUS_LABEL, invoiceStatus, manualCreateError } from "@/lib/invoices";
import { formatBerlin, priceDifference } from "@/lib/pricing";
import { formatEuro } from "@/lib/rates/form";
import { Check, Field, Message } from "../../rates/ui";
import { BookingFields } from "../fields";
import { KeepForm } from "../keep-form";

const STATUS = { unconfirmed: "Unbestätigt", confirmed: "Bestätigt", cancelled: "Storniert" } as const;
const STATUS_CHIP = { unconfirmed: "amber", confirmed: "ok", cancelled: "warn" } as const;
const SOURCE = { WEBSITE: "Website", PHONE: "Telefon / WhatsApp", PARTNER_PORTAL: "Partner-Portal", XPARK: "X-Park" } as const;
const PAY = { CASH: "Bar", EC: "EC-Karte", ONLINE: "Online (Stripe)", PARTNER: "Partner" } as const;

const MESSAGE_KIND: Record<string, string> = {
  booking_confirmation: "Buchungsbestätigung",
  booking_update: "Aktualisierte Bestätigung",
  invoice: "Rechnung",
  cancellation: "Stornierung",
  handover: "Übergabeprotokoll",
  arrival_reminder: "Erinnerung",
  review: "Danke & Bewertung",
  wa_confirmation: "WhatsApp: Bestätigung",
  wa_reminder: "WhatsApp: Erinnerung",
  wa_landed: "WhatsApp: Gelandet",
};
const MESSAGE_STATUS: Record<string, string> = { sent: "gesendet", delivered: "zugestellt", read: "gelesen", skipped: "nicht gesendet", failed: "Fehler", queued: "wartet" };

type Breakdown = { lines?: { label: string; quantity: number; totalCents: number }[] } | null;

const show = historyValue; // ISO times → Berlin time

// Booking page, laid out like the prototype: header with status chips, cards for customer, trip, price, notes,
// then price check, edit, cancel and history.
export default async function BookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const me = await requireOffice();
  const { id } = await params;
  const sp = await searchParams;

  const raw = await db.booking.findUnique({
    where: { id },
    include: {
      brand: { include: { company: { select: { name: true, invoicePrefix: true } } } },
      customer: true,
      rate: true,
      coupon: true,
      channel: { select: { name: true } },
      extras: { include: { extra: true } },
      handover: { select: { createdAt: true, emailedAt: true } },
      flights: { where: { leg: "return" } },
      activity: { orderBy: { createdAt: "desc" }, include: { user: { select: { name: true } } } },
    },
  });
  if (!raw || !brandAllowed(await allowedBrandIds(me.id), raw.brandId)) notFound();
  const b = withContact(raw); // name / phone typed with this booking win over the customer record

  // Invoices: admin only (like the Rechnungen menu)
  const isAdmin = me.role === "admin";
  const invoices = isAdmin
    ? (
        await db.invoice.findMany({
          where: { bookingId: b.id },
          orderBy: { issuedAt: "asc" },
          include: { storno: { select: { id: true } }, originalInvoice: { select: { number: true } } },
        })
      ).map((i) => ({ ...i, hasStorno: i.storno !== null }))
    : [];
  const currentInvoice = activeInvoice(invoices);
  // E-mails of this booking (invoice e-mails only for the admin)
  const messages = await db.message.findMany({
    where: { bookingId: b.id, ...(isAdmin ? {} : { kind: { not: "invoice" } }) },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, kind: true, to: true, status: true, error: true, createdAt: true },
  });
  const invoiceBlocked = manualCreateError(b, invoices);

  const cancelled = b.status === "cancelled";
  // Flight status of the return flight (Phase 6.4); a row for an old flight number is ignored
  const fl = b.flights[0] && b.flights[0].flightNumber === normalizeFlightNumber(b.returnFlight) ? b.flights[0] : null;
  const flLabel = fl ? flightLabel({ ...fl, state: fl.state as FlightState }) : null;
  const bd = b.priceBreakdown as unknown as Breakdown;
  const manual = manualPriceOf(b.priceBreakdown);
  const persons = b.adults + b.kids;
  const seats = b.seatBaby + b.seatKind + b.seatBoost;

  // Price check against today's price list (staff decide whether to apply it). Channel (portal) bookings keep
  // the portal's price: never re-priced with our lists (Phase 8).
  const calc = cancelled || b.channelId ? null : await recomputeStoredBooking(b);
  const calcDiff = calc?.ok ? priceDifference(b.priceCents, calc.result.totalCents) : null;

  // Edit form data
  const rates = cancelled
    ? []
    : await db.rate.findMany({
        where: { brandId: b.brandId, OR: [{ active: true }, { id: b.rateId }] },
        orderBy: [{ sort: "asc" }, { name: "asc" }],
        select: { id: true, name: true },
      });
  const extras = cancelled
    ? []
    : await db.extra.findMany({
        where: { brandId: b.brandId, OR: [{ active: true }, { id: { in: b.extras.map((e) => e.extraId) } }] },
        orderBy: { name: "asc" },
        select: { id: true, name: true, priceCents: true },
      });
  const v = bookingFormValues({ ...b, customer: b.customer, couponCode: b.coupon?.code ?? null, manualPriceCents: manual });
  const seatsEnabled = b.rate.seatsEnabled ?? b.brand.seatsEnabled;

  // Cancellation
  const policy = cancellationPolicy(b.arrivalAt, new Date(), b.brand.freeCancelHours);
  const canCancel = !cancelled && b.transferStatus === "expected";

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <Link href="/admin/bookings" className="ui-back">← Buchungen</Link>
          <h1 className="ui-code">{b.code}</h1>
          <p>{b.brand.name} · {b.rate.name}</p>
        </div>
        <span className="ui-chips" style={{ marginTop: 0 }}>
          <span className={`ui-chip ${STATUS_CHIP[b.status]}`}>{STATUS[b.status]}</span>
          <span className={`ui-chip ${b.paid ? "ok" : "amber"}`}>{b.paid ? "bezahlt" : "offen"}</span>
        </span>
      </div>

      <Message saved={sp.saved} error={sp.error} />

      {cancelled && (
        <div className="ui-banner">
          Storniert{b.cancelledAt ? ` am ${formatBerlin(b.cancelledAt)}` : ""} –{" "}
          {b.cancelFree ? "kostenlos" : "nach Frist, der volle Preis bleibt fällig"}.
        </div>
      )}

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">Kunde</div>
        <b>{b.customer.firstName} {b.customer.lastName}{b.customer.company ? ` · ${b.customer.company}` : ""}</b>
        <span className="ui-meta">{b.customer.email}</span>
        {b.customer.phone && <a href={`tel:${b.customer.phone}`}>{b.customer.phone}</a>}
      </section>

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">Reise &amp; Fahrzeug</div>
        <div className="ui-kv"><span>Anreise</span><span>{formatBerlin(b.arrivalAt)}{b.outboundFlight ? ` · Flug ${b.outboundFlight}` : ""}</span></div>
        <div className="ui-kv"><span>Abreise</span><span>{formatBerlin(b.departureAt)}{b.returnFlight ? ` · Flug ${b.returnFlight}` : ""}</span></div>
        <div className="ui-kv">
          <span>Fahrzeug</span>
          <span><span className="ui-plate">{b.plate}</span>{b.vehicle ? ` · ${b.vehicle}` : ""}{b.oversize ? " · übergroß" : ""}</span>
        </div>
        <div className="ui-kv">
          <span>Personen</span>
          <span>
            {persons} ({b.adults} Erw., {plural(b.kids, "Kind", "Kinder")})
            {seats > 0 ? ` · Sitze: ${[b.seatBaby && plural(b.seatBaby, "Babyschale", "Babyschalen"), b.seatKind && plural(b.seatKind, "Kindersitz", "Kindersitze"), b.seatBoost && plural(b.seatBoost, "Sitzerhöhung", "Sitzerhöhungen")].filter(Boolean).join(", ")}` : ""}
          </span>
        </div>
        {b.extras.length > 0 && (
          <div className="ui-kv"><span>Extras</span><span>{b.extras.map((e) => `${e.quantity}× ${e.extra.name}`).join(", ")}</span></div>
        )}
      </section>

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">Preis</div>
        {bd?.lines?.map((l, i) => (
          <div className="ui-kv" key={i}>
            <span>{l.quantity > 1 ? `${l.quantity}× ` : ""}{l.label}</span>
            <span className="ui-price">{formatEuro(l.totalCents)} €</span>
          </div>
        ))}
        <div className="ui-kv tot">
          <span>Gesamt{manual !== null ? " (manuell)" : ""}</span>
          <span className="ui-price">{formatEuro(b.priceCents)} €</span>
        </div>
        <span className="ui-meta">
          {b.paid ? `Bezahlt${b.paymentMethod ? ` (${PAY[b.paymentMethod]})` : ""}` : `Offen${b.paymentMethod ? ` · ${PAY[b.paymentMethod]}` : ""}`}
          {" · "}Quelle: {SOURCE[b.source]}{b.externalRef ? ` (${b.externalRef})` : ""}
          {b.coupon ? ` · Gutschein ${b.coupon.code}` : ""}
        </span>
        {b.channel && (
          <span className="ui-meta">
            Kanal {b.channel.name}: Portalpreis brutto {formatEuro(b.priceCents)} € · Provision {formatEuro(b.commissionCents ?? 0)} € ·
            netto {formatEuro(b.priceCents - (b.commissionCents ?? 0))} € (wird nicht mit unseren Preislisten neu berechnet)
          </span>
        )}
      </section>

      {isAdmin && (
        <section className="card pad ui-stack" style={{ gap: 8 }}>
          <div className="ui-sec-t">Rechnung</div>
          {!b.brand.company || !b.brand.company.invoicePrefix ? (
            <div className="ui-banner">
              ⚠ Keine Rechnung möglich: {!b.brand.company ? `${b.brand.name} ist keiner Firma zugeordnet` : `${b.brand.company.name} hat noch kein Rechnungskürzel`}.
              Bitte unter <Link href="/admin/companies">Firmen</Link> ergänzen – danach entstehen Rechnungen automatisch.
            </div>
          ) : (
            invoices.length === 0 && <span className="ui-meta">Noch keine Rechnung. Sie wird automatisch erstellt, sobald die Buchung bezahlt ist, spätestens beim Check-out.</span>
          )}
          {invoices.map((i) => {
            const st = invoiceStatus(i);
            const chip = st === "paid" ? "ok" : st === "open" ? "amber" : "warn";
            return (
              <div key={i.id} className="ui-kv">
                <span>
                  <b>{i.number}</b> · {formatBerlin(i.issuedAt)}
                  {i.originalInvoice ? ` · zu ${i.originalInvoice.number}` : ""}
                  {i.reason ? ` · ${i.reason}` : ""}
                </span>
                <span>
                  <span className={`ui-chip ${chip}`}>{INVOICE_STATUS_LABEL[st]}</span>{" "}
                  <span className="ui-price">{formatEuro(i.grossCents)} €</span>{" "}
                  <a className="btn soft sm" href={`/api/invoices/${i.id}/pdf`} target="_blank" rel="noopener">Ansehen</a>{" "}
                  <a className="btn soft sm" href={`/api/invoices/${i.id}/pdf?download=1`}>PDF</a>{" "}
                  <form action={sendInvoiceAction} style={{ display: "inline" }}>
                    <input type="hidden" name="invoiceId" value={i.id} />
                    <button className="btn soft sm" type="submit">{i.sentAt ? "Erneut senden" : "Senden"}</button>
                  </form>
                  {i.sentAt && <span className="ui-meta"> · gesendet {formatBerlin(i.sentAt)}</span>}
                </span>
              </div>
            );
          })}
          {!invoiceBlocked && (
            <form action={createInvoiceAction}>
              <input type="hidden" name="id" value={b.id} />
              <button className="btn" type="submit">Rechnung jetzt erstellen</button>
            </form>
          )}
          {currentInvoice && (
            <details className="ui-details">
              <summary>Rechnung {currentInvoice.number} stornieren</summary>
              <form action={stornoInvoiceAction} className="ui-stack" style={{ paddingTop: 12 }}>
                <input type="hidden" name="invoiceId" value={currentInvoice.id} />
                <span className="ui-meta">
                  Rechnungen werden nie gelöscht: es entsteht eine Stornorechnung mit eigener Nummer. Danach kann eine neue
                  Rechnung erstellt werden (z. B. nach einer Adressänderung).
                </span>
                <Field text label="Grund" name="reason" required />
                <div><button className="btn" type="submit">Stornorechnung erstellen</button></div>
              </form>
            </details>
          )}
          <span className="ui-meta">Alle Rechnungen: <Link href="/admin/invoices">Rechnungen</Link>.</span>
        </section>
      )}

      {!cancelled && !b.channelId && (
        <section className="card pad ui-stack" style={{ gap: 8 }}>
          <div className="ui-sec-t">Preisprüfung</div>
          {calc && !calc.ok && <div className="ui-banner">⚠ Prüfung nicht möglich: {calc.error}</div>}
          {calc?.ok && calcDiff && (
            <>
              <span className="ui-meta">Berechnet mit der aktuellen Preisliste, Daten und Optionen dieser Buchung.</span>
              <div className="ui-kv"><span>Neu berechnet</span><span className="ui-price">{formatEuro(calc.result.totalCents)} €</span></div>
              <div className="ui-kv"><span>Gespeichert</span><span className="ui-price">{formatEuro(b.priceCents)} €</span></div>
              {calcDiff.kind === "none" && manual === null ? (
                <span className="ui-chip ok" style={{ alignSelf: "flex-start" }}>✓ Der Preis entspricht der Berechnung</span>
              ) : (
                <>
                  {calcDiff.kind !== "none" && (
                    <b>
                      Differenz: {calcDiff.differenceCents > 0 ? "+" : ""}{formatEuro(calcDiff.differenceCents)} € (
                      {calcDiff.kind === "extra_payment" ? "Nachzahlung" : "Erstattung"})
                    </b>
                  )}
                  {b.paid && calcDiff.kind !== "none" && (
                    <span className="ui-meta">Die Buchung ist als bezahlt markiert – die Differenz muss nachkassiert bzw. erstattet werden.</span>
                  )}
                  <form action={applyPriceAction}>
                    <input type="hidden" name="id" value={b.id} />
                    <button className="btn" type="submit">
                      {manual !== null ? "Manuellen Preis verwerfen, berechneten übernehmen" : "Neuen Preis übernehmen"}
                    </button>
                  </form>
                </>
              )}
            </>
          )}
        </section>
      )}

      {b.returnFlight && !cancelled && (
        <section className="card pad ui-stack" style={{ gap: 8 }}>
          <div className="ui-sec-t">Flugstatus Rückflug</div>
          <div className="ui-kv">
            <span className="ui-mono">{b.returnFlight}{fl?.origin ? ` · aus ${fl.origin}` : ""}</span>
            <span>
              {flLabel ? (
                <span className={`ui-chip ${flLabel.tone === "ok" ? "ok" : flLabel.tone === "muted" ? "" : flLabel.tone}`}>{flLabel.text}</span>
              ) : fl?.error ? (
                <span className="ui-chip warn">{fl.error}</span>
              ) : (
                <span className="ui-meta">noch nicht geprüft</span>
              )}
            </span>
          </div>
          {fl && (
            <span className="ui-meta">
              Geprüft {formatBerlin(fl.checkedAt)}
              {fl.scheduledAt ? ` · Plan ${formatBerlin(fl.scheduledAt)}` : ""}
              {fl.expectedAt ? ` · erwartet ${formatBerlin(fl.expectedAt)}` : ""}
              {fl.actualAt ? ` · gelandet ${formatBerlin(fl.actualAt)}` : ""} · {fl.calls} Abfragen
            </span>
          )}
          {flightApiReady() ? (
            <form action={refreshFlightAction}>
              <input type="hidden" name="id" value={b.id} />
              <button className="btn soft" type="submit">Flugstatus jetzt prüfen</button>
            </form>
          ) : (
            <span className="ui-meta">Flugdaten nicht eingerichtet (AERODATABOX_API_KEY fehlt).</span>
          )}
        </section>
      )}

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">Nachrichten an den Kunden</div>
        <span className="ui-meta">WhatsApp: {b.whatsappOptInAt ? `ja, an ${b.whatsappPhone ?? "—"} (Zustimmung ${formatBerlin(b.whatsappOptInAt)})` : "keine Zustimmung"}</span>
        {b.status === "confirmed" ? (
          <form action={sendConfirmationAction}>
            <input type="hidden" name="id" value={b.id} />
            <button className="btn" type="submit">
              {messages.some((m) => m.status === "sent" && (m.kind === "booking_confirmation" || m.kind === "booking_update"))
                ? "Aktualisierte Bestätigung senden"
                : "Buchungsbestätigung senden"}
            </button>
          </form>
        ) : (
          <span className="ui-meta">Eine Buchungsbestätigung gibt es nur für bestätigte Buchungen.</span>
        )}
        {b.handover && (
          <form action={sendHandoverAction}>
            <input type="hidden" name="id" value={b.id} />
            <button className="btn soft" type="submit">{b.handover.emailedAt ? "Übergabeprotokoll erneut senden" : "Übergabeprotokoll senden"}</button>
          </form>
        )}
        {messages.length === 0 && <span className="ui-meta">Noch keine E-Mails.</span>}
        {messages.map((m) => (
          <div key={m.id} className="ui-kv">
            <span>
              {MESSAGE_KIND[m.kind ?? ""] ?? m.kind} · {m.to}
              {m.error ? <span className="ui-meta"> · {m.error}</span> : null}
            </span>
            <span>
              <span className={`ui-chip ${["sent", "delivered", "read"].includes(m.status) ? "ok" : m.status === "failed" ? "warn" : "amber"}`}>{MESSAGE_STATUS[m.status] ?? m.status}</span>{" "}
              <span className="ui-meta">{formatBerlin(m.createdAt)}</span>
            </span>
          </div>
        ))}
        <span className="ui-meta">Ob E-Mails wirklich an Kunden gehen, steuert der Versandmodus der Marke (Tarife &amp; Preise → Nachrichten).</span>
      </section>

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">Notizen</div>
        <div className="ui-kv"><span className="ui-meta">Kunde</span><span>{b.customerNote ?? "—"}</span></div>
        <div className="ui-kv"><span className="ui-meta">Intern</span><span>{b.internalNote ?? "—"}</span></div>
      </section>

      {!cancelled && (
        <section className="card pad">
          <details className="ui-details">
            <summary>Buchung bearbeiten</summary>
            <KeepForm action={updateBookingAction} className="ui-steps" style={{ paddingTop: 12 }}>
              <input type="hidden" name="id" value={b.id} />
              <label className="ui-field">
                <span>Tarif</span>
                <select className="ui-inp" name="rateId" defaultValue={b.rateId}>
                  {rates.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
              </label>
              <BookingFields seatsEnabled={seatsEnabled} extras={extras} v={v} />
              <span className="ui-meta">
                Der Preis ändert sich beim Speichern nicht automatisch – danach zeigt die Preisprüfung die Differenz.
                Nur ein eingetragener manueller Preis wird sofort übernommen.
              </span>
              <div><button className="btn go" type="submit">Änderungen speichern</button></div>
            </KeepForm>
          </details>
        </section>
      )}

      {canCancel && (
        <section className="card pad">
          <details className="ui-details">
            <summary>Buchung stornieren</summary>
            <form action={cancelBookingAction} className="ui-stack" style={{ paddingTop: 12 }}>
              <input type="hidden" name="id" value={b.id} />
              <span>
                {policy.free
                  ? `Kostenlose Stornierung möglich bis ${formatBerlin(policy.deadline)}.`
                  : `Die Frist ist abgelaufen (${formatBerlin(policy.deadline)}): voller Preis, keine Erstattung.`}
              </span>
              {!policy.free && <Check label="Kulanz: trotzdem kostenlos stornieren" name="waive" checked={false} />}
              <Check label="Kunde per E-Mail informieren" name="notify" checked={true} />
              <Field text label="Grund (optional)" name="reason" />
              <div><button className="btn" type="submit">Jetzt stornieren</button></div>
            </form>
          </details>
        </section>
      )}

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">Verlauf</div>
        {b.activity.length === 0 && <span className="ui-meta">Noch keine Einträge.</span>}
        {b.activity.map((a) => {
          const changes = (a.changes ?? {}) as Record<string, { from: unknown; to: unknown }>;
          const who = a.user?.name ?? (b.source === "WEBSITE" ? "Kunde (Website)" : "System");
          return (
            <div key={a.id} className="ui-hist">
              <span className="ui-meta">{formatBerlin(a.createdAt)} · {who} · {a.action}</span>
              {Object.entries(changes).map(([field, c]) => (
                <div key={field}>{field}: {show(c.from)} → {show(c.to)}</div>
              ))}
            </div>
          );
        })}
      </section>
    </div>
  );
}
