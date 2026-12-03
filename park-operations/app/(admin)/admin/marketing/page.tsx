import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { campaignAction, saveCouponAction, stopCampaignAction } from "@/app/actions/marketing";
import { db } from "@/lib/db";
import { DEFAULT_BODY, DEFAULT_SUBJECT, fillOffer, PLACEHOLDERS, type Audience } from "@/lib/marketing";
import { audienceFor, offerValues } from "@/lib/marketing-server";
import { dateColumnKey, toBerlinLocalInput } from "@/lib/pricing";
import { requireRole } from "@/lib/session";
import { Message } from "../rates/ui";
import { formatMoney } from "@/lib/i18n";

// "Angebote senden" (admin only), like docs/ui-html/marketing.html: KPIs, new period offer (creates its
// coupon and sends it by e-mail in batches), coupons with travel period / validity / use limit, sent offers.
export const dynamic = "force-dynamic";

const deKey = (d: Date | null) => (d ? dateColumnKey(d).split("-").reverse().join(".") : "");
const deBerlin = (d: Date | null) => (d ? toBerlinLocalInput(d).slice(0, 10).split("-").reverse().join(".") : "");
const inputDay = (d: Date | null, berlin: boolean) => (d ? (berlin ? toBerlinLocalInput(d).slice(0, 10) : dateColumnKey(d)) : "");
const STATUS: Record<string, string> = { queued: "info", sending: "amber", done: "ok", cancelled: "warn" };
const AUDIENCES = ["all", "returning", "inactive"] as const;

