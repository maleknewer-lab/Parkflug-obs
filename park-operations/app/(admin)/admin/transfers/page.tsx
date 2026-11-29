import Link from "next/link";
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
import { dayLabel, FlightChip, Notes, personsText, PriceMeta, SeatChips, seatsText, Tel, timeOf } from "@/components/transfers";

// Transferliste (all staff roles), as in docs/ui-html/transfers.html: day switch, Alle / Offen / Mit Hinweis,
// what to prepare, Service and Stellplatz tiles with counts, then arrivals and pickups with tap-to-call,
// notes and the check-in / check-out button (opens the driver screen of the booking).

export const dynamic = "force-dynamic";

const SVC_LABEL: Record<ServiceFilter, string> = { alle: "Alle Services", SHUTTLE: "Shuttle", VALET: "Valet" };
const LOT_LABEL: Record<LotFilter, string> = { alle: "Alle Plätze", GARAGE: "Parkhaus", OUTDOOR: "Außenparkplatz" };
const SERVICE = { SHUTTLE: "Shuttle", VALET: "Valet" } as const;

export default async function TransfersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePath("/admin/transfers");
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
  const seats = seatsText(sum);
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

  const row = (r: TransferRow<TransferBooking>) => {
    const b = r.booking;
    const name = `${b.customer.firstName} ${b.customer.lastName}`;
    return (
      <div key={`${r.dir}-${b.id}`} className={`trow${r.done ? " done" : r.late ? " late" : ""}`}>
        <div>
          <span className={`dirdot ${r.dir}`}>{r.dir === "in" ? "↗" : "↘"}</span>
          <div className="time">
            {timeOf(r.at)}
            <small>{r.overdue ? "überfällig" : r.dir === "in" ? "Ankunft" : "Abholung"}</small>
          </div>
        </div>
        <div className="who">
          <span className="n">{office ? <Link href={`/admin/bookings/${b.id}`}>{name}</Link> : name}</span>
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
  };

  const tile = <K extends string>(key: K, label: string, c: { total: number; arrivals: number; pickups: number }, on: boolean, link: string) => (
    <Link key={key} className={`ctile${on ? " on" : ""}`} href={link}>
      <span className="l">{label}</span>
      <span className="n num">{c.total}</span>
      <span className="s">{c.arrivals} An · {c.pickups} Ab</span>
    </Link>
  );

  return (
    <div className="page">
      <div className="ph">
        <div>
          <h1>Transferliste</h1>
          <p>{dayLabel(range.start)}</p>
        </div>
        <div className="ph-tools">
          <Link aria-label="Vorheriger Tag" className="iconbtn" href={href({ day: shiftDay(day, -1) })}>‹</Link>
          <form method="get" className="ph-tools">
            <input aria-label="Datum" className="inp" name="day" type="date" defaultValue={day} />
            <button className="btn soft sm" type="submit">Anzeigen</button>
          </form>
          <Link aria-label="Nächster Tag" className="iconbtn" href={href({ day: shiftDay(day, 1) })}>›</Link>
          {day !== today && <Link className="btn soft sm" href={href({ day: today })}>Heute</Link>}
          <div className="seg">
            {(["alle", "offen", "hinweise"] as const).map((v) => (
              <Link key={v} className={f.view === v ? "on" : ""} href={href({ view: v })}>
                {v === "alle" ? "Alle" : v === "offen" ? "Offen" : "Mit Hinweis"}
              </Link>
            ))}
          </div>
        </div>
      </div>

      {sum.open > 0 && (
        <div className="banner amber">
          {sum.persons} {sum.persons === 1 ? "Person" : "Personen"} offen
          {sum.kids > 0 ? ` (davon ${sum.kids} ${sum.kids === 1 ? "Kind" : "Kinder"})` : ""}
          {seats ? ` · Bitte bereitstellen: ${seats}` : ""}
        </div>
      )}

      <div className="card pad tiles-card">
        <div>
          <div className="fcap">Service</div>
          <div className="ctiles">
            {(["alle", "SHUTTLE", "VALET"] as const).map((s) => tile(s, SVC_LABEL[s], counts.service[s], f.svc === s, href({ svc: s })))}
          </div>
        </div>
        <div>
          <div className="fcap">Stellplatz</div>
          <div className="ctiles">
            {(["alle", "GARAGE", "OUTDOOR"] as const).map((l) => tile(l, LOT_LABEL[l], counts.lot[l], f.lot === l, href({ lot: l })))}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="pad head">
          <div className="sec-t flush"><span>Ankommende Kunden</span> <span className="chip">{arr.length}</span></div>
        </div>
        {arr.length ? arr.map(row) : <div className="empty">Keine Ankünfte.</div>}
      </div>

      <div className="card">
        <div className="pad head">
          <div className="sec-t flush"><span>Abholungen (Rückkehr)</span> <span className="chip">{pick.length}</span></div>
        </div>
        {pick.length ? pick.map(row) : <div className="empty">Keine Abholungen.</div>}
      </div>
    </div>
  );
}
