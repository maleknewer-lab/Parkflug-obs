import Link from "next/link";
import { greeting } from "@/lib/attendance";
import { allowedBrandIds } from "@/lib/booking/auth";
import { db } from "@/lib/db";
import { plural } from "@/lib/format";
import { canSeeRevenue } from "@/lib/permissions";
import { berlinDateKey } from "@/lib/pricing/dates";
import { formatEuro } from "@/lib/rates/form";
import { requirePath } from "@/lib/session";
import { berlinDayRange, type TransferRow } from "@/lib/transfers";
import { loadTransferDay, type TransferBooking } from "@/lib/transfers/server";
import { openOf, TransferRowView } from "@/components/transfers";
import { RevenueChart } from "@/components/revenue-chart";
import { loadRevenueSeries } from "@/lib/reports/server";

// Übersicht (admin + Büro), as in docs/ui-html/uebersicht.html: today's key figures, "Als Nächstes"
// (open cars, late ones first) and "Hinweise heute". Revenue only for the admin (canSeeRevenue).
// Revenue chart (admin only, PR 5.4) · live landings: Phase 6 · occupancy chart: Phase 7.

export const dynamic = "force-dynamic";

const seats = (rows: TransferRow<TransferBooking>[]) => rows.reduce((s, r) => s + r.booking.seatBaby + r.booking.seatKind + r.booking.seatBoost, 0);
const persons = (rows: TransferRow<TransferBooking>[]) => rows.reduce((s, r) => s + r.booking.adults + r.booking.kids, 0);

export default async function AdminHome() {
  const me = await requirePath("/admin");
  const now = new Date();
  const allowed = await allowedBrandIds(me.id);
  const brandWhere = allowed === "all" ? {} : { brandId: { in: allowed } };
  const [{ arrivals, pickups }, onLot, locations] = await Promise.all([
    loadTransferDay(berlinDayRange(berlinDateKey(now))!, allowed, now),
    db.booking.count({
      where: { ...brandWhere, status: "confirmed", transferStatus: { in: ["arrived_at_lot", "taken_to_airport", "waiting_for_pickup", "back_at_lot"] } },
    }),
    db.location.findMany({ where: allowed === "all" ? {} : { brandId: { in: allowed } }, select: { capacity: true } }),
  ]);
  const series = canSeeRevenue(me.role) ? await loadRevenueSeries(berlinDateKey(now), allowed) : null;
  const capacity = locations.reduce((s, l) => s + l.capacity, 0);
  const revenue = arrivals.filter((r) => r.booking.status === "confirmed").reduce((s, r) => s + r.booking.priceCents, 0);
  const openBookings = new Map([...arrivals, ...pickups].filter((r) => !r.done && r.booking.status === "confirmed").map((r) => [r.booking.id, r.booking]));
  const cashOpen = [...openBookings.values()].filter((b) => b.paymentMethod !== "EC").reduce((s, b) => s + openOf(b), 0);
  const next = [...arrivals, ...pickups]
    .filter((r) => !r.done)
    .sort((a, b) => Number(b.late) - Number(a.late) || a.at.getTime() - b.at.getTime())
    .slice(0, 5);
  const notes = [...new Map([...arrivals, ...pickups].filter((r) => r.booking.customerNote || r.booking.internalNote).map((r) => [r.booking.id, r.booking])).values()];

  return (
    <div className="page">
      <div className="ph">
        <div>
          <h1>{greeting(now)}, {me.name.split(" ")[0]}</h1>
          <p>{new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long" }).format(now)} · Flughafen Düsseldorf</p>
        </div>
        <Link className="btn" href="/admin/transfers">Zur Transferliste</Link>
      </div>

      <div className="kpis">
        {canSeeRevenue(me.role) && (
          <div className="card kpi hero"><span className="l">Umsatz Anreisen heute</span><span className="v num">{formatEuro(revenue)} €</span><span className="s">{arrivals.length} Buchungen</span></div>
        )}
        <div className="card kpi"><span className="l">Ankünfte heute</span><span className="v num">{arrivals.length}</span><span className="s">{arrivals.filter((r) => r.done).length} erledigt · {plural(persons(arrivals), "Person", "Personen")} · {plural(seats(arrivals), "Kindersitz", "Kindersitze")}</span></div>
        <div className="card kpi"><span className="l">Abholungen heute</span><span className="v num">{pickups.length}</span><span className="s">{pickups.filter((r) => r.done).length} erledigt · {plural(persons(pickups), "Person", "Personen")} · {plural(seats(pickups), "Kindersitz", "Kindersitze")}</span></div>
        <div className="card kpi">
          <span className="l">Auf dem Platz</span>
          <span className="v num">{onLot}{capacity > 0 && <span className="muted kpi-of"> / {capacity}</span>}</span>
          <span className="s">{capacity > 0 ? `Auslastung ${Math.round((onLot / capacity) * 100)} %` : "Kapazität nicht eingetragen"}</span>
        </div>
        <div className="card kpi"><span className="l">Bar offen heute</span><span className={`v num${cashOpen > 0 ? " v-red" : ""}`}>{formatEuro(cashOpen)} €</span><span className="s">vom Fahrer zu kassieren</span></div>
      </div>

      {series && <RevenueChart days={series.days} values={series.values} title="Umsatz (Zahlungseingang)" />}

      <div className="cols">
        <div className="card pad">
          <div className="sec-t">Als Nächstes<Link className="btn soft sm" href="/admin/transfers?view=offen">Alle ansehen</Link></div>
          <div className="bleed">
            {next.length ? next.map((r) => <TransferRowView key={`${r.dir}-${r.booking.id}`} r={r} office />) : <div className="empty">Heute ist alles erledigt.</div>}
          </div>
        </div>
        <div className="card pad">
          <div className="sec-t">Hinweise heute</div>
          <div className="grid tight">
            {notes.length === 0 && <span className="meta">Keine Hinweise.</span>}
            {notes.map((b) => (
              <div key={b.id}>
                <div className="meta note-who">
                  <Link className="n" href={`/admin/bookings/${b.id}`}>{b.customer.firstName} {b.customer.lastName}</Link>
                  <span className="mono">{b.plate}</span>
                </div>
                {b.customerNote && <div className="note cust"><b>Kunde:</b><span>{b.customerNote}</span></div>}
                {b.internalNote && <div className="note int"><b>Intern:</b><span>{b.internalNote}</span></div>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
