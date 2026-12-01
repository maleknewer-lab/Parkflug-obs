// Pieces shared by the transfer list (/admin/transfers) and the driver app (/driver): phone button,
// flight chip, persons/seats text, payment text. Markup and class names follow the approved screens
// docs/ui-html/transfers.html and fahrer.html (styles/app.css).
import Link from "next/link";
import { formatEuro } from "@/lib/rates/form";
import { openAmountCents, type TransferRow } from "@/lib/transfers";
import type { TransferBooking } from "@/lib/transfers/server";

const PHONE_PATH =
  "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z";

export function PhoneIcon() {
  return (
    <svg fill="none" height="15" stroke="currentColor" strokeLinecap="round" strokeWidth="2.2" viewBox="0 0 24 24" width="15" aria-hidden="true">
      <path d={PHONE_PATH} />
    </svg>
  );
}

/** tel: link — digits and a leading + only. */
export const telHref = (phone: string) => "tel:" + phone.replace(/[^\d+]/g, "");

export function Tel({ phone, className = "tel" }: { phone: string | null; className?: string }) {
  if (!phone) return null;
  return (
    <a className={className} href={telHref(phone)}>
      <PhoneIcon />
      {phone}
    </a>
  );
}

const SEAT_LABEL = { seatBaby: "Babyschale", seatKind: "Kindersitz", seatBoost: "Sitzerhöhung" } as const;

export function personsText(b: { adults: number; kids: number }) {
  if (b.kids === 0) return `${b.adults} Pers.`;
  return `${b.adults} Erw. + ${b.kids} ${b.kids === 1 ? "Kind" : "Kinder"}`;
}

export function SeatChips({ b }: { b: { seatBaby: number; seatKind: number; seatBoost: number } }) {
  const seats = (Object.keys(SEAT_LABEL) as (keyof typeof SEAT_LABEL)[]).filter((k) => b[k] > 0);
  if (seats.length === 0) return null;
  return (
    <>
      {seats.map((k) => (
        <span key={k} className="chip warn" title="Bitte bereitstellen">
          {b[k]}× {SEAT_LABEL[k]}
        </span>
      ))}
    </>
  );
}

export function seatsText(s: { seatBaby: number; seatKind: number; seatBoost: number }) {
  return (Object.keys(SEAT_LABEL) as (keyof typeof SEAT_LABEL)[])
    .filter((k) => s[k] > 0)
    .map((k) => `${s[k]}× ${SEAT_LABEL[k]}`)
    .join(", ");
}

export function FlightChip({ row }: { row: TransferRow<TransferBooking> }) {
  const flight = row.dir === "in" ? row.booking.outboundFlight : row.booking.returnFlight;
  if (!flight) return <span className="chip">Keine Flugdaten</span>;
  const live = row.dir === "out" ? row.booking.flightStatus : row.booking.departureStatus;
  const tone = live ? { ok: " ok", amber: " warn", warn: " bad", muted: "" }[live.tone] : "";
  return (
    <span className={`chip${tone}`}>
      <span className="mono">{flight}</span> · {live ? live.text : row.dir === "in" ? "Abflug" : "Rückflug"}
    </span>
  );
}

const SERVICE = { SHUTTLE: "Shuttle", VALET: "Valet" } as const;
const PAY_LABEL = { CASH: "Bar", EC: "EC-Karte", ONLINE: "Online", PARTNER: "Partner" } as const;

export function openOf(b: TransferBooking) {
  return openAmountCents(b);
}

/** "44,10 € Online · bezahlt" / "62,00 € Bar · offen" */
export function PriceMeta({ b }: { b: TransferBooking }) {
  const open = openOf(b);
  return (
    <div className="meta">
      <span className={`price ${open > 0 ? "cash" : "paid"}`}>{formatEuro(b.priceCents)} €</span>
      {b.paymentMethod ? PAY_LABEL[b.paymentMethod] : "–"} · {open > 0 ? `offen ${formatEuro(open)} €` : b.paymentMethod === "PARTNER" && !b.paid ? "über Partner" : "bezahlt"}
    </div>
  );
}

export function Notes({ b }: { b: { customerNote: string | null; internalNote: string | null } }) {
  if (!b.customerNote && !b.internalNote) return null;
  return (
    <div className="notes">
      {b.customerNote && (
        <div className="note cust">
          <b>Kunde:</b>
          <span>{b.customerNote}</span>
        </div>
      )}
      {b.internalNote && (
        <div className="note int">
          <b>Intern:</b>
          <span>{b.internalNote}</span>
        </div>
      )}
    </div>
  );
}

export const timeOf = (d: Date) =>
  new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(d);

export const dayLabel = (d: Date) =>
  new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d);

/** One row of the transfer list (also used for "Als Nächstes" on the dashboard). */
export function TransferRowView({ r, office }: { r: TransferRow<TransferBooking>; office: boolean }) {
    const b = r.booking;
    const name = `${b.customer.firstName} ${b.customer.lastName}`;
    return (
      <div className={`trow${r.done ? " done" : r.late ? " late" : ""}`}>
        <div>
          <span className={`dirdot ${r.dir}`}>{r.dir === "in" ? "↗" : "↘"}</span>
          <div className="time">
            {timeOf(r.at)}
            <small>{r.overdue ? "überfällig" : r.dir === "in" ? "Ankunft" : "Abholung"}</small>
          </div>
        </div>
        <div className="who">
          <span className="n">{office ? <Link href={`/admin/bookings/${b.id}`}>{name}</Link> : name}</span>
          {b.status === "unconfirmed" && <span className="chip warn">unbestätigt</span>}
          <Tel phone={b.customer.phone} />
        </div>
        <div className="c3">
          <span className="plate">{b.plate}</span>
          <div className="meta sub">
            {personsText(b)} · {SERVICE[b.service]}
            {b.space ? ` · Platz ${b.space.label}` : ""}
          </div>
          {(b.seatBaby || b.seatKind || b.seatBoost) > 0 && (
            <div className="chips">
              <SeatChips b={b} />
            </div>
          )}
        </div>
        <div className="c4">
          <FlightChip row={r} />
          <div className="sub">
            <PriceMeta b={b} />
          </div>
        </div>
        <div className="act">
          {r.dir === "in" ? (
            r.done ? (
              <span className="chip ok"><i></i>Eingecheckt</span>
            ) : (
              <Link className="btn sm go" href={`/driver/${b.code}`}>Check-in</Link>
            )
          ) : r.done ? (
            <span className="chip ok"><i></i>Ausgecheckt</span>
          ) : b.transferStatus === "expected" ? (
            <span className="chip bad">Nicht angekommen</span>
          ) : (
            <Link className="btn sm stop" href={`/driver/${b.code}`}>Check-out</Link>
          )}
        </div>
        <Notes b={b} />
      </div>
    );
  }
