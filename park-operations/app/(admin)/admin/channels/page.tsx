import Link from "next/link";
import { useTranslations } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { addRateMapAction, createChannelAction, deleteRateMapAction, syncChannelNowAction, updateChannelAction } from "@/app/actions/channels";
import { adapterFor, connectionBlocker, syncBlocker, type PortalProduct } from "@/lib/channels/adapters";
import { runSummary } from "@/lib/channels/sync";
import { allowedBrandIds } from "@/lib/booking/auth";
import { CHANNEL_KINDS, formatPercentBp, INTAKES } from "@/lib/channels";
import { db } from "@/lib/db";
import { currentMonth, monthRange } from "@/lib/invoices/list";
import { requireRole } from "@/lib/session";
import { Check, Field, Message } from "../rates/ui";
import { ServerText } from "@/components/server-text";
import { formatAmount, formatDateTime } from "@/lib/i18n";

// Kanäle (Phase 8.1, admin only): every portal / X-Park a brand is registered on. Commission %, who the
// customer pays, how bookings arrive, our own service e-mail, product code → rate, monthly statement.
// Portal prices live in the portal's extranet: channel bookings keep the portal price (gross / commission / net).
export const dynamic = "force-dynamic";

type ChannelRow = {
  name: string;
  kind: string;
  intake: string;
  commissionBp: number;
  paidToPortal: boolean;
  sendServiceEmail: boolean;
  apiBaseUrl: string | null;
  apiKeyEnv: string | null;
  note: string | null;
  active: boolean;
};

function ChannelFields({ c }: { c?: ChannelRow }) {
  const t = useTranslations("adminChannels");
  const ta = useTranslations("admin");
  return (
    <>
      <div className="ui-kgrid">
        <Field text label={t("name")} name="name" defaultValue={c?.name} required hint={t("nameHint")} />
        <label className="ui-field">
          <span>{t("kind")}</span>
          <select className="ui-inp" name="kind" defaultValue={c?.kind ?? "PORTAL"}>
            {CHANNEL_KINDS.map((k) => <option key={k} value={k}>{t(`kind_${k}`)}</option>)}
          </select>
        </label>
        <label className="ui-field">
          <span>{t("intake")}</span>
          <select className="ui-inp" name="intake" defaultValue={c?.intake ?? "MANUAL"}>
            {INTAKES.map((i) => <option key={i} value={i}>{t(`intake_${i}`)}</option>)}
          </select>
        </label>
        <Field text label={t("commission")} name="commission" defaultValue={c ? formatPercentBp(c.commissionBp) : ""} hint={t("commissionHint")} />
        <Field text label={t("apiBaseUrl")} name="apiBaseUrl" defaultValue={c?.apiBaseUrl ?? ""} hint={t("apiBaseUrlHint")} />
        <Field text label={t("apiKeyEnv")} name="apiKeyEnv" defaultValue={c?.apiKeyEnv ?? ""} hint={t("apiKeyEnvHint")} />
      </div>
      <Field text label={t("note")} name="note" defaultValue={c?.note ?? ""} />
      <Check label={t("paidToPortal")} name="paidToPortal" checked={c?.paidToPortal ?? true} />
      <Check label={t("sendServiceEmail")} name="sendServiceEmail" checked={c?.sendServiceEmail ?? false} />
      <Check label={ta("active")} name="active" checked={c?.active ?? true} />
    </>
  );
}

