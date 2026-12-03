import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { allowedBrandIds } from "@/lib/booking/auth";
import { berlinDateKey } from "@/lib/pricing/dates";
import { requirePath } from "@/lib/session";
import {
  berlinDayRange,
  matchesFilters,
  openSummary,
  parseLotFilter,
  parseServiceFilter,
  parseViewFilter,
  shiftDay,
  tileCounts,
  type LotFilter,
  type ServiceFilter,
  type TransferRow,
  type ViewFilter,
} from "@/lib/transfers";
import { loadTransferDay, type TransferBooking } from "@/lib/transfers/server";
import { dayLabel, seatsText, TransferRowView } from "@/components/transfers";

// Transferliste (all staff roles), as in docs/ui-html/transfers.html: day switch, Alle / Offen / Mit Hinweis,
// what to prepare, Service and Stellplatz tiles with counts, then arrivals and pickups with tap-to-call,
// notes and the check-in / check-out button (opens the driver screen of the booking).

export const dynamic = "force-dynamic";

export default async function TransfersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePath("/admin/transfers");
  const [t, tt, ta] = await Promise.all([getTranslations("adminTransfers"), getTranslations("transfers"), getTranslations("admin")]);
  const locale = await getLocale();
  const svcLabel = (s: ServiceFilter) => (s === "alle" ? t("allServices") : ta(`service_${s}`));
  const lotLabel = (l: LotFilter) => (l === "alle" ? t("allLots") : ta(`lot_${l}`));
  const sp = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
  const now = new Date();
  const today = berlinDateKey(now);
  const range0 = berlinDayRange(first(sp.day));
  const day = range0 ? first(sp.day) : today;
  const range = range0 ?? berlinDayRange(today)!;
  const f = { svc: parseServiceFilter(first(sp.svc)), lot: parseLotFilter(first(sp.lot)), view: parseViewFilter(first(sp.view)) };

  const { arrivals, pickups } = await loadTransferDay(range, await allowedBrandIds(me.id), now);
  const all = [...arrivals, ...pickups];
  const counts = tileCounts(all, f);
  const shown = (rows: TransferRow<TransferBooking>[]) => rows.filter((r) => matchesFilters(r, f));
  const arr = shown(arrivals);
  const pick = shown(pickups);
  const sum = openSummary([...arr, ...pick]);
  const seats = seatsText(sum, tt);
  const office = me.role !== "fahrer";

  const href = (p: Partial<{ day: string; svc: ServiceFilter; lot: LotFilter; view: ViewFilter }>) => {
    const q = new URLSearchParams();
    const v = { day, ...f, ...p };
    if (v.day !== today) q.set("day", v.day);
    if (v.svc !== "alle") q.set("svc", v.svc);
    if (v.lot !== "alle") q.set("lot", v.lot);
    if (v.view !== "alle") q.set("view", v.view);
    const s = q.toString();
    return `/admin/transfers${s ? `?${s}` : ""}`;
  };

  const row = (r: TransferRow<TransferBooking>) => <TransferRowView key={`${r.dir}-${r.booking.id}`} r={r} office={office} />;

  const tile = <K extends string>(key: K, label: string, c: { total: number; arrivals: number; pickups: number }, on: boolean, link: string) => (
    <Link key={key} className={`ctile${on ? " on" : ""}`} href={link}>
      <span className="l">{label}</span>
      <span className="n num">{c.total}</span>
      <span className="s">{t("tileCounts", { arrivals: c.arrivals, pickups: c.pickups })}</span>
    </Link>
  );

  return (
    <div className="page">
      <div className="ph">
        <div>
          <h1>{t("title")}</h1>
          <p>{dayLabel(range.start, locale)}</p>
        </div>
        <div className="ph-tools">
          <Link aria-label={t("prevDay")} className="iconbtn" href={href({ day: shiftDay(day, -1) })}>‹</Link>
          <form method="get" className="ph-tools">
            <input aria-label={t("date")} className="inp" name="day" type="date" defaultValue={day} />
            <button className="btn soft sm" type="submit">{ta("show")}</button>
          </form>
          <Link aria-label={t("nextDay")} className="iconbtn" href={href({ day: shiftDay(day, 1) })}>›</Link>
          {day !== today && <Link className="btn soft sm" href={href({ day: today })}>{ta("today")}</Link>}
          <div className="seg">
            {(["alle", "offen", "hinweise"] as const).map((v) => (
              <Link key={v} className={f.view === v ? "on" : ""} href={href({ view: v })}>
                {v === "alle" ? ta("all") : v === "offen" ? t("viewOpen") : t("viewNotes")}
              </Link>
            ))}
          </div>
        </div>
      </div>

      {sum.open > 0 && (
        <div className="banner amber">
          {t("personsOpen", { n: sum.persons })}
          {sum.kids > 0 ? ` ${t("ofWhichKids", { n: sum.kids })}` : ""}
          {seats ? ` · ${t("pleasePrepare", { seats })}` : ""}
        </div>
      )}

      <div className="card pad tiles-card">
        <div>
          <div className="fcap">{t("service")}</div>
          <div className="ctiles">
            {(["alle", "SHUTTLE", "VALET"] as const).map((s) => tile(s, svcLabel(s), counts.service[s], f.svc === s, href({ svc: s })))}
          </div>
        </div>
        <div>
          <div className="fcap">{t("space")}</div>
          <div className="ctiles">
            {(["alle", "GARAGE", "OUTDOOR"] as const).map((l) => tile(l, lotLabel(l), counts.lot[l], f.lot === l, href({ lot: l })))}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="pad head">
          <div className="sec-t flush"><span>{t("arrivals")}</span> <span className="chip">{arr.length}</span></div>
        </div>
        {arr.length ? arr.map(row) : <div className="empty">{t("noArrivals")}</div>}
      </div>

      <div className="card">
        <div className="pad head">
          <div className="sec-t flush"><span>{t("pickups")}</span> <span className="chip">{pick.length}</span></div>
        </div>
        {pick.length ? pick.map(row) : <div className="empty">{t("noPickups")}</div>}
      </div>
    </div>
  );
}
