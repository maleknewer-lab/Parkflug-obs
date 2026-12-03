import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { useTranslations } from "next-intl";
import { notFound } from "next/navigation";
import { checkInAction, checkOutAction, stepAction } from "@/app/actions/transfers";
import { SignaturePad } from "@/components/signature-pad";
import { FlightChip, Notes, personsText, SeatChips, telHref, PhoneIcon } from "@/components/transfers";
import { allowedBrandIds, brandAllowed } from "@/lib/booking/auth";
import { isValidBookingCode, normalizeBookingCode } from "@/lib/booking/code";
import { db } from "@/lib/db";
import { naturalCompare, suggestSpace } from "@/lib/transfers/space";
import { requirePath } from "@/lib/session";
import {
  canCheckIn,
  canCheckOut,
  pickupIsDue,
  nextStep,
  openAmountCents,
  overstayDays,
  overstayFeeCents,
} from "@/lib/transfers";
import { TRANSFER_SELECT, toTransferBooking } from "@/lib/transfers/server";
import { ServerText } from "@/components/server-text";
import { formatAmount, formatDateTime, formatMoney } from "@/lib/i18n";

// Check-in / check-out of one car (all staff roles), as in docs/ui-html/fahrer-checkin.html:
// header with plate, name and a big call button, the booking facts, then the form for the next step.
// Photos of the car come with the next PR (storage still to be decided).

export const dynamic = "force-dynamic";