export default async function ChannelsPage({ searchParams }: { searchParams: Promise<{ brand?: string; saved?: string; error?: string; products?: string }> }) {
  const locale = await getLocale();
  const me = await requireRole("admin");
  const [t, ta, tr] = await Promise.all([getTranslations("adminChannels"), getTranslations("admin"), getTranslations()]);
  const sp = await searchParams;
  const allowed = await allowedBrandIds(me.id);
  const brands = await db.brand.findMany({
    where: allowed === "all" ? {} : { id: { in: allowed } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  const b = brands.find((x) => x.id === sp.brand) ?? brands[0];
  if (!b) return <div className="page"><div className="card pad">{t("noBrand")}</div></div>;

  const month = currentMonth(new Date());
  const { start, end } = monthRange(month);
  const [channels, rates, stats] = await Promise.all([
    db.channel.findMany({
      where: { brandId: b.id },
      orderBy: [{ active: "desc" }, { name: "asc" }],
      include: {
        rateMaps: { include: { rate: { select: { name: true } } }, orderBy: { externalCode: "asc" } },
        syncRuns: { orderBy: { startedAt: "desc" }, take: 5 },
      },
    }),
    db.rate.findMany({ where: { brandId: b.id }, orderBy: { sort: "asc" }, select: { id: true, name: true, active: true } }),
    db.booking.groupBy({
      by: ["channelId"],
      where: { brandId: b.id, channelId: { not: null }, status: { not: "cancelled" }, arrivalAt: { gte: start, lt: end } },
      _count: { _all: true },
      _sum: { priceCents: true, commissionCents: true },
    }),
  ]);
  const statOf = (id: string) => stats.find((s) => s.channelId === id);

  // "Produkte des Portals anzeigen": the portal's own list of our products (X-Park: /api/partner/operators), read live
  // on request so the mapping can be set at any time (e.g. when ParkFlug's lots are listed later).
  const productChannel = channels.find((c) => c.id === sp.products);
  let portalProducts: { ok: true; products: PortalProduct[] } | { ok: false; error: string } | null = null;
  if (productChannel) {
    const adapter = adapterFor(productChannel.kind);
    // S3: the same checks as the automatic pull (allowed host, channel key name) before the key leaves the server
    const blocked = connectionBlocker(productChannel, process.env, adapter);
    portalProducts = blocked || !adapter?.listProducts
      ? { ok: false, error: blocked ?? "Anschluss noch nicht fertig" }
      : await adapter.listProducts({ baseUrl: productChannel.apiBaseUrl!, apiKey: process.env[productChannel.apiKeyEnv!]!, fetchImpl: fetch });
  }
  const keep = <input type="hidden" name="returnBrand" value={b.id} />;

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <h1>{tr("nav.kanaele")}</h1>
          <p>{t("intro")}</p>
        </div>
        <Link className="btn" href={`/admin/bookings/new`}>{t("addPortalBooking")}</Link>
      </div>
      <Message saved={sp.saved} error={sp.error} />

      {brands.length > 1 && (
        <nav className="ui-seg" aria-label={t("chooseBrand")}>
          {brands.map((x) => <Link key={x.id} href={`/admin/channels?brand=${x.id}`} className={x.id === b.id ? "on" : ""}>{x.name}</Link>)}
        </nav>
      )}

      {channels.length === 0 && (
        <div className="card pad ui-meta">{t("noChannel", { brand: b.name })}</div>
      )}

      {channels.map((c) => {
        const s = statOf(c.id);
        const gross = s?._sum.priceCents ?? 0;
        const commission = s?._sum.commissionCents ?? 0;
        return (
          <section key={c.id} className="card pad ui-stack">
            <div className="ui-sec-t" style={{ marginBottom: 0 }}>
              <span className="big">{c.name}</span>
              <span className="ui-chips" style={{ marginTop: 0 }}>
                <span className="ui-chip info">{t.has(`kind_${c.kind}`) ? t(`kind_${c.kind}`) : c.kind}</span>
                <span className="ui-chip">{t("commissionChip", { pct: formatPercentBp(c.commissionBp) })}</span>
                <span className="ui-chip">{c.paidToPortal ? t("paysPortal") : t("paysOnSite")}</span>
                {c.sendServiceEmail && <span className="ui-chip ok">{t("serviceEmail")}</span>}
                <span className={`ui-chip ${c.active ? "ok" : "warn"}`}>{c.active ? ta("active") : t("off")}</span>
              </span>
            </div>
            <span className="ui-meta">
              {t.has(`intake_${c.intake}`) ? t(`intake_${c.intake}`) : c.intake} ·{" "}
              {t("monthStats", { n: s?._count._all ?? 0, gross: formatAmount(gross, locale), commission: formatAmount(commission, locale), net: formatAmount(gross - commission, locale) })} ·{" "}
              <Link href={`/admin/channels/${c.id}`}>{t("statementLink")}</Link>
            </span>

            {c.intake === "API_PULL" && (() => {
              const blocker = syncBlocker(c, process.env, adapterFor(c.kind));
              return (
                <details className="ui-details" open={!!c.lastSyncAt && c.lastSyncOk === false}>
                  <summary>
                    {t("autoPull")}{" "}
                    {blocker ? <span className="ui-chip warn">{t("notReady")}</span>
                      : c.lastSyncAt ? <span className={`ui-chip ${c.lastSyncOk ? "ok" : "warn"}`}>{c.lastSyncOk ? t("ok") : t("error")} · {formatDateTime(c.lastSyncAt, locale)}</span>
                      : <span className="ui-chip info">{t("ready")}</span>}
                  </summary>
                  <div className="ui-stack" style={{ paddingTop: 10 }}>
                    {blocker && <div className="ui-banner">⚠ {blocker}</div>}
                    {c.lastSyncError && <span className="ui-meta">{t("lastError", { error: c.lastSyncError })}</span>}
                    <span className="ui-meta">{t("pullInfo")}{c.syncCursor ? ` ${t("cursor", { date: formatDateTime(new Date(c.syncCursor), locale) })}` : ""}</span>
                    {c.syncRuns.map((r) => {
                      const det = (Array.isArray(r.details) ? r.details : []) as { ref: string | null; action: string; reason?: string }[];
                      const problems = det.filter((d) => d.action === "error" || d.action === "conflict" || d.action === "warning");
                      return (
                        <div key={r.id} className="ui-kv">
                          <span>
                            {formatDateTime(r.startedAt, locale)} · {r.trigger === "manual" ? t("triggerManual") : t("triggerAuto")}
                            <div className="ui-meta">{r.error && r.fetched === 0 ? r.error : runSummary(r)}</div>
                            {problems.map((d, i) => <div key={i} className="ui-meta">⚠ {d.ref ?? "?"}: <ServerText text={d.reason} /></div>)}
                          </span>
                          <span className={`ui-chip ${r.ok ? "ok" : "warn"}`} style={{ alignSelf: "flex-start" }}>{r.ok ? t("ok") : t("error")}</span>
                        </div>
                      );
                    })}
                    <form action={syncChannelNowAction}>
                      <input type="hidden" name="id" value={c.id} />
                      {keep}
                      <button className="btn soft" type="submit">{t("pullNow")}</button>
                    </form>
                  </div>
                </details>
              );
            })()}

            <details className="ui-details">
              <summary>{t("editSettings")}</summary>
              <form action={updateChannelAction} className="ui-stack" style={{ paddingTop: 10 }}>
                <input type="hidden" name="id" value={c.id} />
                {keep}
                <ChannelFields c={c} />
                <div><button className="btn" type="submit">{ta("save")}</button></div>
              </form>
            </details>

            <details className="ui-details">
              <summary>{t("rateMapTitle", { n: c.rateMaps.length })}</summary>
              <div className="ui-stack" style={{ paddingTop: 10 }}>
                <span className="ui-meta">{t("rateMapHint")}</span>
                {adapterFor(c.kind)?.listProducts && (
                  productChannel?.id === c.id && portalProducts ? (
                    portalProducts.ok ? (
                      portalProducts.products.length === 0 ? <span className="ui-meta">{t("productsNone")}</span> : (
                        <div className="ui-stack" style={{ gap: 4 }}>
                          <span className="ui-meta">{t("productsFound", { n: portalProducts.products.length })}</span>
                          {portalProducts.products.map((p) => {
                            const mapped = c.rateMaps.find((m) => m.externalCode === p.id);
                            return (
                              <div key={p.id} className="ui-kv">
                                <span><span className="ui-code">{p.id}</span> {p.name}{p.operator ? ` · ${p.operator}` : ""}</span>
                                <span className={`ui-chip ${mapped ? "ok" : "warn"}`}>{mapped ? `→ ${mapped.rate.name}` : t("productUnmapped")}</span>
                              </div>
                            );
                          })}
                        </div>
                      )
                    ) : <div className="ui-banner">⚠ <ServerText text={portalProducts.error} /></div>
                  ) : (
                    <div><Link className="btn soft sm" href={`/admin/channels?brand=${b.id}&products=${c.id}`}>{t("productsLoad")}</Link></div>
                  )
                )}
                {c.rateMaps.map((m) => (
                  <form key={m.id} action={deleteRateMapAction} className="ui-kv">
                    <input type="hidden" name="id" value={m.id} />
                    {keep}
                    <span><span className="ui-code">{m.externalCode}</span> → {m.rate.name}</span>
                    <button className="btn soft sm" type="submit">{t("remove")}</button>
                  </form>
                ))}
                <form action={addRateMapAction} className="ui-kgrid">
                  <input type="hidden" name="channelId" value={c.id} />
                  {keep}
                  {productChannel?.id === c.id && portalProducts?.ok && portalProducts.products.length > 0 ? (
                    <label className="ui-field">
                      <span>{t("externalCode")}</span>
                      <select className="ui-inp" name="externalCode">
                        {portalProducts.products.map((p) => <option key={p.id} value={p.id}>{p.id} · {p.name}</option>)}
                      </select>
                    </label>
                  ) : <Field text label={t("externalCode")} name="externalCode" required />}
                  <label className="ui-field">
                    <span>{t("ourRate")}</span>
                    <select className="ui-inp" name="rateId">
                      {rates.map((r) => <option key={r.id} value={r.id}>{r.name}{r.active ? "" : ` (${ta("inactive")})`}</option>)}
                    </select>
                  </label>
                  <div><button className="btn soft" type="submit">{t("assign")}</button></div>
                </form>
              </div>
            </details>
          </section>
        );
      })}

      <form action={createChannelAction} className="card pad ui-stack">
        <input type="hidden" name="brandId" value={b.id} />
        {keep}
        <div className="ui-sec-t" style={{ marginBottom: 0 }}>{t("newChannel", { brand: b.name })}</div>
        <ChannelFields />
        <div><button className="btn" type="submit">{t("createChannel")}</button></div>
      </form>
    </div>
  );
}
