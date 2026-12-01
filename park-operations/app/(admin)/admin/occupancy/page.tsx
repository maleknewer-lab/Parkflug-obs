import Link from "next/link";
import { createBlockedPeriodAction, deleteBlockedPeriodAction, updateCapacityAction } from "@/app/actions/occupancy";
import { Message } from "../rates/ui";
import { allowedBrandIds, requireOffice } from "@/lib/booking/auth";
import { withContact } from "@/lib/booking/contact";
import { db } from "@/lib/db";
import { dailyOccupancy, occupancyPct } from "@/lib/occupancy";
import { berlinDateKey } from "@/lib/pricing/dates";
import { dateColumnKey, formatBerlin } from "@/lib/pricing";
import { TRANSFER_LABEL } from "@/lib/transfers";
import { berlinDayRange, shiftDay } from "@/lib/transfers/day";

// Belegung (admin + Büro), like docs/ui-html/belegung.html: occupancy of the next 30 days against the
// lots' capacity, and the cars that are on the lot right now (place, pickup, status).
export const dynamic = "force-dynamic";

const ON_LOT = ["arrived_at_lot", "taken_to_airport", "waiting_for_pickup", "back_at_lot"] as const;
const dayLabel = (k: string) => `${k.slice(8, 10)}.${k.slice(5, 7)}.`;