function PayChoice() {
  const t = useTranslations("driver");
  const tt = useTranslations("transfers");
  return (
    <div className="seg wide" role="radiogroup" aria-label={t("payMethod")}>
      <label><input type="radio" name="method" value="CASH" defaultChecked /> <span>{tt("pay.CASH")}</span></label>
      <label><input type="radio" name="method" value="EC" /> <span>{tt("pay.EC")}</span></label>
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
  const locale = await getLocale();
  const me = await requirePath("/driver");
  const [t, tt, ta] = await Promise.all([getTranslations("driver"), getTranslations("transfers"), getTranslations("admin")]);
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
        <Link className="btn soft sm drv-back" href="/driver">‹ {t("backToList")}</Link>

        {saved && <div className="banner" role="status">✓ <ServerText text={saved} /></div>}
        {error && <div className="banner warn" role="alert"><ServerText text={error} /></div>}
        {b.status !== "confirmed" && (
          <div className="banner warn">{b.status === "cancelled" ? t("bookingCancelled") : t("bookingUnconfirmed")}</div>
        )}

        <div className="card pad ckhead">
          <div className="meta">
            {inMode ? tt("checkIn") : outMode ? tt("checkOut") : ta(`transfer_${b.transferStatus}`)} · <span className="mono">{b.code}</span>
          </div>
          <span className="plate big">{b.plate}</span>
          <div className="name">{b.customer.firstName} {b.customer.lastName}</div>
          {b.customer.phone && (
            <a className="btn go lg" href={telHref(b.customer.phone)}>
              <PhoneIcon /> {b.customer.phone} · {t("callNow")}
            </a>
          )}
          <div className="chips">
            <FlightChip row={{ dir: inMode ? "in" : "out", at: b.arrivalAt, booking: b, done: false, late: false, overdue: false }} />
            <SeatChips b={b} />
          </div>
        </div>

        <div className="card pad">
          <dl className="kv">
            <dt>{t("persons")}</dt><dd>{personsText(b, tt)}</dd>
            <dt>{t("rate")}</dt><dd>{ta(`service_${b.service}`)} · {ta(`lot_${b.lotType}`)}</dd>
            {b.vehicle && (<><dt>{t("vehicle")}</dt><dd>{b.vehicle}</dd></>)}
            <dt>{t("arrival")}</dt><dd className="mono">{formatDateTime(b.arrivalAt, locale)}</dd>
            <dt>{t("return")}</dt><dd className="mono">{formatDateTime(b.departureAt, locale)}</dd>
            <dt>{t("payment")}</dt>
            <dd>{b.paymentMethod ? tt(`pay.${b.paymentMethod}`) : "–"} · {open > 0 ? tt("openAmount", { amount: formatAmount(open, locale) }) : tt("paid")}</dd>
            {b.space && (<><dt>{t("space")}</dt><dd className="mono">{b.space.label}</dd></>)}
            {b.handover && (
              <>
                <dt>{tt("checkedIn")}</dt>
                <dd>{formatDateTime(b.handover.createdAt, locale)} · {b.handover.createdBy.name}{b.handover.mileage !== null ? ` · ${b.handover.mileage} km` : ""}</dd>
              </>
            )}
            {b.pickupDriver && (<><dt>{t("checkedOutBy")}</dt><dd>{b.pickupDriver.name}</dd></>)}
          </dl>
        </div>
        <Notes b={b} />

        {inMode && (
          <form action={checkInAction} className="card pad grid">
            <input type="hidden" name="id" value={b.id} />
            <div className="g2">
              <label className="field">
                {t("space")}
                <input className="inp mono" name="space" list="spaces" placeholder={t("spacePlaceholder")} defaultValue={suggested ?? ""} autoCapitalize="characters" autoComplete="off" />
                <datalist id="spaces">{freeSpaces.map((s) => <option key={s.label} value={s.label} />)}</datalist>
                {suggested && <span className="meta">{t("spaceSuggestion", { space: suggested })}</span>}
              </label>
              <label className="field">
                {t("mileage")}
                <input className="inp mono" name="mileage" inputMode="numeric" placeholder="48210" />
              </label>
            </div>
            <label className="field">
              {t("vehicleNote")}
              <input className="inp" name="note" maxLength={300} placeholder={t("vehicleNotePlaceholder")} />
            </label>
            <SignaturePad name="signature" />
            {open > 0 && b.paymentMethod !== "ONLINE" && (
              <>
                <label className="check">
                  <input type="checkbox" name="collect" />
                  <span>{t("paymentReceivedNow")}</span>
                  <span className="r">{formatMoney(open, locale)}</span>
                </label>
                <PayChoice />
              </>
            )}
            <div className="sticky-act"><button className="btn lg go" type="submit">{t("finishCheckIn")}</button></div>
          </form>
        )}

        {next && (
          <form action={stepAction} className="card pad grid">
            <input type="hidden" name="id" value={b.id} />
            <input type="hidden" name="from" value={b.transferStatus} />
            <div className="meta">{t("status", { status: ta(`transfer_${b.transferStatus}`) })}</div>
            <button className="btn soft" type="submit">{t("nextStep", { step: ta(`transfer_${next}`) })}</button>
          </form>
        )}

        {outMode && !pickupDue && (
          <div className="card pad meta">{t("checkOutFrom", { date: formatDateTime(b.pickupAt, locale), waiting: ta("transfer_waiting_for_pickup") })}</div>
        )}
        {outMode && pickupDue && (
          <form action={checkOutAction} className="card pad grid">
            <input type="hidden" name="id" value={b.id} />
            {days > 0 && fee > 0 && (
              <label className="check">
                <input type="checkbox" name="overstay" defaultChecked />
                <span>{t("latePickup", { days, fee: formatAmount(fee / days, locale) })}</span>
                <span className="r">+{formatMoney(fee, locale)}</span>
              </label>
            )}
            {open > 0 || (days > 0 && fee > 0) ? (
              <>
                <div className="meta">
                  {t("toCollect", { amount: formatAmount(open, locale) })}{days > 0 && fee > 0 ? ` ${t("withLatePickup", { amount: formatAmount(open + fee, locale) })}` : ""}
                </div>
                <PayChoice />
                <label className="check">
                  <input type="checkbox" name="received" />
                  <span>{t("amountReceived")}</span>
                </label>
              </>
            ) : (
              <div className="meta">{t("allPaid")}</div>
            )}
            <div className="sticky-act"><button className="btn lg stop" type="submit">{t("finishCheckOut")}</button></div>
          </form>
        )}

        {b.transferStatus === "departed" && <div className="banner">{t("departed")}</div>}
      </div>
    </div>
  );
}
