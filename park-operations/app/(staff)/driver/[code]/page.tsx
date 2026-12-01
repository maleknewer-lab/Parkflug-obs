import Link from "next/link";
import { notFound } from "next/navigation";
import { checkInAction, checkOutAction, stepAction } from "@/app/actions/transfers";
import { SignaturePad } from "@/components/signature-pad";
import { FlightChip, Notes, personsText, SeatChips, telHref, PhoneIcon } from "@/components/transfers";
import { allowedBrandIds, brandAllowed } from "@/lib/booking/auth";
import { isValidBookingCode, normalizeBookingCode } from "@/lib/booking/code";
import { db } from "@/lib/db";
import { naturalCompare, suggestSpace } from "@/lib/transfers/space";
import { formatBerlin } from "@/lib/pricing";
import { formatEuro } from "@/lib/rates/form";
import { requirePath } from "@/lib/session";
import {
  canCheckIn,
  canCheckOut,
  pickupIsDue,
  nextStep,
  openAmountCents,
  overstayDays,
  overstayFeeCents,
  TRANSFER_LABEL,
} from "@/lib/transfers";
import { TRANSFER_SELECT, toTransferBooking } from "@/lib/transfers/server";

// Check-in / check-out of one car (all staff roles), as in docs/ui-html/fahrer-checkin.html:
// header with plate, name and a big call button, the booking facts, then the form for the next step.
// Photos of the car come with the next PR (storage still to be decided).

export const dynamic = "force-dynamic";

const SERVICE = { SHUTTLE: "Shuttle", VALET: "Valet" } as const;
const LOT = { GARAGE: "Parkhaus", OUTDOOR: "Außenparkplatz" } as const;
const PAY = { CASH: "Bar", EC: "EC-Karte", ONLINE: "Online", PARTNER: "Partner" } as const;

function PayChoice() {
  return (
    <div className="seg wide" role="radiogroup" aria-label="Zahlungsart">
      <label><input type="radio" name="method" value="CASH" defaultChecked /> <span>Bar</span></label>
      <label><input type="radio" name="method" value="EC" /> <span>EC-Karte</span></label>
    </div>
  );
}

