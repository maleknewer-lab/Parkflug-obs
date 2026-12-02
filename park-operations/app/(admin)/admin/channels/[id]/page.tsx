import Link from "next/link";
import { notFound } from "next/navigation";
import { allowedBrandIds } from "@/lib/booking/auth";
import { formatPercentBp } from "@/lib/channels";
import { loadStatement } from "@/lib/channels/server";
import { currentMonth, monthLabel, recentMonths } from "@/lib/invoices/list";
import { formatBerlin } from "@/lib/pricing/dates";
import { formatEuro } from "@/lib/rates/form";
import { requireRole } from "@/lib/session";

// Monthly statement of one channel (admin only): bookings by arrival day (Berlin) with gross, commission and
// net, to check the portal's invoice. Cancelled bookings are listed but not counted. CSV via the API route.
export const dynamic = "force-dynamic";

const STATUS: Record<string, [string, string]> = {
  confirmed: ["bestätigt", "ok"],
  unconfirmed: ["unbestätigt", "amber"],
  cancelled: ["storniert", "warn"],
};

export default async function ChannelStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ month?: string }>;
}) {
  const me = await requireRole("admin");
  const { id } = await params;
  const sp = await searchParams;
  const now = currentMonth(new Date());
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month ?? "") ? sp.month! : now;
  const data = await loadStatement(id, month, await allowedBrandIds(me.id));
  if (!data) notFound();
  const { channel, statement: s } = data;

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <Link href={`/admin/channels?brand=${channel.brandId}`} className="ui-back">← Kanäle</Link>
          <h1>Abrechnung {channel.name}</h1>
          <p>{channel.brand.name} · {monthLabel(month)} · nach Anreisetag · Provision {formatPercentBp(channel.commissionBp)} % (oder pro Buchung eingetragen)</p>
        </div>
        <a className="btn" href={`/api/channels/${channel.id}/statement?month=${month}`}>CSV herunterladen</a>
      </div>

      <form method="get" className="ui-bar">
        <select className="ui-inp" name="month" defaultValue={month} aria-label="Monat" style={{ width: "auto" }}>
          {recentMonths(now, 24).map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
        <button className="btn soft" type="submit">Anzeigen</button>
      </form>

      <div className="kpis">
        <div className="card kpi hero">
          <span className="l">Brutto (Portalpreise)</span>
          <span className="v num">{formatEuro(s.grossCents)} €</span>
          <span className="s">{s.bookings} {s.bookings === 1 ? "Buchung" : "Buchungen"}{s.cancelled ? ` · ${s.cancelled} storniert (nicht gezählt)` : ""}</span>
        </div>
        <div className="card kpi">
          <span className="l">Provision</span>
          <span className="v num">{formatEuro(s.commissionCents)} €</span>
          <span className="s">behält das Portal</span>
        </div>
        <div className="card kpi">
          <span className="l">Netto</span>
          <span className="v num">{formatEuro(s.netCents)} €</span>
          <span className="s">{channel.paidToPortal ? "zahlt das Portal an uns aus" : "Kunde zahlt vor Ort"}</span>
        </div>
      </div>

      <div className="card ui-scroll">
        <table className="ui-tbl">
          <thead>
            <tr>
              <th>Buchung</th>
              <th>Portal-Nr.</th>
              <th>Zeitraum</th>
              <th>Kunde</th>
              <th>Status</th>
              <th className="r">Brutto</th>
              <th className="r">Provision</th>
              <th className="r">Netto</th>
            </tr>
          </thead>
          <tbody>
            {s.rows.length === 0 && (
              <tr><td colSpan={8} className="ui-meta" style={{ padding: 18 }}>Keine Buchungen mit Anreise in diesem Monat.</td></tr>
            )}
            {s.rows.map((r) => {
              const [label, tone] = STATUS[r.status] ?? [r.status, ""];
              const bid = data.bookingId(r.code);
              return (
                <tr key={r.code} className={r.counted ? "" : "ui-dim"}>
                  <td>{bid ? <Link className="ui-code" href={`/admin/bookings/${bid}`}>{r.code}</Link> : r.code}</td>
                  <td className="ui-mono">{r.externalRef ?? "—"}</td>
                  <td className="ui-mono" style={{ whiteSpace: "nowrap" }}>{formatBerlin(r.arrivalAt)}<div className="ui-meta">bis {formatBerlin(r.departureAt)}</div></td>
                  <td>{r.customerName}<div className="ui-meta">{r.plate}</div></td>
                  <td><span className={`ui-chip ${tone}`}>{label}</span></td>
                  <td className="r ui-price">{formatEuro(r.priceCents)} €</td>
                  <td className="r ui-price">{formatEuro(r.commissionCents ?? 0)} €</td>
                  <td className="r ui-price">{formatEuro(r.netCents)} €</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
