import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, Field, grid } from "../rates/ui";
import { formatAmount } from "@/lib/i18n";

// Booking form fields, shared by "new" and "edit". Server component, no client JS.
// Laid out as numbered steps.
// `v` = default values by field name (empty for a new booking).

function Area(props: { label: string; name: string; value?: string; hint?: string }) {
  return (
    <label className="ui-field">
      <span>{props.label}</span>
      <textarea className="ui-inp" name={props.name} defaultValue={props.value} rows={3} maxLength={1000} style={{ minHeight: 88 }} />
      {props.hint && <span className="ui-meta">{props.hint}</span>}
    </label>
  );
}

function DateTime(props: { label: string; name: string; value?: string }) {
  return (
    <label className="ui-field">
      <span>{props.label}</span>
      <input className="ui-inp ui-mono" type="datetime-local" name={props.name} defaultValue={props.value} required step={60} />
    </label>
  );
}

function Select(props: { label: string; name: string; value?: string; options: [string, string][] }) {
  return (
    <label className="ui-field">
      <span>{props.label}</span>
      <select className="ui-inp" name={props.name} defaultValue={props.value ?? props.options[0][0]}>
        {props.options.map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>
    </label>
  );
}

// Numbers are written out (a CSS counter showed "1" on every step in Chrome).
const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => (
  <section>
    <div className="ui-step-h"><span className="ui-step-n">{n}</span>{title}</div>
    <div className="ui-stack">{children}</div>
  </section>
);

export function BookingFields(props: {
  seatsEnabled: boolean;
  extras: { id: string; name: string; priceCents: number }[];
  v?: Record<string, string>;
  /** New booking only: the brand's active channels (portal bookings entered by the office, Phase 8) */
  channels?: { id: string; name: string; commissionPct: string; paidToPortal: boolean }[];
}) {
  const locale = useLocale();
  const t = useTranslations("adminBookingFields");
  const ta = useTranslations("admin");
  const v = props.v ?? {};
  let n = 0;
  const next = () => ++n;
  return (
    <>
      <Step n={next()} title={t("stepCustomer")}>
        <div style={grid}>
          <Field text label={t("firstName")} name="firstName" defaultValue={v.firstName} required />
          <Field text label={t("lastName")} name="lastName" defaultValue={v.lastName} required />
          <Field text label={t("email")} name="email" defaultValue={v.email} required />
          <Field text label={t("phone")} name="phone" defaultValue={v.phone} />
          <Field text label={t("companyOptional")} name="company" defaultValue={v.company} />
        </div>
      </Step>

      <Step n={next()} title={t("stepTrip")}>
        <div style={grid}>
          <DateTime label={t("arrivalAt")} name="arrivalAt" value={v.arrivalAt} />
          <DateTime label={t("departureAt")} name="departureAt" value={v.departureAt} />
          <Field text label={t("outboundFlight")} name="outboundFlight" defaultValue={v.outboundFlight} hint={t("outboundFlightHint")} />
          <Field text label={t("returnFlight")} name="returnFlight" defaultValue={v.returnFlight} />
        </div>
      </Step>

      <Step n={next()} title={t("stepVehicle")}>
        <div style={grid}>
          <Field text label={t("plate")} name="plate" defaultValue={v.plate} required />
          <Field text label={t("vehicle")} name="vehicle" defaultValue={v.vehicle} />
        </div>
        <Check label={t("oversize")} name="oversize" checked={v.oversize === "on"} />
        <Check label={t("whatsapp")} name="whatsapp" checked={v.whatsapp === "on"} />
      </Step>

      <Step n={next()} title={t("stepPersons")}>
        <div style={grid}>
          <Field label={t("adults")} name="adults" defaultValue={v.adults ?? "1"} required />
          <Field label={t("kids")} name="kids" defaultValue={v.kids ?? "0"} />
          {props.seatsEnabled && (
            <>
              <Field label={t("seatBaby")} name="seatBaby" defaultValue={v.seatBaby ?? "0"} />
              <Field label={t("seatKind")} name="seatKind" defaultValue={v.seatKind ?? "0"} />
              <Field label={t("seatBoost")} name="seatBoost" defaultValue={v.seatBoost ?? "0"} />
            </>
          )}
        </div>
      </Step>

      {props.extras.length > 0 && (
        <Step n={next()} title={t("stepExtras")}>
          <div style={grid}>
            {props.extras.map((e) => (
              <Field
                key={e.id}
                label={t("extraQty", { name: e.name, price: formatAmount(e.priceCents, locale) })}
                name={`extra_${e.id}`}
                defaultValue={v[`extra_${e.id}`] ?? "0"}
              />
            ))}
          </div>
        </Step>
      )}

      {props.channels && props.channels.length > 0 && (
        <Step n={next()} title={t("stepPortal")}>
          <div style={grid}>
            <Select
              label={t("channel")}
              name="channelId"
              value={v.channelId ?? ""}
              options={[["", t("channelNone")], ...props.channels.map((c) => [c.id, `${c.name} · ${c.commissionPct} % · ${c.paidToPortal ? t("paidToPortal") : t("paysOnSite")}`] as [string, string])]}
            />
            <Field label={t("portalPrice")} name="portalPrice" defaultValue={v.portalPrice} hint={t("portalPriceHint")} />
          </div>
          <span className="ui-meta">{t("portalNote")}</span>
        </Step>
      )}

      <Step n={next()} title={t("stepPrice")}>
        <div style={grid}>
          <Field text label={t("couponCode")} name="couponCode" defaultValue={v.couponCode} />
          <Field label={t("manualPrice")} name="manualPrice" defaultValue={v.manualPrice} hint={t("manualPriceHint")} />
          <Select label={t("status")} name="status" value={v.status} options={[["confirmed", ta("status_confirmed")], ["unconfirmed", ta("status_unconfirmed")]]} />
          <Select
            label={t("paymentMethod")}
            name="paymentMethod"
            value={v.paymentMethod ?? ""}
            options={[
              ["", t("paymentOpen")],
              ["CASH", ta("pay_CASH")],
              ["EC", ta("pay_EC")],
              ["PARTNER", ta("pay_PARTNER")],
              ...(v.paymentMethod === "ONLINE" ? ([["ONLINE", ta("pay_ONLINE")]] as [string, string][]) : []),
            ]}
          />
          <Select
            label={t("source")}
            name="source"
            value={v.source}
            options={[
              ["PHONE", ta("source_PHONE")],
              ["PARTNER_PORTAL", ta("source_PARTNER_PORTAL")],
              ["XPARK", ta("source_XPARK")],
              ...(v.source === "WEBSITE" ? ([["WEBSITE", ta("source_WEBSITE")]] as [string, string][]) : []),
            ]}
          />
          <Field text label={t("externalRef")} name="externalRef" defaultValue={v.externalRef} />
          <Field label={t("commission")} name="commission" defaultValue={v.commission} />
        </div>
        <Check label={t("alreadyPaid")} name="paid" checked={v.paid === "on"} />
      </Step>

      <Step n={next()} title={t("stepNotes")}>
        <Area label={t("customerNote")} name="customerNote" value={v.customerNote} hint={t("customerNoteHint")} />
        <Area label={t("internalNote")} name="internalNote" value={v.internalNote} />
      </Step>

      <section>
        <details className="ui-details">
          <summary>{t("billing")}</summary>
          <div style={{ ...grid, paddingTop: 10 }}>
            <Field text label={t("billingCompany")} name="billingCompany" defaultValue={v.billingCompany} />
            <Field text label={t("billingContact")} name="billingContact" defaultValue={v.billingContact} />
            <Field text label={t("billingAddress")} name="billingAddress" defaultValue={v.billingAddress} />
            <Field text label={t("billingVatId")} name="billingVatId" defaultValue={v.billingVatId} />
          </div>
        </details>
      </section>
    </>
  );
}
