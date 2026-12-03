import Link from "next/link";
import { allowedBrandIds, requireOffice } from "@/lib/booking/auth";
import {
  PAGE_SIZE,
  buildBookingOrderBy,
  buildBookingWhere,
  parseListParams,
} from "@/lib/booking/list";
import { withContact } from "@/lib/booking/contact";
import { db } from "@/lib/db";
import { getLocale, getTranslations } from "next-intl/server";
import { Pager } from "./pager";
import { formatDateTime, formatMoney } from "@/lib/i18n";

const STATUS_CHIP = { unconfirmed: "amber", confirmed: "ok", cancelled: "warn" } as const;
const TABS = ["", "confirmed", "unconfirmed", "cancelled"] as const;

// Bookings list (admin + dispo), laid out like the prototype: header with "+ Neue Buchung", search + status tabs,
// one table. Default view = upcoming bookings. Server component, no client JS.
export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await getLocale();
  const me = await requireOffice();
  const t = await getTranslations("adminBookings");
  const ta = await getTranslations("admin");
  const sp = await searchParams;
  const f = parseListParams(sp);
  const allowed = await allowedBrandIds(me.id);
  const where = buildBookingWhere(f, { allowedBrandIds: allowed, now: new Date() });

  const [total, rows, brands, customer] = await Promise.all([
    db.booking.count({ where }),
    db.booking.findMany({
      where,
      orderBy: buildBookingOrderBy(f),
      skip: (f.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { customer: true, brand: true, rate: { select: { name: true } } },
    }),
    db.brand.findMany({
      where: { active: true, ...(allowed === "all" ? {} : { id: { in: allowed } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    f.customerId
      ? db.customer.findUnique({ where: { id: f.customerId }, select: { firstName: true, lastName: true } })
      : Promise.resolve(null),
  ]);

  // Filters that are kept when paging or switching the status tab
  const keep = {
    q: f.q || null,
    brand: f.brandId,
    status: f.status,
    paid: f.paid,
    scope: sp.scope ? f.scope : null,
    field: f.dateField === "departure" ? "departure" : null,
    from: f.from,
    to: f.to,
    customer: f.customerId,
  };
  const tabHref = (status: string) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, status: status || null })) if (v) qs.set(k, v);
    const s = qs.toString();
    return s ? `/admin/bookings?${s}` : "/admin/bookings";
  };
  const moreOpen = Boolean(f.brandId || f.paid || f.from || f.to || f.dateField === "departure");

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("count", { n: total })}</p>
        </div>
        <Link className="btn go" href="/admin/bookings/new">{t("newBooking")}</Link>
      </div>

      {customer && (
        <div className="ui-banner" style={{ background: "var(--brand-soft, #e6eaf2)", color: "var(--brand, #2f4a7d)" }}>
          {t("customerFilter")} <b>{customer.firstName} {customer.lastName}</b> · <Link href="/admin/bookings">{t("removeFilter")}</Link>
        </div>
      )}

      <form method="get" className="ui-stack">
        {f.customerId && <input type="hidden" name="customer" value={f.customerId} />}
        {f.status && <input type="hidden" name="status" value={f.status} />}
        <div className="ui-bar">
          <input className="ui-inp ui-search" type="search" name="q" defaultValue={f.q} aria-label={t("searchLabel")}
            placeholder={t("searchPlaceholder")} />
          <select className="ui-inp" name="scope" defaultValue={f.scope} aria-label={t("scopeLabel")} style={{ width: "auto" }}>
            <option value="upcoming">{t("scopeUpcoming")}</option>
            <option value="past">{t("scopePast")}</option>
            <option value="all">{ta("all")}</option>
          </select>
          <button className="btn" type="submit">{ta("search")}</button>
          <Link className="btn soft" href="/admin/bookings">{t("reset")}</Link>
        </div>

        <details className="ui-details card pad" open={moreOpen}>
          <summary>{t("moreFilters")}</summary>
          <div className="ui-kgrid" style={{ paddingTop: 10 }}>
            {brands.length > 1 && (
              <label className="ui-field">
                <span>{ta("brand")}</span>
                <select className="ui-inp" name="brand" defaultValue={f.brandId ?? ""}>
                  <option value="">{ta("all")}</option>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="ui-field">
              <span>{t("payment")}</span>
              <select className="ui-inp" name="paid" defaultValue={f.paid ?? ""}>
                <option value="">{ta("all")}</option>
                <option value="paid">{t("paidOpt")}</option>
                <option value="open">{t("openOpt")}</option>
              </select>
            </label>
            <label className="ui-field">
              <span>{t("dateField")}</span>
              <select className="ui-inp" name="field" defaultValue={f.dateField}>
                <option value="arrival">{t("arrival")}</option>
                <option value="departure">{t("departure")}</option>
              </select>
            </label>
            <label className="ui-field">
              <span>{t("from")}</span>
              <input className="ui-inp" type="date" name="from" defaultValue={f.from ?? ""} />
            </label>
            <label className="ui-field">
              <span>{t("to")}</span>
              <input className="ui-inp" type="date" name="to" defaultValue={f.to ?? ""} />
            </label>
          </div>
        </details>
      </form>

      <nav className="ui-seg" aria-label={t("statusLabel")}>
        {TABS.map((k) => (
          <Link key={k || "all"} href={tabHref(k)} className={(f.status ?? "") === k ? "on" : ""}>{k ? ta(`status_${k}`) : ta("all")}</Link>
        ))}
      </nav>

      <div className="card ui-scroll">
        <table className="ui-tbl">
          <thead>
            <tr>
              <th>{t("colNo")}</th>
              <th>{t("colCustomer")}</th>
              <th>{t("colVehicle")}</th>
              <th>{t("colPeriod")}</th>
              <th>{t("colRateSource")}</th>
              <th>{t("colStatus")}</th>
              <th className="r">{t("colPrice")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={7} className="ui-meta" style={{ padding: 18 }}>{t("empty")}</td></tr>
            )}
            {rows.map(withContact).map((b) => (
              <tr key={b.id} className={b.status === "cancelled" ? "ui-dim" : ""}>
                <td>
                  <Link className="open ui-code" href={`/admin/bookings/${b.id}`}>{b.code}</Link>
                  <div className="ui-meta">{formatDateTime(b.createdAt, locale)}</div>
                </td>
                <td>
                  <b>{b.customer.firstName} {b.customer.lastName}</b>
                  {b.customer.phone && <div><a className="tel" href={`tel:${b.customer.phone}`}>{b.customer.phone}</a></div>}
                  {(b.customerNote || b.internalNote) && (
                    <div className="ui-chips">
                      {b.customerNote && <span className="ui-chip amber">{t("chipCustomerNote")}</span>}
                      {b.internalNote && <span className="ui-chip violet">{t("chipInternal")}</span>}
                    </div>
                  )}
                </td>
                <td>
                  <span className="ui-plate">{b.plate}</span>
                  <div className="ui-meta">
                    {t("persons", { n: b.adults + b.kids })}
                    {b.seatBaby + b.seatKind + b.seatBoost > 0 ? ` · ${t("seats", { n: b.seatBaby + b.seatKind + b.seatBoost })}` : ""}
                  </div>
                </td>
                <td style={{ whiteSpace: "nowrap", fontSize: 13 }} className="ui-mono">
                  {formatDateTime(b.arrivalAt, locale)}
                  <br />
                  <span className="ui-meta">{formatDateTime(b.departureAt, locale)}</span>
                </td>
                <td>
                  {b.rate.name}
                  <div className="ui-meta">{b.brand.name} · {ta(`source_${b.source}`)}</div>
                </td>
                <td>
                  <span className={`ui-chip ${STATUS_CHIP[b.status]}`}>{ta(`status_${b.status}`)}</span>
                  {b.paid && <div className="ui-chips"><span className="ui-chip ok">{ta("paid")}</span></div>}
                </td>
                <td className="r ui-price">{formatMoney(b.priceCents, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Pager basePath="/admin/bookings" params={keep} page={f.page} total={total} pageSize={PAGE_SIZE} />
    </div>
  );
}
