import type { ReactNode } from "react";
import { Check, Field, grid } from "../rates/ui";
import { formatEuro } from "@/lib/rates/form";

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
  const v = props.v ?? {};
  let n = 0;
  const next = () => ++n;
  return (
    <>
      <Step n={next()} title="Kunde">
        <div style={grid}>
          <Field text label="Vorname" name="firstName" defaultValue={v.firstName} required />
          <Field text label="Nachname" name="lastName" defaultValue={v.lastName} required />
          <Field text label="E-Mail" name="email" defaultValue={v.email} required />
          <Field text label="Telefon" name="phone" defaultValue={v.phone} />
          <Field text label="Firma (optional)" name="company" defaultValue={v.company} />
        </div>
      </Step>

      <Step n={next()} title="Reise">
        <div style={grid}>
          <DateTime label="Anreise (Parkplatz)" name="arrivalAt" value={v.arrivalAt} />
          <DateTime label="Abreise (Abholung)" name="departureAt" value={v.departureAt} />
          <Field text label="Hinflug" name="outboundFlight" defaultValue={v.outboundFlight} hint="z. B. EW9421" />
          <Field text label="Rückflug" name="returnFlight" defaultValue={v.returnFlight} />
        </div>
      </Step>

      <Step n={next()} title="Fahrzeug">
        <div style={grid}>
          <Field text label="Kennzeichen" name="plate" defaultValue={v.plate} required />
          <Field text label="Fahrzeug (Marke/Modell)" name="vehicle" defaultValue={v.vehicle} />
        </div>
        <Check label="Übergroßes Fahrzeug (Van, > 5 m)" name="oversize" checked={v.oversize === "on"} />
        <Check label="Buchungsinfos per WhatsApp an diese Telefonnummer (Kunde hat zugestimmt)" name="whatsapp" checked={v.whatsapp === "on"} />
      </Step>

      <Step n={next()} title="Personen">
        <div style={grid}>
          <Field label="Erwachsene" name="adults" defaultValue={v.adults ?? "1"} required />
          <Field label="Kinder (bis 12 J.)" name="kids" defaultValue={v.kids ?? "0"} />
          {props.seatsEnabled && (
            <>
              <Field label="Babyschale (0–15 Mon.)" name="seatBaby" defaultValue={v.seatBaby ?? "0"} />
              <Field label="Kindersitz (1–4 J.)" name="seatKind" defaultValue={v.seatKind ?? "0"} />
              <Field label="Sitzerhöhung (4–12 J.)" name="seatBoost" defaultValue={v.seatBoost ?? "0"} />
            </>
          )}
        </div>
      </Step>

      {props.extras.length > 0 && (
        <Step n={next()} title="Extras">
          <div style={grid}>
            {props.extras.map((e) => (
              <Field
                key={e.id}
                label={`${e.name} (${formatEuro(e.priceCents)} €) – Menge`}
                name={`extra_${e.id}`}
                defaultValue={v[`extra_${e.id}`] ?? "0"}
              />
            ))}
          </div>
        </Step>
      )}

      {props.channels && props.channels.length > 0 && (
        <Step n={next()} title="Portal-Buchung (nur bei Buchungen von einem Portal)">
          <div style={grid}>
            <Select
              label="Kanal"
              name="channelId"
              value={v.channelId ?? ""}
              options={[["", "— keine (eigener Verkauf) —"], ...props.channels.map((c) => [c.id, `${c.name} · ${c.commissionPct} % · ${c.paidToPortal ? "bezahlt an Portal" : "zahlt vor Ort"}`] as [string, string])]}
            />
            <Field label="Preis laut Portal (brutto €)" name="portalPrice" defaultValue={v.portalPrice} hint="wird so übernommen, nicht neu berechnet" />
          </div>
          <span className="ui-meta">
            Mit Kanal: die Buchungsnummer des Portals unten bei „Externe Buchungsnr.“ ist Pflicht; Quelle, Status (bestätigt),
            Zahlart (Partner) und „bezahlt“ setzt das System. Provision leer = Prozentsatz des Kanals. Gutscheine gelten nicht.
          </span>
        </Step>
      )}

      <Step n={next()} title="Preis, Zahlung & Quelle">
        <div style={grid}>
          <Field text label="Gutscheincode" name="couponCode" defaultValue={v.couponCode} />
          <Field label="Manueller Preis (€, optional)" name="manualPrice" defaultValue={v.manualPrice} hint="Leer = berechneter Preis" />
          <Select label="Status" name="status" value={v.status} options={[["confirmed", "Bestätigt"], ["unconfirmed", "Unbestätigt"]]} />
          <Select
            label="Zahlart"
            name="paymentMethod"
            value={v.paymentMethod ?? ""}
            options={[
              ["", "— noch offen —"],
              ["CASH", "Bar"],
              ["EC", "EC-Karte"],
              ["PARTNER", "Partner"],
              ...(v.paymentMethod === "ONLINE" ? ([["ONLINE", "Online (Stripe)"]] as [string, string][]) : []),
            ]}
          />
          <Select
            label="Quelle"
            name="source"
            value={v.source}
            options={[
              ["PHONE", "Telefon / WhatsApp"],
              ["PARTNER_PORTAL", "Partner-Portal"],
              ["XPARK", "X-Park"],
              ...(v.source === "WEBSITE" ? ([["WEBSITE", "Website"]] as [string, string][]) : []),
            ]}
          />
          <Field text label="Externe Buchungsnr. (Portal)" name="externalRef" defaultValue={v.externalRef} />
          <Field label="Provision (€, nur Auswertung)" name="commission" defaultValue={v.commission} />
        </div>
        <Check label="Bereits bezahlt" name="paid" checked={v.paid === "on"} />
      </Step>

      <Step n={next()} title="Notizen">
        <Area label="Kundenhinweis (vom Kunden)" name="customerNote" value={v.customerNote} hint="z. B. Kinderwagen, Skier, Hundebox" />
        <Area label="Interne Notiz (nie für den Kunden sichtbar)" name="internalNote" value={v.internalNote} />
      </Step>

      <section>
        <details className="ui-details">
          <summary>Rechnungsdaten (Firmenkunden)</summary>
          <div style={{ ...grid, paddingTop: 10 }}>
            <Field text label="Firma" name="billingCompany" defaultValue={v.billingCompany} />
            <Field text label="z. Hd." name="billingContact" defaultValue={v.billingContact} />
            <Field text label="Adresse" name="billingAddress" defaultValue={v.billingAddress} />
            <Field text label="USt-IdNr." name="billingVatId" defaultValue={v.billingVatId} />
          </div>
        </details>
      </section>
    </>
  );
}