export default async function MarketingPage({ searchParams }: { searchParams: Promise<{ brand?: string; saved?: string; error?: string }> }) {
  await requireRole("admin");
  const [t, ta] = await Promise.all([getTranslations("adminMarketing"), getTranslations("admin")]);
  const locale = await getLocale();
  const audLabel = (a: string) => ((AUDIENCES as readonly string[]).includes(a) ? t(`audience_${a}`) : a);
  const sp = await searchParams;
  const now = new Date();
  const brands = await db.brand.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
  const b = brands.find((x) => x.id === sp.brand) ?? brands[0];
  if (!b) return <div className="page"><div className="card pad">{t("noBrand")}</div></div>;

  const [aud, coupons, campaigns] = await Promise.all([
    audienceFor(b.id, "all", 6, now),
    db.coupon.findMany({
      where: { OR: [{ brandId: b.id }, { brandId: null }] },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { _count: { select: { bookings: { where: { status: { not: "cancelled" } } } } } },
    }),
    db.campaign.findMany({
      where: { brandId: b.id },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { coupon: { include: { _count: { select: { bookings: { where: { status: { not: "cancelled" } } } } } } } },
    }),
  ]);
  const msgStats = campaigns.length
    ? await db.message.groupBy({ by: ["campaignId", "status"], where: { campaignId: { in: campaigns.map((c) => c.id) } }, _count: { _all: true } })
    : [];
  const stat = (id: string, status: string) => msgStats.find((m) => m.campaignId === id && m.status === status)?._count._all ?? 0;
  const audiences = await Promise.all((["all", "returning", "inactive"] as Audience[]).map(async (a) => [a, (await audienceFor(b.id, a, 6, now)).recipients.length] as const));
  const keep = <input type="hidden" name="returnBrand" value={b.id} />;
  const example = offerValues(
    { code: "SOMMER10-K7QX", value: 10, validUntil: new Date(now.getTime() + 30 * 86_400_000), arrivalFrom: new Date(`${now.getUTCFullYear() + 1}-06-01T00:00:00Z`), arrivalTo: new Date(`${now.getUTCFullYear() + 1}-08-31T00:00:00Z`) },
    b.name,
    "Lea",
  );

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("subtitle")}</p>
        </div>
      </div>
      <Message saved={sp.saved} error={sp.error} />

      {brands.length > 1 && (
        <nav className="ui-seg" aria-label={t("pickBrand")}>
          {brands.map((x) => <Link key={x.id} href={`/admin/marketing?brand=${x.id}`} className={x.id === b.id ? "on" : ""}>{x.name}</Link>)}
        </nav>
      )}

      <div className="kpis">
        <div className="card kpi"><span className="l">{t("kpiCustomers")}</span><span className="v num">{aud.total}</span><span className="s">{t("kpiCustomersSub", { brand: b.name })}</span></div>
        <div className="card kpi hero"><span className="l">{t("kpiAllowed")}</span><span className="v num">{aud.recipients.length}</span><span className="s">{t("kpiAllowedSub")}</span></div>
        <div className="card kpi"><span className="l">{t("kpiNoNotice")}</span><span className="v num">{aud.noNotice}</span><span className="s">{t("kpiNoNoticeSub")}</span></div>
        <div className="card kpi"><span className="l">{t("kpiOptOut")}</span><span className="v num">{aud.optOut}</span><span className="s">{t("kpiOptOutSub")}</span></div>
      </div>

      <form action={campaignAction} className="card pad ui-stack">
        <input type="hidden" name="brandId" value={b.id} />
        {keep}
        <div className="ui-sec-t" style={{ marginBottom: 0 }}>{t("newCampaign")}</div>
        <div className="ui-kgrid">
          <label className="ui-field"><span>{t("campaignName")}</span><input className="ui-inp" name="name" required maxLength={40} placeholder={t("campaignNamePh")} /></label>
          <label className="ui-field"><span>{t("discountPct")}</span><input className="ui-inp ui-mono" name="pct" defaultValue="10" inputMode="numeric" required /></label>
          <label className="ui-field"><span>{t("travelFrom")}</span><input className="ui-inp" type="date" name="arrivalFrom" /></label>
          <label className="ui-field"><span>{t("travelTo")}</span><input className="ui-inp" type="date" name="arrivalTo" /></label>
          <label className="ui-field"><span>{t("codeUntil")}</span><input className="ui-inp" type="date" name="validUntil" required /></label>
          <label className="ui-field"><span>{t("maxUsesEmpty")}</span><input className="ui-inp ui-mono" name="maxUses" inputMode="numeric" /></label>
          <label className="ui-field"><span>{t("recipients")}</span>
            <select className="ui-inp" name="audience" defaultValue="all">
              {audiences.map(([a, n]) => <option key={a} value={a}>{audLabel(a)}{a === "inactive" ? t("monthsRight") : ""} · {n}</option>)}
            </select>
          </label>
          <label className="ui-field"><span>{t("inactiveMonths")}</span><input className="ui-inp ui-mono" name="inactiveMonths" defaultValue="6" inputMode="numeric" /></label>
        </div>
        <label className="ui-field"><span>{t("subject")}</span><input className="ui-inp" name="subject" defaultValue={DEFAULT_SUBJECT} required maxLength={120} /></label>
        <label className="ui-field"><span>{t("body")}</span><textarea className="ui-inp" name="body" rows={7} defaultValue={DEFAULT_BODY} required /></label>
        <span className="ui-meta">{t("placeholderHint", { list: PLACEHOLDERS.join(" ") })}</span>
        <details className="ui-details">
          <summary>{t("preview")}</summary>
          <div className="ui-preview">
            <b>{fillOffer(DEFAULT_SUBJECT, example)}</b>
            <p>{fillOffer(DEFAULT_BODY, example)}</p>
            <span className="ui-meta">[Jetzt buchen] · Keine Angebote mehr? Abmelden</span>
          </div>
        </details>
        <label className="ui-check"><input type="checkbox" name="confirm" /><span>{t("confirm")}</span></label>
        <div className="ui-btn-row">
          <button className="btn" type="submit" name="intent" value="send">{t("createSend")}</button>
          <button className="btn soft" type="submit" name="intent" value="test">{t("testToMe")}</button>
        </div>
      </form>

      <section className="card pad ui-stack">
        <div className="ui-sec-t" style={{ marginBottom: 0 }}>{t("sentCampaigns")}</div>
        {campaigns.length === 0 && <span className="ui-meta">{t("noCampaigns")}</span>}
        {campaigns.map((c) => {
          const tone = STATUS[c.status] ?? "";
          const label = c.status in STATUS ? t(`status_${c.status}`) : c.status;
          return (
            <form key={c.id} action={stopCampaignAction} className="ui-kv">
              <input type="hidden" name="id" value={c.id} />
              {keep}
              <span>
                <b>{c.name}</b> · <span className="ui-code">{c.coupon.code}</span> · {c.coupon.value} %
                <span className="ui-meta"> · {audLabel(c.audience)} · {t("createdOn", { date: deBerlin(c.createdAt) })}</span>
                <div className="ui-meta">
                  {t("campaignStats", { sent: stat(c.id, "sent"), skipped: stat(c.id, "skipped"), failed: stat(c.id, "failed"), planned: c.recipients, used: c.coupon._count.bookings })}
                </div>
              </span>
              <span className="ui-btn-row">
                <span className={`ui-chip ${tone}`}>{label}</span>
                {["queued", "sending"].includes(c.status) && <button className="btn soft sm" type="submit">{t("stop")}</button>}
              </span>
            </form>
          );
        })}
      </section>

      <section className="card pad ui-stack">
        <div className="ui-sec-t" style={{ marginBottom: 0 }}>{t("coupons", { n: coupons.length })}</div>
        <span className="ui-meta">{t("couponsHint")}</span>
        {coupons.map((c) => {
          const expired = c.validUntil !== null && c.validUntil < now;
          const full = c.maxUses !== null && c._count.bookings >= c.maxUses;
          return (
            <details key={c.id} className="ui-details ui-season">
              <summary>
                <span className="ui-code">{c.code}</span>&nbsp;· {c.kind === "PERCENT" ? `${c.value} %` : formatMoney(c.value, locale)}
                <span className="ui-meta">
                  &nbsp;· {c.brandId ? b.name : t("allBrandsLower")}
                  {c.arrivalFrom || c.arrivalTo ? t("travelRange", { from: deKey(c.arrivalFrom) || "…", to: deKey(c.arrivalTo) || "…" }) : ""}
                  {c.validUntil ? t("until", { date: deBerlin(c.validUntil) }) : ""}
                  {t("redeemed", { count: `${c._count.bookings}${c.maxUses !== null ? `/${c.maxUses}` : ""}` })}
                </span>
                &nbsp;<span className={`ui-chip ${!c.active || expired || full ? "warn" : "ok"}`}>{!c.active ? t("chipOff") : expired ? t("chipExpired") : full ? t("chipUsedUp") : ta("active")}</span>
              </summary>
              <form action={saveCouponAction} className="ui-kgrid" style={{ paddingTop: 8 }}>
                <input type="hidden" name="id" value={c.id} />
                <input type="hidden" name="brandId" value={c.brandId ?? ""} />
                {keep}
                <label className="ui-field"><span>{t("discountPct")}</span><input className="ui-inp ui-mono" name="pct" defaultValue={c.value} inputMode="numeric" /></label>
                <label className="ui-field"><span>{t("tripFrom")}</span><input className="ui-inp" type="date" name="arrivalFrom" defaultValue={inputDay(c.arrivalFrom, false)} /></label>
                <label className="ui-field"><span>{t("tripTo")}</span><input className="ui-inp" type="date" name="arrivalTo" defaultValue={inputDay(c.arrivalTo, false)} /></label>
                <label className="ui-field"><span>{t("validFrom")}</span><input className="ui-inp" type="date" name="validFrom" defaultValue={inputDay(c.validFrom, true)} /></label>
                <label className="ui-field"><span>{t("bookableUntil")}</span><input className="ui-inp" type="date" name="validUntil" defaultValue={inputDay(c.validUntil, true)} /></label>
                <label className="ui-field"><span>{t("maxUses")}</span><input className="ui-inp ui-mono" name="maxUses" defaultValue={c.maxUses ?? ""} placeholder={t("unlimited")} inputMode="numeric" /></label>
                <label className="ui-check"><input type="checkbox" name="active" defaultChecked={c.active} /><span>{ta("active")}</span></label>
                <div><button className="btn soft sm" type="submit">{ta("save")}</button></div>
              </form>
            </details>
          );
        })}
        <form action={saveCouponAction} className="ui-kgrid" style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
          {keep}
          <label className="ui-field"><span>{t("newCode")}</span><input className="ui-inp ui-mono" name="code" required placeholder={t("newCodePh")} /></label>
          <label className="ui-field"><span>{ta("brand")}</span>
            <select className="ui-inp" name="brandId" defaultValue={b.id}>
              <option value={b.id}>{b.name}</option>
              <option value="">{ta("allBrands")}</option>
            </select>
          </label>
          <label className="ui-field"><span>{t("discountPct")}</span><input className="ui-inp ui-mono" name="pct" required inputMode="numeric" /></label>
          <label className="ui-field"><span>{t("tripFrom")}</span><input className="ui-inp" type="date" name="arrivalFrom" /></label>
          <label className="ui-field"><span>{t("tripTo")}</span><input className="ui-inp" type="date" name="arrivalTo" /></label>
          <label className="ui-field"><span>{t("bookableUntil")}</span><input className="ui-inp" type="date" name="validUntil" /></label>
          <label className="ui-field"><span>{t("maxUses")}</span><input className="ui-inp ui-mono" name="maxUses" placeholder={t("unlimited")} inputMode="numeric" /></label>
          <div><button className="btn" type="submit">{t("createCoupon")}</button></div>
        </form>
      </section>
    </div>
  );
}
