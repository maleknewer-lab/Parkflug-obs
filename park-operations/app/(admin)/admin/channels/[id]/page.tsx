import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { allowedBrandIds } from "@/lib/booking/auth";
import { formatPercentBp } from "@/lib/channels";
import { loadStatement } from "@/lib/channels/server";
import { currentMonth, monthLabel, recentMonths } from "@/lib/invoices/list";
import { requireRole } from "@/lib/session";
import { formatDateTime, formatMoney } from "@/lib/i18n";

// Monthly statement of one channel (admin only): bookings by arrival day (Berlin) with gross, commission and
// net, to check the portal's invoice. Cancelled bookings are listed but not counted. CSV via the API route.
export const dynamic = "force-dynamic";

const STATUS_TONE: Record<string, string> = { confirmed: "ok", unconfirmed: "amber", cancelled: "warn" };

export default async function ChannelStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ month?: string }>;
}) {
  const locale = await getLocale();
  const me = await requireRole("admin");
  const [t, tr] = await Promise.all([getTranslations("adminChannels"), getTranslations()]);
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
          <Link href={`/admin/channels?brand=${channel.brandId}`} className="ui-back">← {tr("nav.kanaele")}</Link>
          <h1>{t("statementTitle", { name: channel.name })}</h1>
          <p>{channel.brand.name} · {monthLabel(month)} · {t("statementSub", { pct: formatPercentBp(channel.commissionBp) })}</p>
        </div>
        <a className="btn" href={`/api/channels/${channel.id}/statement?month=${month}`}>{t("downloadCsv")}</a>
      </div>

      <form method="get" className="ui-bar">
        <select className="ui-inp" name="month" defaultValue={month} aria-label={t("month")} style={{ width: "auto" }}>
          {recentMonths(now, 24).map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
        <button className="btn soft" type="submit">{t("show")}</button>
      </form>

      <div className="kpis">
        <div className="card kpi hero">
          <span className="l">{t("grossPortal")}</span>
          <span className="v num">{formatMoney(s.grossCents, locale)}</span>
          <span className="s">{t("bookingCount", { n: s.bookings })}{s.cancelled ? ` · ${t("cancelledNotCounted", { n: s.cancelled })}` : ""}</span>
        </div>
        <div className="card kpi">
          <span className="l">{t("colCommission")}</span>
          <span className="v num">{formatMoney(s.commissionCents, locale)}</span>
          <span className="s">{t("portalKeeps")}</span>
        </div>
        <div className="card kpi">
          <span className="l">{t("colNet")}</span>
          <span className="v num">{formatMoney(s.netCents, locale)}</span>
          <span className="s">{channel.paidToPortal ? t("portalPaysUs") : t("customerPaysOnSite")}</span>
        </div>
      </div>

      <div className="card ui-scroll">
        <table className="ui-tbl">
          <thead>
            <tr>
              <th>{t("colBooking")}</th>
              <th>{t("colPortalRef")}</th>
              <th>{t("colPeriod")}</th>
              <th>{t("colCustomer")}</th>
              <th>{t("colStatus")}</th>
              <th className="r">{t("colGross")}</th>
              <th className="r">{t("colCommission")}</th>
              <th className="r">{t("colNet")}</th>
            </tr>
          </thead>
          <tbody>
            {s.rows.length === 0 && (
              <tr><td colSpan={8} className="ui-meta" style={{ padding: 18 }}>{t("noRows")}</td></tr>
            )}
            {s.rows.map((r) => {
              const tone = STATUS_TONE[r.status] ?? "";
              const label = t.has(`status_${r.status}`) ? t(`status_${r.status}`) : r.status;
              const bid = data.bookingId(r.code);
              return (
                <tr key={r.code} className={r.counted ? "" : "ui-dim"}>
                  <td>{bid ? <Link className="ui-code" href={`/admin/bookings/${bid}`}>{r.code}</Link> : r.code}</td>
                  <td className="ui-mono">{r.externalRef ?? "—"}</td>
                  <td className="ui-mono" style={{ whiteSpace: "nowrap" }}>{formatDateTime(r.arrivalAt, locale)}<div className="ui-meta">{t("until", { date: formatDateTime(r.departureAt, locale) })}</div></td>
                  <td>{r.customerName}<div className="ui-meta">{r.plate}</div></td>
                  <td><span className={`ui-chip ${tone}`}>{label}</span></td>
                  <td className="r ui-price">{formatMoney(r.priceCents, locale)}</td>
                  <td className="r ui-price">{formatMoney(r.commissionCents ?? 0, locale)}</td>
                  <td className="r ui-price">{formatMoney(r.netCents, locale)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
