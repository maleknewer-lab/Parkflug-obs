import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { allowedBrandIds } from "@/lib/booking/auth";
import { isValidBookingCode, normalizeBookingCode } from "@/lib/booking/code";
import { bookingCodeFromScan } from "@/lib/notifications/rules";
import { QrScanButton } from "@/components/qr-scan";
import { berlinDateKey } from "@/lib/pricing/dates";
import { requirePath } from "@/lib/session";
import { berlinDayRange, parseLotFilter, type LotFilter, type TransferRow } from "@/lib/transfers";
import { loadTransferDay, type TransferBooking } from "@/lib/transfers/server";
import { FlightChip, Notes, openOf, personsText, SeatChips, Tel, timeOf } from "@/components/transfers";
import { ServerText } from "@/components/server-text";
import { formatAmount, intlLocale } from "@/lib/i18n";

// Fahrer-App (all staff roles), phone first, as in docs/ui-html/fahrer.html: today's arrivals / pickups
// with open counts, lot filter, code entry, cash to collect today, one card per car. A card opens the
// check-in / check-out screen (/driver/<code>).

export const dynamic = "force-dynamic";

const LOTS: LotFilter[] = ["alle", "GARAGE", "OUTDOOR"];

export default async function DriverHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const locale = await getLocale();
  const me = await requirePath("/driver");
  const [t, tt, ta] = await Promise.all([getTranslations("driver"), getTranslations("transfers"), getTranslations("admin")]);
  const sp = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

  const rawCode = first(sp.code);
  let codeError = "";
  if (rawCode) {
    // typed code, or the manage link a hand scanner / the camera read from the QR code
    const code = bookingCodeFromScan(rawCode.slice(0, 200)) ?? normalizeBookingCode(rawCode.slice(0, 30));
    if (isValidBookingCode(code)) redirect(`/driver/${code}`);
    codeError = t("invalidCode");
  }

  const dir = first(sp.d) === "out" ? "out" : "in";
  const lot = parseLotFilter(first(sp.lot));
  const now = new Date();
  const { arrivals, pickups } = await loadTransferDay(berlinDayRange(berlinDateKey(now))!, await allowedBrandIds(me.id), now);

  const inLot = (r: TransferRow<TransferBooking>) => lot === "alle" || r.booking.lotType === lot;
  const rows = (dir === "in" ? arrivals : pickups).filter(inLot);
  const lotCount = (l: LotFilter) => (dir === "in" ? arrivals : pickups).filter((r) => l === "alle" || r.booking.lotType === l).length;
  const openIn = arrivals.filter((r) => inLot(r) && !r.done).length;
  const openOut = pickups.filter((r) => inLot(r) && !r.done).length;
  // Cash still to collect today; a car arriving AND leaving today is counted once
  const openBookings = new Map([...arrivals, ...pickups].filter((r) => !r.done).map((r) => [r.booking.id, r.booking]));
  const cashDue = [...openBookings.values()].filter((b) => b.paymentMethod !== "EC").reduce((s, b) => s + openOf(b), 0);
  const href = (p: { d?: string; lot?: LotFilter }) => {
    const q = new URLSearchParams();
    if ((p.d ?? dir) === "out") q.set("d", "out");
    const l = p.lot ?? lot;
    if (l !== "alle") q.set("lot", l);
    const s = q.toString();
    return `/driver${s ? `?${s}` : ""}`;
  };

  const errorMsg = codeError || first(sp.error);

  return (
    <div className="page">
      <div className="drv">
        <div className="ph">
          <div>
            <h1>{t("hello", { name: me.name.split(" ")[0] })}</h1>
            <p>{new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long" }).format(now)}</p>
          </div>
        </div>

        <div className="drv-tools">
          <div className="seg wide">
            <Link className={dir === "in" ? "on" : ""} href={href({ d: "in" })}>{t("arrivalOpen", { n: openIn })}</Link>
            <Link className={dir === "out" ? "on" : ""} href={href({ d: "out" })}>{t("pickupOpen", { n: openOut })}</Link>
          </div>
          <div className="seg wide">
            {LOTS.map((l) => (
              <Link key={l} className={lot === l ? "on" : ""} href={href({ lot: l })}>
                {l === "alle" ? ta("all") : ta(`lot_${l}`)} · {lotCount(l)}
              </Link>
            ))}
          </div>
          <form method="get" className="scanrow">
            <input aria-label={t("codeLabel")} className="inp mono" name="code" placeholder={t("codePlaceholder")} autoCapitalize="characters" autoComplete="off" />
            <button className="btn" type="submit">{t("open")}</button>
            <QrScanButton />
          </form>
        </div>

        {errorMsg && <div className="banner warn" role="alert"><ServerText text={errorMsg} /></div>}
        {cashDue > 0 && <div className="banner warn">{t("cashDue", { amount: formatAmount(cashDue, locale) })}</div>}

        <div className="jobs">
          {rows.length === 0 && <div className="card empty">{dir === "in" ? t("noArrivals") : t("noPickups")}</div>}
          {rows.map((r) => {
            const b = r.booking;
            return (
              <div key={b.id} className={`card job${r.done ? " done" : r.late ? " late" : ""}`}>
                <div className="r1">
                  <span className="t">{timeOf(r.at)}</span>
                  {b.status === "unconfirmed" ? (
                    <span className="chip warn">{tt("unconfirmed")}</span>
                  ) : r.done ? (
                    <span className="chip ok"><i></i>{t("done")}</span>
                  ) : r.overdue ? (
                    <span className="chip bad">{tt("overdue")}</span>
                  ) : r.late ? (
                    <span className="chip bad">{t("late")}</span>
                  ) : (
                    <span className="chip info">{r.dir === "in" ? tt("checkIn") : tt("checkOut")}</span>
                  )}
                </div>
                <div className="r2">
                  <span className="plate big job-plate">{b.plate}</span>
                  <span className="meta">
                    {personsText(b, tt)} · {ta(`service_${b.service}`)}
                    {b.space ? ` · ${b.space.label}` : ""}
                  </span>
                </div>
                {(b.seatBaby || b.seatKind || b.seatBoost) > 0 && (
                  <div className="r2">
                    <SeatChips b={b} />
                  </div>
                )}
                <div className="who-n">{b.customer.firstName} {b.customer.lastName}</div>
                <div className="r2">
                  <Tel phone={b.customer.phone} className="callbtn" />
                  <FlightChip row={r} />
                </div>
                <div className="r2">
                  <span className="chip">{openOf(b) > 0 ? tt("openAmount", { amount: formatAmount(openOf(b), locale) }) : tt("paid")}</span>
                  <Link className={`btn sm ${r.done ? "soft" : r.dir === "in" ? "go" : "stop"}`} href={`/driver/${b.code}`}>
                    {r.done ? t("view") : `${r.dir === "in" ? tt("checkIn") : tt("checkOut")} ›`}
                  </Link>
                </div>
                <Notes b={b} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
