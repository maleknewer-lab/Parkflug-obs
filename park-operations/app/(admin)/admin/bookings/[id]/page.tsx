import Link from "next/link";
import { notFound } from "next/navigation";
import { applyPriceAction, cancelBookingAction, resolveChannelConflictAction, updateBookingAction } from "@/app/actions/bookings";
import { openConflict, overCapacity } from "@/lib/channels/conflict";
import { createInvoiceAction, stornoInvoiceAction } from "@/app/actions/invoices";
import { sendConfirmationAction, sendHandoverAction, sendInvoiceAction } from "@/app/actions/messages";
import { refreshFlightAction } from "@/app/actions/flights";
import { flightApiReady } from "@/lib/flights/client";
import { flightLabel, normalizeFlightNumber, type FlightState } from "@/lib/flights/rules";
import { cancellationPolicy } from "@/lib/booking";
import { allowedBrandIds, brandAllowed, requireOffice } from "@/lib/booking/auth";
import { lotDayCounts, recomputeStoredBooking } from "@/lib/booking/server";
import { bookingFormValues, manualPriceOf } from "@/lib/booking/values";
import { withContact } from "@/lib/booking/contact";
import { db } from "@/lib/db";
import { historyValue } from "@/lib/format";
import { getLocale, getTranslations } from "next-intl/server";
import { serverText } from "@/lib/server-text";
import { activeInvoice, invoiceStatus, manualCreateError } from "@/lib/invoices";
import { priceDifference } from "@/lib/pricing";
import { Check, Field, Message } from "../../rates/ui";
import { BookingFields } from "../fields";
import { KeepForm } from "../keep-form";
import { formatAmount, formatDateTime, formatMoney } from "@/lib/i18n";

const STATUS_CHIP = { unconfirmed: "amber", confirmed: "ok", cancelled: "warn" } as const;
// Message kinds / statuses with a translation (key "kind_<kind>" / "msgStatus_<status>"); others are shown as stored
const MESSAGE_KINDS = new Set([
  "booking_confirmation", "booking_update", "invoice", "cancellation", "handover",
  "arrival_reminder", "review", "wa_confirmation", "wa_reminder", "wa_landed",
]);
const MESSAGE_STATUSES = new Set(["sent", "delivered", "read", "skipped", "failed", "queued"]);

