import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { serverText } from "@/lib/server-text";
import { allowedBrandIds } from "@/lib/booking/auth";
import { db } from "@/lib/db";
import { invoiceStatus } from "@/lib/invoices";
import {
  baseInvoiceWhere,
  buildInvoiceWhere,
  currentMonth,
  INVOICE_PAGE_SIZE,
  monthLabel,
  parseInvoiceListParams,
  recentMonths,
  summarizeInvoices,
} from "@/lib/invoices/list";
import { germanDate } from "@/lib/invoices/pdf";
import { requireRole } from "@/lib/session";
import { Pager } from "../bookings/pager";
import { sendInvoiceAction } from "@/app/actions/messages";
import { Message } from "../rates/ui";
import { formatMoney } from "@/lib/i18n";

const TABS: [string, string][] = [["", "tabAll"], ["paid", "tabPaid"], ["open", "tabOpen"], ["cancelled", "tabCancelled"], ["storno", "tabStorno"]];
const CHIP = { paid: "ok", open: "amber", cancelled: "warn", storno: "warn" } as const;

// Rechnungen (admin only), laid out like docs/ui-html/rechnungen.html: header, monthly KPIs, search + status tabs,
// one table with PDF links. Invoices are never edited or deleted here — corrections happen on the booking page (storno).
export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const locale = await getLocale();
  const me = await requireRole("admin");
  const tr = await getTranslations("adminInvoices");
  const sp = await searchParams;
  const now = new Date();
  const f = parseInvoiceListParams(sp, now);
  const allowed = await allowedBrandIds(me.id);
  const where = buildInvoiceWhere(f, allowed);

  const [total, rows, monthRows, companies] = await Promise.all([
    db.invoice.count({ where }),
    db.invoice.findMany({
      where,
      orderBy: [{ issuedAt: "desc" }, { number: "desc" }],
      skip: (f.page - 1) * INVOICE_PAGE_SIZE,
      take: INVOICE_PAGE_SIZE,
      include: {
        storno: { select: { id: true } },
        originalInvoice: { select: { number: true } },
        booking: { select: { id: true, code: true, customer: { select: { email: true } } } },
        brand: { select: { name: true } },
      },
    }),
    db.invoice.findMany({
      where: baseInvoiceWhere({ ...f, q: "" }, allowed),
      select: { kind: true, netCents: true, vatCents: true, grossCents: true, paidAt: true, storno: { select: { id: true } } },
    }),
    db.company.findMany({ where: { invoicePrefix: { not: null } }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const t = summarizeInvoices(monthRows.map((r) => ({ ...r, hasStorno: r.storno !== null })));
  const period = f.month === "all" ? tr("periodAll") : serverText(monthLabel(f.month), locale);

  const keep = { q: f.q || null, company: f.companyId, month: f.month === currentMonth(now) ? null : f.month, status: f.status };
  const tabHref = (status: string) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, status: status || null })) if (v) qs.set(k, v);
    const s = qs.toString();
    return s ? `/admin/invoices?${s}` : "/admin/invoices";
  };
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const tab = tabHref(f.status ?? "");
  const here = f.page > 1 ? `${tab}${tab.includes("?") ? "&" : "?"}page=${f.page}` : tab; // "Senden" comes back here

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <h1>{tr("title")}</h1>
          <p>{tr("subtitle")}</p>
        </div>
        {f.month === "all" ? (
          <span className="ui-meta">{tr("pickMonth")}</span>
        ) : (
          <a className="btn soft" href={`/api/invoices/export?month=${f.month}${f.companyId ? `&company=${encodeURIComponent(f.companyId)}` : ""}`}>
            {tr("export")}
          </a>
        )}
      </div>
      <Message saved={one("saved")} error={one("error")} />

      <div className="kpis">
        <div className="card kpi hero">
          <span className="l">{tr("kpiRevenue", { period })}</span>
          <span className="v num">{formatMoney(t.balance.grossCents, locale)}</span>
          <span className="s">{tr("invoicesCount", { n: t.invoices.count })}{t.stornos.count ? tr("stornosCount", { n: t.stornos.count }) : ""}</span>
        </div>
        <div className="card kpi">
          <span className="l">{tr("kpiVat")}</span>
          <span className="v num">{formatMoney(t.balance.vatCents, locale)}</span>
          <span className="s">{tr("net", { amount: `${formatMoney(t.balance.netCents, locale)}` })}</span>
        </div>
        <div className="card kpi">
          <span className="l">{tr("kpiOpen")}</span>
          <span className="v num">{formatMoney(t.open.grossCents, locale)}</span>
          <span className="s">{tr("invoicesCount", { n: t.open.count })}</span>
        </div>
        <div className="card kpi">
          <span className="l">{tr("kpiStornos")}</span>
          <span className="v num">{formatMoney(t.stornos.grossCents, locale)}</span>
          <span className="s">{tr("documents", { n: t.stornos.count })}</span>
        </div>
      </div>

      <form method="get" className="ui-bar">
        {f.status && <input type="hidden" name="status" value={f.status} />}
        <input className="ui-inp ui-search" type="search" name="q" defaultValue={f.q} aria-label={tr("searchLabel")} placeholder={tr("searchPlaceholder")} />
        <select className="ui-inp" name="month" defaultValue={f.month} aria-label={tr("month")} style={{ width: "auto" }}>
          {recentMonths(currentMonth(now), 24).map((m) => (
            <option key={m} value={m}>{serverText(monthLabel(m), locale)}</option>
          ))}
          <option value="all">{tr("allMonths")}</option>
        </select>
        {companies.length > 1 && (
          <select className="ui-inp" name="company" defaultValue={f.companyId ?? ""} aria-label={tr("company")} style={{ width: "auto" }}>
            <option value="">{tr("allCompanies")}</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        )}
        <button className="btn" type="submit">{tr("show")}</button>
        <Link className="btn soft" href="/admin/invoices">{tr("reset")}</Link>
      </form>

      <nav className="ui-seg" aria-label={tr("colStatus")}>
        {TABS.map(([k, label]) => (
          <Link key={k || "all"} href={tabHref(k)} className={(f.status ?? "") === k ? "on" : ""}>{tr(label)}</Link>
        ))}
      </nav>

      <div className="card ui-scroll">
        <table className="ui-tbl">
          <thead>
            <tr>
              <th>{tr("colNumber")}</th>
              <th>{tr("colDate")}</th>
              <th>{tr("colRecipient")}</th>
              <th>{tr("colBooking")}</th>
              <th>{tr("colStatus")}</th>
              <th className="r">{tr("colAmount")}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={7} className="ui-meta" style={{ padding: 18 }}>{tr("empty")}</td></tr>
            )}
            {rows.map((i) => {
              const st = invoiceStatus({ ...i, hasStorno: i.storno !== null });
              const buyer = (i.buyer ?? {}) as { name?: string; contact?: string | null };
              return (
                <tr key={i.id} className={st === "cancelled" ? "ui-dim" : ""}>
                  <td className="ui-mono" style={{ whiteSpace: "nowrap" }}>
                    <b>{i.number}</b>
                    {i.originalInvoice && <div className="ui-meta">{tr("refersTo", { number: i.originalInvoice.number })}</div>}
                  </td>
                  <td className="ui-mono">{germanDate(i.issuedAt)}</td>
                  <td>
                    <b>{buyer.name ?? "—"}</b>
                    <div className="ui-meta">{buyer.contact ? tr("attn", { name: buyer.contact }) : i.booking.customer.email}</div>
                  </td>
                  <td>
                    <Link className="ui-code" href={`/admin/bookings/${i.booking.id}`}>{i.booking.code}</Link>
                    <div className="ui-meta">{i.brand.name}</div>
                  </td>
                  <td><span className={`ui-chip ${CHIP[st]}`}>{tr(`status_${st}`)}</span></td>
                  <td className="r ui-price">{formatMoney(i.grossCents, locale)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <a className="btn soft sm" href={`/api/invoices/${i.id}/pdf`} target="_blank" rel="noopener">{tr("view")}</a>{" "}
                    <a className="btn soft sm" href={`/api/invoices/${i.id}/pdf?download=1`}>PDF</a>{" "}
                    <form action={sendInvoiceAction} style={{ display: "inline" }}>
                      <input type="hidden" name="invoiceId" value={i.id} />
                      <input type="hidden" name="returnTo" value={here} />
                      <button className="btn soft sm" type="submit" title={i.sentAt ? tr("sentOn", { date: germanDate(i.sentAt) }) : undefined}>
                        {i.sentAt ? tr("resend") : tr("send")}
                      </button>
                    </form>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Pager basePath="/admin/invoices" params={keep} page={f.page} total={total} pageSize={INVOICE_PAGE_SIZE} />
    </div>
  );
}
