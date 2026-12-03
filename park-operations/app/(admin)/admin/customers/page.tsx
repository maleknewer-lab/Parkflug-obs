import Link from "next/link";
import { allowedBrandIds, requireOffice } from "@/lib/booking/auth";
import {
  PAGE_SIZE,
  RETURNING_MIN_BOOKINGS,
  buildCustomerWhere,
  parsePage,
} from "@/lib/booking/list";
import { db } from "@/lib/db";
import { Pager } from "../bookings/pager";
import { mergeCustomerAction } from "@/app/actions/customers";
import { duplicateGroups } from "@/lib/booking/duplicates";
import { Message } from "../rates/ui";
import { getLocale, getTranslations } from "next-intl/server";
import { formatDateTime } from "@/lib/i18n";

// Customers list (admin + dispo), laid out like the prototype: header, search, one table.
// Customers with several bookings are flagged "Stammkunde".
export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await getLocale();
  const me = await requireOffice();
  const t = await getTranslations("adminCustomers");
  const ta = await getTranslations("admin");
  const sp = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
  const q = first(sp.q).slice(0, 100);
  const page = parsePage(first(sp.page));

  const where = buildCustomerWhere(q, await allowedBrandIds(me.id));
  const [total, rows] = await Promise.all([
    db.customer.count({ where }),
    db.customer.findMany({
      where,
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        _count: { select: { bookings: { where: { status: { not: "cancelled" } } } } },
        bookings: { orderBy: { arrivalAt: "desc" }, take: 1, select: { arrivalAt: true, plate: true } },
      },
    }),
  ]);

  // Possible duplicates (same phone, different e-mail) — admin only, merged with one click
  const dups =
    me.role === "admin" && !q
      ? duplicateGroups(
          (
            await db.customer.findMany({
              where: { phone: { not: null } },
              select: { id: true, firstName: true, lastName: true, email: true, phone: true, createdAt: true, _count: { select: { bookings: true } } },
              take: 5000,
            })
          ).map((c) => ({ ...c, bookings: c._count.bookings })),
        ).slice(0, 20)
      : [];

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("count", { n: total })}</p>
        </div>
      </div>

      <Message saved={first(sp.saved) || undefined} error={first(sp.error) || undefined} />

      {dups.length > 0 && (
        <section className="card pad ui-stack" style={{ gap: 8 }}>
          <div className="ui-sec-t">{t("duplicates")}</div>
          {dups.map((g) => (
            <div key={g[0].id} className="ui-stack" style={{ gap: 4 }}>
              {g.slice(1).map((c) => (
                <form key={c.id} action={mergeCustomerAction} className="ui-kv">
                  <input type="hidden" name="from" value={c.id} />
                  <input type="hidden" name="into" value={g[0].id} />
                  <span>
                    <b>{c.firstName} {c.lastName}</b> <span className="ui-meta">{c.email} · {t("bookingsCount", { n: c.bookings })}</span> →{" "}
                    <b>{g[0].firstName} {g[0].lastName}</b> <span className="ui-meta">{g[0].email} · {g[0].phone}</span>
                  </span>
                  <button className="btn soft sm" type="submit">{t("merge")}</button>
                </form>
              ))}
            </div>
          ))}
          <span className="ui-meta">{t("mergeNote")}</span>
        </section>
      )}

      <form method="get" className="ui-bar">
        <input className="ui-inp ui-search" type="search" name="q" defaultValue={q} aria-label={t("searchLabel")}
          placeholder={t("searchPlaceholder")} />
        <button className="btn" type="submit">{ta("search")}</button>
        <Link className="btn soft" href="/admin/customers">{t("reset")}</Link>
      </form>

      <div className="card ui-scroll">
        <table className="ui-tbl">
          <thead>
            <tr>
              <th>{t("colCustomer")}</th>
              <th>{t("colPhone")}</th>
              <th>{t("colPlate")}</th>
              <th>{t("colBookings")}</th>
              <th>{t("colMarketing")}</th>
              <th className="r"> </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={6} className="ui-meta" style={{ padding: 18 }}>{t("empty")}</td></tr>
            )}
            {rows.map((c) => {
              const n = c._count.bookings;
              const returning = n >= RETURNING_MIN_BOOKINGS;
              const last = c.bookings[0];
              return (
                <tr key={c.id}>
                  <td>
                    <b>{c.firstName} {c.lastName}</b>{c.company ? ` · ${c.company}` : ""}
                    <div className="ui-meta">{c.email}</div>
                  </td>
                  <td>{c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : "—"}</td>
                  <td>{last ? <span className="ui-plate">{last.plate}</span> : "—"}</td>
                  <td>
                    {n}
                    {returning && <> <span className="ui-chip info">{t("returning")}</span></>}
                    {last && <div className="ui-meta">{t("lastAt", { date: formatDateTime(last.arrivalAt, locale) })}</div>}
                  </td>
                  <td>
                    <span className="ui-chips" style={{ marginTop: 0 }}>
                      {c.emailOptOutAt ? <span className="ui-chip warn">{t("optedOut")}</span> : <span className="ui-chip ok">{t("chipEmail")}</span>}
                      {c.smsOptInAt && !c.smsOptOutAt && <span className="ui-chip ok">{t("chipSms")}</span>}
                    </span>
                  </td>
                  <td className="r"><Link className="btn soft sm" href={`/admin/bookings?customer=${c.id}`}>{t("bookingsLink")}</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Pager basePath="/admin/customers" params={{ q: q || null }} page={page} total={total} pageSize={PAGE_SIZE} />
    </div>
  );
}