type Breakdown = { lines?: { label: string; quantity: number; totalCents: number }[] } | null;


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
  const t = await getTranslations("adminBookingDetail");
  const ta = await getTranslations("admin");
  const locale = await getLocale();
  const sx = (x: string | null | undefined) => serverText(x, locale);
  const th = await getTranslations("history");
  const show = (v: unknown) => sx(historyValue(v, locale)); // ISO times → Berlin time, German reasons → reader language
  const actionLabel = (a: string) => (th.has(a) ? th(a) : a);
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
  // Portal conflict waiting for the office's decision; lot over capacity on a stay day (portal bookings are taken anyway)
  const conflict = openConflict(b.activity);
  const lot = cancelled ? null : await lotDayCounts(b.rate.locationId, b.arrivalAt, b.departureAt);
  const over = lot ? overCapacity(lot.counts, lot.capacity) : null;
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
          <Link href="/admin/bookings" className="ui-back">{t("backToBookings")}</Link>
          <h1 className="ui-code">{b.code}</h1>
          <p>{b.brand.name} · {b.rate.name}</p>
        </div>
        <span className="ui-chips" style={{ marginTop: 0 }}>
          <span className={`ui-chip ${STATUS_CHIP[b.status]}`}>{ta(`status_${b.status}`)}</span>
          <span className={`ui-chip ${b.paid ? "ok" : "amber"}`}>{b.paid ? ta("paid") : ta("unpaid")}</span>
        </span>
      </div>

      <Message saved={sp.saved} error={sp.error} />

      {cancelled && (
        <div className="ui-banner">
          {b.cancelledAt ? t("cancelledOn", { date: formatDateTime(b.cancelledAt, locale) }) : t("cancelled")} –{" "}
          {b.cancelFree ? t("cancelFree") : t("cancelLate")}.
        </div>
      )}

      {conflict && (
        <form action={resolveChannelConflictAction} className="ui-banner ui-stack">
          <input type="hidden" name="id" value={b.id} />
          <b>⚠ {t("conflictTitle")}</b>
          <span>{sx(conflict.reason)} · {formatDateTime(conflict.at, locale)}</span>
          <span className="ui-meta">{t("conflictHint")}</span>
          <Field text label={t("conflictDecision")} name="decision" required />
          <div><button className="btn soft" type="submit">{t("conflictSave")}</button></div>
        </form>
      )}

      {over && lot && (
        <div className="ui-banner">⚠ {t("overCapacity", { days: over.days, peak: over.peak, capacity: lot.capacity })}</div>
      )}

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">{t("customer")}</div>
        <b>{b.customer.firstName} {b.customer.lastName}{b.customer.company ? ` · ${b.customer.company}` : ""}</b>
        <span className="ui-meta">{b.customer.email}</span>
        {b.customer.phone && <a href={`tel:${b.customer.phone}`}>{b.customer.phone}</a>}
      </section>

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">{t("tripVehicle")}</div>
        <div className="ui-kv"><span>{t("arrival")}</span><span>{formatDateTime(b.arrivalAt, locale)}{b.outboundFlight ? ` · ${t("flight", { no: b.outboundFlight })}` : ""}</span></div>
        <div className="ui-kv"><span>{t("departure")}</span><span>{formatDateTime(b.departureAt, locale)}{b.returnFlight ? ` · ${t("flight", { no: b.returnFlight })}` : ""}</span></div>
        <div className="ui-kv">
          <span>{t("vehicle")}</span>
          <span><span className="ui-plate">{b.plate}</span>{b.vehicle ? ` · ${b.vehicle}` : ""}{b.oversize ? ` · ${t("oversize")}` : ""}</span>
        </div>
        <div className="ui-kv">
          <span>{t("persons")}</span>
          <span>
            {t("personsDetail", { persons, adults: b.adults, kids: b.kids })}
            {seats > 0 ? ` · ${t("seatsList", { list: [b.seatBaby && t("seatBaby", { n: b.seatBaby }), b.seatKind && t("seatKind", { n: b.seatKind }), b.seatBoost && t("seatBoost", { n: b.seatBoost })].filter(Boolean).join(", ") })}` : ""}
          </span>
        </div>
        {b.extras.length > 0 && (
          <div className="ui-kv"><span>{t("extras")}</span><span>{b.extras.map((e) => `${e.quantity}× ${e.extra.name}`).join(", ")}</span></div>
        )}
      </section>

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">{t("price")}</div>
        {bd?.lines?.map((l, i) => (
          <div className="ui-kv" key={i}>
            <span>{l.quantity > 1 ? `${l.quantity}× ` : ""}{sx(l.label)}</span>
            <span className="ui-price">{formatMoney(l.totalCents, locale)}</span>
          </div>
        ))}
        <div className="ui-kv tot">
          <span>{manual !== null ? t("totalManual") : ta("total")}</span>
          <span className="ui-price">{formatMoney(b.priceCents, locale)}</span>
        </div>
        <span className="ui-meta">
          {b.paid
            ? b.paymentMethod ? t("paidWith", { method: ta(`pay_${b.paymentMethod}`) }) : t("paidPlain")
            : b.paymentMethod ? t("openWith", { method: ta(`pay_${b.paymentMethod}`) }) : t("openPlain")}
          {" · "}{t("sourceLabel", { source: ta(`source_${b.source}`) })}{b.externalRef ? ` (${b.externalRef})` : ""}
          {b.coupon ? ` · ${t("coupon", { code: b.coupon.code })}` : ""}
        </span>
        {b.channel && (
          <span className="ui-meta">
            {t("channelLine", {
              name: b.channel.name,
              gross: formatAmount(b.priceCents, locale),
              commission: formatAmount(b.commissionCents ?? 0, locale),
              net: formatAmount(b.priceCents - (b.commissionCents ?? 0), locale),
            })}
          </span>
        )}
      </section>

      {isAdmin && (
        <section className="card pad ui-stack" style={{ gap: 8 }}>
          <div className="ui-sec-t">{t("invoice")}</div>
          {!b.brand.company || !b.brand.company.invoicePrefix ? (
            <div className="ui-banner">
              ⚠ {t("noInvoicePossible", {
                reason: !b.brand.company
                  ? t("noCompany", { brand: b.brand.name })
                  : t("noPrefix", { company: b.brand.company.name }),
              })}{" "}
              {t.rich("invoiceFix", { link: (c) => <Link href="/admin/companies">{c}</Link> })}
            </div>
          ) : (
            invoices.length === 0 && <span className="ui-meta">{t("noInvoiceYet")}</span>
          )}
          {invoices.map((i) => {
            const st = invoiceStatus(i);
            const chip = st === "paid" ? "ok" : st === "open" ? "amber" : "warn";
            return (
              <div key={i.id} className="ui-kv">
                <span>
                  <b>{i.number}</b> · {formatDateTime(i.issuedAt, locale)}
                  {i.originalInvoice ? ` · ${t("forInvoice", { number: i.originalInvoice.number })}` : ""}
                  {i.reason ? ` · ${sx(i.reason)}` : ""}
                </span>
                <span>
                  <span className={`ui-chip ${chip}`}>{t(`invStatus_${st}`)}</span>{" "}
                  <span className="ui-price">{formatMoney(i.grossCents, locale)}</span>{" "}
                  <a className="btn soft sm" href={`/api/invoices/${i.id}/pdf`} target="_blank" rel="noopener">{t("view")}</a>{" "}
                  <a className="btn soft sm" href={`/api/invoices/${i.id}/pdf?download=1`}>PDF</a>{" "}
                  <form action={sendInvoiceAction} style={{ display: "inline" }}>
                    <input type="hidden" name="invoiceId" value={i.id} />
                    <button className="btn soft sm" type="submit">{i.sentAt ? t("resend") : t("send")}</button>
                  </form>
                  {i.sentAt && <span className="ui-meta"> · {t("sentAt", { date: formatDateTime(i.sentAt, locale) })}</span>}
                </span>
              </div>
            );
          })}
          {!invoiceBlocked && (
            <form action={createInvoiceAction}>
              <input type="hidden" name="id" value={b.id} />
              <button className="btn" type="submit">{t("createInvoice")}</button>
            </form>
          )}
          {currentInvoice && (
            <details className="ui-details">
              <summary>{t("stornoInvoice", { number: currentInvoice.number })}</summary>
              <form action={stornoInvoiceAction} className="ui-stack" style={{ paddingTop: 12 }}>
                <input type="hidden" name="invoiceId" value={currentInvoice.id} />
                <span className="ui-meta">{t("stornoNote")}</span>
                <Field text label={t("reason")} name="reason" required />
                <div><button className="btn" type="submit">{t("createStorno")}</button></div>
              </form>
            </details>
          )}
          <span className="ui-meta">{t.rich("allInvoices", { link: (c) => <Link href="/admin/invoices">{c}</Link> })}</span>
        </section>
      )}

      {!cancelled && !b.channelId && (
        <section className="card pad ui-stack" style={{ gap: 8 }}>
          <div className="ui-sec-t">{t("priceCheck")}</div>
          {calc && !calc.ok && <div className="ui-banner">⚠ {t("checkImpossible", { error: sx(calc.error) })}</div>}
          {calc?.ok && calcDiff && (
            <>
              <span className="ui-meta">{t("checkExplain")}</span>
              <div className="ui-kv"><span>{t("recalculated")}</span><span className="ui-price">{formatMoney(calc.result.totalCents, locale)}</span></div>
              <div className="ui-kv"><span>{t("stored")}</span><span className="ui-price">{formatMoney(b.priceCents, locale)}</span></div>
              {calcDiff.kind === "none" && manual === null ? (
                <span className="ui-chip ok" style={{ alignSelf: "flex-start" }}>{t("priceMatches")}</span>
              ) : (
                <>
                  {calcDiff.kind !== "none" && (
                    <b>
                      {t("difference", {
                        amount: `${calcDiff.differenceCents > 0 ? "+" : ""}${formatAmount(calcDiff.differenceCents, locale)}`,
                        kind: calcDiff.kind === "extra_payment" ? t("extraPayment") : t("refund"),
                      })}
                    </b>
                  )}
                  {b.paid && calcDiff.kind !== "none" && (
                    <span className="ui-meta">{t("paidDiffNote")}</span>
                  )}
                  <form action={applyPriceAction}>
                    <input type="hidden" name="id" value={b.id} />
                    <button className="btn" type="submit">
                      {manual !== null ? t("applyCalculated") : t("applyNew")}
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
          <div className="ui-sec-t">{t("flightStatus")}</div>
          <div className="ui-kv">
            <span className="ui-mono">{b.returnFlight}{fl?.origin ? ` · ${t("fromOrigin", { origin: fl.origin })}` : ""}</span>
            <span>
              {flLabel ? (
                <span className={`ui-chip ${flLabel.tone === "ok" ? "ok" : flLabel.tone === "muted" ? "" : flLabel.tone}`}>{sx(flLabel.text)}</span>
              ) : fl?.error ? (
                <span className="ui-chip warn">{sx(fl.error)}</span>
              ) : (
                <span className="ui-meta">{t("notChecked")}</span>
              )}
            </span>
          </div>
          {fl && (
            <span className="ui-meta">
              {t("checkedAt", { date: formatDateTime(fl.checkedAt, locale) })}
              {fl.scheduledAt ? ` · ${t("scheduledAt", { date: formatDateTime(fl.scheduledAt, locale) })}` : ""}
              {fl.expectedAt ? ` · ${t("expectedAt", { date: formatDateTime(fl.expectedAt, locale) })}` : ""}
              {fl.actualAt ? ` · ${t("landedAt", { date: formatDateTime(fl.actualAt, locale) })}` : ""} · {t("calls", { n: fl.calls })}
            </span>
          )}
          {flightApiReady() ? (
            <form action={refreshFlightAction}>
              <input type="hidden" name="id" value={b.id} />
              <button className="btn soft" type="submit">{t("checkFlightNow")}</button>
            </form>
          ) : (
            <span className="ui-meta">{t("flightNotSetUp")}</span>
          )}
        </section>
      )}

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">{t("messages")}</div>
        <span className="ui-meta">{b.whatsappOptInAt ? t("whatsappYes", { phone: b.whatsappPhone ?? "—", date: formatDateTime(b.whatsappOptInAt, locale) }) : t("whatsappNo")}</span>
        {b.status === "confirmed" ? (
          <form action={sendConfirmationAction}>
            <input type="hidden" name="id" value={b.id} />
            <button className="btn" type="submit">
              {messages.some((m) => m.status === "sent" && (m.kind === "booking_confirmation" || m.kind === "booking_update"))
                ? t("sendUpdatedConfirmation")
                : t("sendConfirmation")}
            </button>
          </form>
        ) : (
          <span className="ui-meta">{t("confirmationOnlyConfirmed")}</span>
        )}
        {b.handover && (
          <form action={sendHandoverAction}>
            <input type="hidden" name="id" value={b.id} />
            <button className="btn soft" type="submit">{b.handover.emailedAt ? t("resendHandover") : t("sendHandover")}</button>
          </form>
        )}
        {messages.length === 0 && <span className="ui-meta">{t("noEmails")}</span>}
        {messages.map((m) => (
          <div key={m.id} className="ui-kv">
            <span>
              {m.kind && MESSAGE_KINDS.has(m.kind) ? t(`kind_${m.kind}`) : m.kind} · {m.to}
              {m.error ? <span className="ui-meta"> · {sx(m.error)}</span> : null}
            </span>
            <span>
              <span className={`ui-chip ${["sent", "delivered", "read"].includes(m.status) ? "ok" : m.status === "failed" ? "warn" : "amber"}`}>{MESSAGE_STATUSES.has(m.status) ? t(`msgStatus_${m.status}`) : m.status}</span>{" "}
              <span className="ui-meta">{formatDateTime(m.createdAt, locale)}</span>
            </span>
          </div>
        ))}
        <span className="ui-meta">{t("sendModeNote")}</span>
      </section>

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">{t("notes")}</div>
        <div className="ui-kv"><span className="ui-meta">{t("noteCustomer")}</span><span>{b.customerNote ?? "—"}</span></div>
        <div className="ui-kv"><span className="ui-meta">{t("noteInternal")}</span><span>{b.internalNote ?? "—"}</span></div>
      </section>

      {!cancelled && (
        <section className="card pad">
          <details className="ui-details">
            <summary>{t("edit")}</summary>
            <KeepForm action={updateBookingAction} className="ui-steps" style={{ paddingTop: 12 }}>
              <input type="hidden" name="id" value={b.id} />
              <label className="ui-field">
                <span>{t("rate")}</span>
                <select className="ui-inp" name="rateId" defaultValue={b.rateId}>
                  {rates.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
              </label>
              <BookingFields seatsEnabled={seatsEnabled} extras={extras} v={v} />
              <span className="ui-meta">{t("editNote")}</span>
              <div><button className="btn go" type="submit">{t("saveChanges")}</button></div>
            </KeepForm>
          </details>
        </section>
      )}

      {canCancel && (
        <section className="card pad">
          <details className="ui-details">
            <summary>{t("cancelBooking")}</summary>
            <form action={cancelBookingAction} className="ui-stack" style={{ paddingTop: 12 }}>
              <input type="hidden" name="id" value={b.id} />
              <span>
                {policy.free
                  ? t("freeUntil", { date: formatDateTime(policy.deadline, locale) })
                  : t("deadlinePassed", { date: formatDateTime(policy.deadline, locale) })}
              </span>
              {!policy.free && <Check label={t("waive")} name="waive" checked={false} />}
              <Check label={t("notify")} name="notify" checked={true} />
              <Field text label={t("reasonOptional")} name="reason" />
              <div><button className="btn" type="submit">{t("cancelNow")}</button></div>
            </form>
          </details>
        </section>
      )}

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">{t("history")}</div>
        {b.activity.length === 0 && <span className="ui-meta">{t("noHistory")}</span>}
        {b.activity.map((a) => {
          const changes = (a.changes ?? {}) as Record<string, { from: unknown; to: unknown }>;
          const who = a.user?.name ?? (b.source === "WEBSITE" ? t("whoWebsite") : t("whoSystem"));
          return (
            <div key={a.id} className="ui-hist">
              <span className="ui-meta">{formatDateTime(a.createdAt, locale)} · {who} · {actionLabel(a.action)}</span>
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