export default async function DriverJobPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requirePath("/driver");
  const code = normalizeBookingCode((await params).code);
  if (!isValidBookingCode(code)) notFound();
  const sp = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

  const raw = await db.booking.findUnique({
    where: { code },
    select: {
      ...TRANSFER_SELECT,
      brandId: true,
      brand: { select: { overstayFeeGarageCents: true, overstayFeeOutdoorCents: true } },
      handover: { select: { mileage: true, createdAt: true, createdBy: { select: { name: true } } } },
      pickupDriver: { select: { name: true } },
      rate: { select: { name: true, service: true, lotType: true, locationId: true } },
    },
  });
  if (!raw || !brandAllowed(await allowedBrandIds(me.id), raw.brandId)) notFound();
  const b = { ...toTransferBooking(raw), brand: raw.brand, handover: raw.handover, pickupDriver: raw.pickupDriver };
  const [spaces, takenRows, lot] = await Promise.all([
    db.parkingSpace.findMany({ where: { locationId: raw.rate.locationId }, select: { label: true }, orderBy: { label: "asc" }, take: 2000 }),
    // Spaces taken right now: a car of this lot stands on them (checked in, not departed)
    db.booking.findMany({
      where: { rate: { locationId: raw.rate.locationId }, status: "confirmed", transferStatus: { in: ["arrived_at_lot", "taken_to_airport", "waiting_for_pickup", "back_at_lot"] }, spaceId: { not: null } },
      select: { space: { select: { label: true } } },
    }),
    db.location.findUnique({ where: { id: raw.rate.locationId }, select: { capacity: true } }),
  ]);
  const suggested = suggestSpace(lot?.capacity ?? 0, takenRows.map((r) => r.space?.label ?? ""), spaces.map((x) => x.label));
  const takenSet = new Set(takenRows.map((r) => r.space?.label));
  const freeSpaces = spaces.filter((x) => !takenSet.has(x.label)).sort((x, y) => naturalCompare(x.label, y.label));

  const open = openAmountCents(b);
  const now = new Date();
  const days = overstayDays(b.departureAt, now);
  const fee = overstayFeeCents(days, b.lotType, b.brand);
  const next = nextStep(b);
  const inMode = canCheckIn(b);
  const outMode = canCheckOut(b);
  // Check-out only once the pickup is due (pickup day reached, or the customer is back / waiting);
  // before that it sits folded away for an early return, so it is not pressed by mistake after check-in.
  const pickupDue = pickupIsDue(b, now);
  const saved = first(sp.saved);
  const error = first(sp.error);

  return (
    <div className="page">
      <div className="drv narrow">
        <Link className="btn soft sm drv-back" href="/driver">‹ Zurück zur Liste</Link>

        {saved && <div className="banner" role="status">✓ {saved}</div>}
        {error && <div className="banner warn" role="alert">{error}</div>}
        {b.status !== "confirmed" && (
          <div className="banner warn">Diese Buchung ist {b.status === "cancelled" ? "storniert" : "noch nicht bestätigt (Zahlung offen)"}.</div>
        )}

        <div className="card pad ckhead">
          <div className="meta">
            {inMode ? "Check-in" : outMode ? "Check-out" : TRANSFER_LABEL[b.transferStatus]} · <span className="mono">{b.code}</span>
          </div>
          <span className="plate big">{b.plate}</span>
          <div className="name">{b.customer.firstName} {b.customer.lastName}</div>
          {b.customer.phone && (
            <a className="btn go lg" href={telHref(b.customer.phone)}>
              <PhoneIcon /> {b.customer.phone} · Jetzt anrufen
            </a>
          )}
          <div className="chips">
            <FlightChip row={{ dir: inMode ? "in" : "out", at: b.arrivalAt, booking: b, done: false, late: false, overdue: false }} />
            <SeatChips b={b} />
          </div>
        </div>

        <div className="card pad">
          <dl className="kv">
            <dt>Personen</dt><dd>{personsText(b)}</dd>
            <dt>Tarif</dt><dd>{SERVICE[b.service]} · {LOT[b.lotType]}</dd>
            {b.vehicle && (<><dt>Fahrzeug</dt><dd>{b.vehicle}</dd></>)}
            <dt>Anreise</dt><dd className="mono">{formatBerlin(b.arrivalAt)}</dd>
            <dt>Rückkehr</dt><dd className="mono">{formatBerlin(b.departureAt)}</dd>
            <dt>Zahlung</dt>
            <dd>{b.paymentMethod ? PAY[b.paymentMethod] : "–"} · {open > 0 ? `offen ${formatEuro(open)} €` : "bezahlt"}</dd>
            {b.space && (<><dt>Stellplatz</dt><dd className="mono">{b.space.label}</dd></>)}
            {b.handover && (
              <>
                <dt>Eingecheckt</dt>
                <dd>{formatBerlin(b.handover.createdAt)} · {b.handover.createdBy.name}{b.handover.mileage !== null ? ` · ${b.handover.mileage} km` : ""}</dd>
              </>
            )}
            {b.pickupDriver && (<><dt>Ausgecheckt von</dt><dd>{b.pickupDriver.name}</dd></>)}
          </dl>
        </div>
        <Notes b={b} />

        {inMode && (
          <form action={checkInAction} className="card pad grid">
            <input type="hidden" name="id" value={b.id} />
            <div className="g2">
              <label className="field">
                Stellplatz
                <input className="inp mono" name="space" list="spaces" placeholder="z. B. P3-48" defaultValue={suggested ?? ""} autoCapitalize="characters" autoComplete="off" />
                <datalist id="spaces">{freeSpaces.map((s) => <option key={s.label} value={s.label} />)}</datalist>
                {suggested && <span className="meta">Vorschlag: freier Platz {suggested} (änderbar)</span>}
              </label>
              <label className="field">
                Kilometerstand
                <input className="inp mono" name="mileage" inputMode="numeric" placeholder="48210" />
              </label>
            </div>
            <label className="field">
              Interne Notiz zum Fahrzeug
              <input className="inp" name="note" maxLength={300} placeholder="z. B. Delle Tür hinten rechts" />
            </label>
            <SignaturePad name="signature" />
            {open > 0 && b.paymentMethod !== "ONLINE" && (
              <>
                <label className="check">
                  <input type="checkbox" name="collect" />
                  <span>Zahlung jetzt erhalten</span>
                  <span className="r">{formatEuro(open)} €</span>
                </label>
                <PayChoice />
              </>
            )}
            <div className="sticky-act"><button className="btn lg go" type="submit">Check-in abschließen</button></div>
          </form>
        )}

        {next && (
          <form action={stepAction} className="card pad grid">
            <input type="hidden" name="id" value={b.id} />
            <input type="hidden" name="from" value={b.transferStatus} />
            <div className="meta">Status: {TRANSFER_LABEL[b.transferStatus]}</div>
            <button className="btn soft" type="submit">Weiter: {TRANSFER_LABEL[next]}</button>
          </form>
        )}

        {outMode && !pickupDue && (
          <div className="card pad meta">Check-out ab dem Abholtag ({formatBerlin(b.pickupAt)}). Kommt der Kunde früher zurück: zuerst „Wartet auf Rückkehr“ wählen.</div>
        )}
        {outMode && pickupDue && (
          <form action={checkOutAction} className="card pad grid">
            <input type="hidden" name="id" value={b.id} />
            {days > 0 && fee > 0 && (
              <label className="check">
                <input type="checkbox" name="overstay" defaultChecked />
                <span>Spätabholung: {days} {days === 1 ? "Tag" : "Tage"} × {formatEuro(fee / days)} €</span>
                <span className="r">+{formatEuro(fee)} €</span>
              </label>
            )}
            {open > 0 || (days > 0 && fee > 0) ? (
              <>
                <div className="meta">
                  Zu kassieren: {formatEuro(open)} €{days > 0 && fee > 0 ? ` (mit Spätabholung ${formatEuro(open + fee)} €)` : ""}
                </div>
                <PayChoice />
                <label className="check">
                  <input type="checkbox" name="received" />
                  <span>Betrag erhalten</span>
                </label>
              </>
            ) : (
              <div className="meta">Alles bezahlt – nichts zu kassieren.</div>
            )}
            <div className="sticky-act"><button className="btn lg stop" type="submit">Check-out abschließen</button></div>
          </form>
        )}

        {b.transferStatus === "departed" && <div className="banner">Fahrzeug ist ausgecheckt.</div>}
      </div>
    </div>
  );
}
