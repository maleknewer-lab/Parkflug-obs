import Link from "next/link";
import { RevenueChart } from "@/components/revenue-chart";
import { allowedBrandIds } from "@/lib/booking/auth";
import { db } from "@/lib/db";
import { berlinDateKey } from "@/lib/pricing/dates";
import { barPct, euroDe, METHOD_LABEL, parseReportParams, SOURCE_LABEL, summarizeRevenue, type Part } from "@/lib/reports/revenue";
import { loadRevenueRows, loadRevenueSeries } from "@/lib/reports/server";
import { requireRole } from "@/lib/session";

const dmy = (key: string) => `${key.slice(8, 10)}.${key.slice(5, 7)}.${key.slice(0, 4)}`;

function Bars<K extends string>({ title, parts, label, hint }: { title: string; parts: Part<K>[]; label: (k: K) => string; hint?: string }) {
  const max = Math.max(0, ...parts.map((p) => p.cents));
  return (
    <section className="card pad ui-stack" style={{ gap: 12 }}>
      <div className="ui-sec-t" style={{ marginBottom: 0 }}>{title}</div>
      {parts.length === 0 && <span className="ui-meta">Kein Umsatz im Zeitraum.</span>}
      {parts.map((p) => (
        <div key={p.key} className="ui-bar-row">
          <div className="ui-bar-head">
            <b>{label(p.key)}</b>
            <span className="ui-mono">
              {euroDe(p.cents)} · {p.count} {p.count === 1 ? "Vorgang" : "Vorgänge"}
              {p.commissionCents > 0 ? ` · Provision ${euroDe(p.commissionCents)}` : ""}
            </span>
          </div>
          <div className="ui-bar-track"><div className="ui-bar-fill" style={{ width: `${barPct(p.cents, max)}%` }} /></div>
        </div>
      ))}
      {hint && <span className="ui-meta">{hint}</span>}
    </section>
  );
}

// Auswertung (admin only), laid out like docs/ui-html/auswertung.html: stock-style revenue chart, KPIs of the
// chosen period, revenue by payment method, by source and by brand. Revenue = money received by payment date
// (partner bookings by arrival date), see lib/reports/revenue.ts.
export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireRole("admin");
  const sp = await searchParams;
  const today = berlinDateKey(new Date());
  const f = parseReportParams(sp, today);
  const allowed = await allowedBrandIds(me.id);
  const brands = await db.brand.findMany({
    where: allowed === "all" ? {} : { id: { in: allowed } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  const brandIds = f.brandId ? (brands.some((b) => b.id === f.brandId) ? [f.brandId] : []) : allowed;
  const [rows, series] = await Promise.all([loadRevenueRows(f.from, f.to, brandIds), loadRevenueSeries(today, brandIds)]);
  const s = summarizeRevenue(rows);
  const brandName = new Map(brands.map((b) => [b.id, b.name]));

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <h1>Auswertung</h1>
          <p>{dmy(f.from)} – {dmy(f.to)} · nach Zahlungseingang{f.brandId ? ` · ${brandName.get(f.brandId) ?? ""}` : ""}</p>
        </div>
        <Link className="btn soft" href="/admin/invoices">Rechnungen &amp; Monatsexport →</Link>
      </div>

      <RevenueChart days={series.days} values={series.values} title={f.brandId ? `Umsatz ${brandName.get(f.brandId) ?? ""}` : "Umsatz"} />

      <form method="get" className="ui-bar">
        <label className="ui-field">
          <span>Von</span>
          <input className="ui-inp" type="date" name="from" defaultValue={f.from} max={today} />
        </label>
        <label className="ui-field">
          <span>Bis</span>
          <input className="ui-inp" type="date" name="to" defaultValue={f.to} max={today} />
        </label>
        {brands.length > 1 && (
          <label className="ui-field">
            <span>Marke</span>
            <select className="ui-inp" name="brand" defaultValue={f.brandId ?? ""}>
              <option value="">Alle Marken</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </label>
        )}
        <div className="ui-bar-btns">
          <button className="btn" type="submit">Anzeigen</button>
          <Link className="btn soft" href="/admin/reports">Dieser Monat</Link>
        </div>
      </form>

      <div className="kpis">
        <div className="card kpi hero">
          <span className="l">Umsatz (brutto)</span>
          <span className="v num">{euroDe(s.totalCents)}</span>
          <span className="s">{s.count} Zahlungen / Partnerbuchungen</span>
        </div>
        <div className="card kpi">
          <span className="l">Provision Partner</span>
          <span className="v num">{euroDe(-s.commissionCents)}</span>
        </div>
        <div className="card kpi">
          <span className="l">Netto nach Provision</span>
          <span className="v num">{euroDe(s.netAfterCommissionCents)}</span>
        </div>
      </div>

      <Bars title="Umsatz nach Zahlart" parts={s.byMethod} label={(k) => METHOD_LABEL[k]}
        hint="Bar, EC und Online nach Zahlungsdatum (Online abzüglich Erstattungen); Partner nach Anreisetag." />
      <Bars title="Umsatz nach Quelle" parts={s.bySource} label={(k) => SOURCE_LABEL[k]} />
      {brands.length > 1 && !f.brandId && <Bars title="Umsatz nach Marke" parts={s.byBrand} label={(k) => brandName.get(k) ?? "—"} />}
    </div>
  );
}