export default async function OccupancyPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const sp = await searchParams;
  const me = await requireOffice();
  const allowed = await allowedBrandIds(me.id);
  const brandWhere = allowed === "all" ? {} : { brandId: { in: allowed } };
  const now = new Date();
  const today = berlinDateKey(now);
  const days = Array.from({ length: 30 }, (_, i) => shiftDay(today, i));
  const end = berlinDayRange(days[29])!.end;

  const [stays, onLot, locations, blocks, brands] = await Promise.all([
    db.booking.findMany({
      where: { ...brandWhere, status: "confirmed", transferStatus: { not: "departed" }, arrivalAt: { lt: end }, departureAt: { gte: berlinDayRange(today)!.start } },
      select: { arrivalAt: true, departureAt: true },
      take: 5000,
    }),
    db.booking.findMany({
      where: { ...brandWhere, status: "confirmed", transferStatus: { in: [...ON_LOT] } },
      orderBy: { departureAt: "asc" },
      take: 500,
      select: {
        id: true, code: true, plate: true, vehicle: true, departureAt: true, transferStatus: true,
        contactFirstName: true, contactLastName: true, contactPhone: true,
        customer: { select: { firstName: true, lastName: true, phone: true } },
        space: { select: { label: true } },
      },
    }),
    db.location.findMany({ where: brandWhere, select: { id: true, name: true, capacity: true, brandId: true, brand: { select: { name: true } } }, orderBy: { name: "asc" } }),
    db.blockedPeriod.findMany({
      where: { ...brandWhere, endDate: { gte: new Date(`${today}T00:00:00Z`) } },
      include: { brand: { select: { name: true } }, location: { select: { name: true } } },
      orderBy: { startDate: "asc" },
    }),
    db.brand.findMany({ where: allowed === "all" ? {} : { id: { in: allowed } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const de = (d: Date) => dateColumnKey(d).split("-").reverse().join(".");
  const capacity = locations.reduce((s, l) => s + l.capacity, 0);
  const occ = dailyOccupancy(stays, days);
  const max = Math.max(capacity, ...occ.values(), 1);
  const W = 30 * 24;
  const H = 140;

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <h1>Belegung</h1>
          <p>{onLot.length} {onLot.length === 1 ? "Fahrzeug" : "Fahrzeuge"} auf dem Platz · {capacity > 0 ? `${capacity} Stellplätze` : "Kapazität nicht hinterlegt"}</p>
        </div>
      </div>

      <Message saved={sp.saved} error={sp.error} />

      <section className="card pad ui-stack" style={{ gap: 8 }}>
        <div className="ui-sec-t">Auslastung 30 Tage</div>
        <div className="occ-chart">
          <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label="Auslastung der nächsten 30 Tage" preserveAspectRatio="none">
            {capacity > 0 && <line className="occ-cap" x1={0} x2={W} y1={H - (capacity / max) * H} y2={H - (capacity / max) * H} />}
            {days.map((k, i) => {
              const n = occ.get(k) ?? 0;
              const h = (n / max) * H;
              const pct = occupancyPct(n, capacity);
              return (
                <g key={k}>
                  <rect className={`occ-bar${pct >= 95 ? " full" : pct >= 85 ? " high" : ""}`} x={i * 24 + 3} y={H - h} width={18} height={h} rx={3}>
                    <title>{`${dayLabel(k)}: ${n} Fahrzeuge${capacity ? ` (${pct} %)` : ""}`}</title>
                  </rect>
                  {i % 5 === 0 && <text className="occ-lbl" x={i * 24 + 12} y={H + 14}>{dayLabel(k)}</text>}
                </g>
              );
            })}
          </svg>
        </div>
        <details className="ui-details">
          <summary>Werte als Tabelle</summary>
          <div className="ui-stack" style={{ paddingTop: 8, gap: 2 }}>
            {days.map((k) => (
              <div key={k} className="ui-kv"><span className="ui-mono">{dayLabel(k)}</span><span>{occ.get(k) ?? 0}{capacity ? ` · ${occupancyPct(occ.get(k) ?? 0, capacity)} %` : ""}</span></div>
            ))}
          </div>
        </details>
        {capacity === 0 && <span className="ui-meta">Für die Prozentwerte die Kapazität der Parkplätze hinterlegen.</span>}
        {me.role === "admin" && (
          <details className="ui-details">
            <summary>Stellplätze je Parkplatz</summary>
            <div className="ui-stack" style={{ paddingTop: 8 }}>
              {locations.map((l) => (
                <form key={l.id} action={updateCapacityAction} className="ui-kv">
                  <input type="hidden" name="id" value={l.id} />
                  <span>{l.brand.name} · {l.name}</span>
                  <span style={{ display: "flex", gap: 8 }}>
                    <input className="ui-inp ui-mono" name="capacity" defaultValue={l.capacity} inputMode="numeric" style={{ width: 110 }} aria-label={`Stellplätze ${l.name}`} />
                    <button className="btn soft sm" type="submit">Speichern</button>
                  </span>
                </form>
              ))}
            </div>
          </details>
        )}
      </section>

      <section className="card pad ui-stack">
        <div className="ui-sec-t" style={{ marginBottom: 0 }}>Gesperrte Tage</div>
        <span className="ui-meta">An diesen Tagen ist online keine Anreise und keine Rückkehr buchbar (Parken über diese Tage geht). Mitarbeiter können trotzdem buchen. Ist ein Parkplatz voll (Stellplätze oben), wird online ebenfalls nicht mehr gebucht.</span>
        {blocks.length === 0 && <span className="ui-meta">Keine gesperrten Tage.</span>}
        {blocks.map((b) => (
          <form key={b.id} action={deleteBlockedPeriodAction} className="ui-kv">
            <input type="hidden" name="id" value={b.id} />
            <span>
              <b className="ui-mono">{b.startDate.getTime() === b.endDate.getTime() ? de(b.startDate) : `${de(b.startDate)} – ${de(b.endDate)}`}</b>
              {" · "}{b.brand.name}{b.location ? ` · ${b.location.name}` : " · alle Parkplätze"}{b.reason ? ` · ${b.reason}` : ""}
            </span>
            {me.role === "admin" && <button className="btn soft sm" type="submit">Aufheben</button>}
          </form>
        ))}
        {me.role === "admin" && (
          <form action={createBlockedPeriodAction} className="ui-kgrid">
            <label className="ui-field"><span>Marke</span>
              <select className="ui-inp" name="brandId" required>{brands.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            </label>
            <label className="ui-field"><span>Parkplatz</span>
              <select className="ui-inp" name="locationId" defaultValue="">
                <option value="">Alle Parkplätze der Marke</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.brand.name} · {l.name}</option>)}
              </select>
            </label>
            <label className="ui-field"><span>Von</span><input className="ui-inp" type="date" name="from" required /></label>
            <label className="ui-field"><span>Bis (leer = ein Tag)</span><input className="ui-inp" type="date" name="to" /></label>
            <label className="ui-field"><span>Grund (optional)</span><input className="ui-inp" name="reason" maxLength={80} placeholder="z. B. Betriebsferien" /></label>
            <div><button className="btn" type="submit">Tage sperren</button></div>
          </form>
        )}
      </section>

      <div className="card ui-scroll">
        <table className="ui-tbl">
          <thead><tr><th>Fahrzeug</th><th>Kunde</th><th>Platz</th><th>Abholung</th><th>Status</th></tr></thead>
          <tbody>
            {onLot.length === 0 && <tr><td colSpan={5} className="ui-meta" style={{ padding: 18 }}>Zurzeit kein Fahrzeug auf dem Platz.</td></tr>}
            {onLot.map(withContact).map((b) => (
              <tr key={b.id}>
                <td><span className="ui-plate">{b.plate}</span>{b.vehicle && <div className="ui-meta">{b.vehicle}</div>}</td>
                <td>
                  <Link href={`/admin/bookings/${b.id}`}><b>{b.customer.firstName} {b.customer.lastName}</b></Link>
                  {b.customer.phone && <div><a href={`tel:${b.customer.phone}`}>{b.customer.phone}</a></div>}
                </td>
                <td className="ui-mono">{b.space?.label ?? "—"}</td>
                <td className="ui-mono">{formatBerlin(b.departureAt)}{b.departureAt < now ? <> <span className="ui-chip warn">überfällig</span></> : null}</td>
                <td><span className="ui-chip info">{TRANSFER_LABEL[b.transferStatus]}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
