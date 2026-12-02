import Link from "next/link";
import { addRateMapAction, createChannelAction, deleteRateMapAction, syncChannelNowAction, updateChannelAction } from "@/app/actions/channels";
import { adapterFor, syncBlocker } from "@/lib/channels/adapters";
import { runSummary } from "@/lib/channels/sync";
import { formatBerlin } from "@/lib/pricing/dates";
import { allowedBrandIds } from "@/lib/booking/auth";
import { CHANNEL_KINDS, formatPercentBp, INTAKES, INTAKE_LABEL, KIND_LABEL, type ChannelKind, type Intake } from "@/lib/channels";
import { db } from "@/lib/db";
import { currentMonth, monthRange } from "@/lib/invoices/list";
import { formatEuro } from "@/lib/rates/form";
import { requireRole } from "@/lib/session";
import { Check, Field, Message } from "../rates/ui";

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
  return (
    <>
      <div className="ui-kgrid">
        <Field text label="Name" name="name" defaultValue={c?.name} required hint="z. B. Parkos, X-Park" />
        <label className="ui-field">
          <span>Art</span>
          <select className="ui-inp" name="kind" defaultValue={c?.kind ?? "PORTAL"}>
            {CHANNEL_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </label>
        <label className="ui-field">
          <span>Eingang der Buchungen</span>
          <select className="ui-inp" name="intake" defaultValue={c?.intake ?? "MANUAL"}>
            {INTAKES.map((i) => <option key={i} value={i}>{INTAKE_LABEL[i]}</option>)}
          </select>
        </label>
        <Field text label="Provision (%)" name="commission" defaultValue={c ? formatPercentBp(c.commissionBp) : ""} hint="vom Bruttopreis, z. B. 20" />
        <Field text label="API-Adresse (optional)" name="apiBaseUrl" defaultValue={c?.apiBaseUrl ?? ""} hint="nur https://, für Pull" />
        <Field text label="Variable mit dem API-Schlüssel" name="apiKeyEnv" defaultValue={c?.apiKeyEnv ?? ""} hint="nur der NAME, z. B. XPARK_API_KEY_DUS – der Schlüssel selbst kommt in die Server-Umgebung" />
      </div>
      <Field text label="Notiz (optional)" name="note" defaultValue={c?.note ?? ""} />
      <Check label="Kunde zahlt an das Portal (Buchung „bezahlt – Partner“, der Fahrer kassiert nichts)" name="paidToPortal" checked={c?.paidToPortal ?? true} />
      <Check label="Unsere Service-E-Mail an den Kunden senden (Bestätigung mit QR-Code und Anfahrt, keine Werbung)" name="sendServiceEmail" checked={c?.sendServiceEmail ?? false} />
      <Check label="aktiv" name="active" checked={c?.active ?? true} />
    </>
  );
}

export default async function ChannelsPage({ searchParams }: { searchParams: Promise<{ brand?: string; saved?: string; error?: string }> }) {
  const me = await requireRole("admin");
  const sp = await searchParams;
  const allowed = await allowedBrandIds(me.id);
  const brands = await db.brand.findMany({
    where: allowed === "all" ? {} : { id: { in: allowed } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  const b = brands.find((x) => x.id === sp.brand) ?? brands[0];
  if (!b) return <div className="page"><div className="card pad">Noch keine Marke angelegt.</div></div>;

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
  const keep = <input type="hidden" name="returnBrand" value={b.id} />;

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <h1>Kanäle</h1>
          <p>
            Portale und X-Park, auf denen die Marke gelistet ist. Portal-Buchungen behalten den Preis des Portals (unsere
            Preislisten rechnen ihn nicht neu); Provision und Netto stehen in der Monatsabrechnung.
          </p>
        </div>
        <Link className="btn" href={`/admin/bookings/new`}>+ Portal-Buchung eintragen</Link>
      </div>
      <Message saved={sp.saved} error={sp.error} />

      {brands.length > 1 && (
        <nav className="ui-seg" aria-label="Marke wählen">
          {brands.map((x) => <Link key={x.id} href={`/admin/channels?brand=${x.id}`} className={x.id === b.id ? "on" : ""}>{x.name}</Link>)}
        </nav>
      )}

      {channels.length === 0 && (
        <div className="card pad ui-meta">{b.name} hat noch keinen Kanal. Unten den ersten Kanal anlegen (z. B. Parkos oder X-Park).</div>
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
                <span className="ui-chip info">{KIND_LABEL[c.kind as ChannelKind] ?? c.kind}</span>
                <span className="ui-chip">{formatPercentBp(c.commissionBp)} % Provision</span>
                <span className="ui-chip">{c.paidToPortal ? "zahlt an Portal" : "zahlt vor Ort"}</span>
                {c.sendServiceEmail && <span className="ui-chip ok">Service-E-Mail</span>}
                <span className={`ui-chip ${c.active ? "ok" : "warn"}`}>{c.active ? "aktiv" : "aus"}</span>
              </span>
            </div>
            <span className="ui-meta">
              {INTAKE_LABEL[c.intake as Intake] ?? c.intake} · diesen Monat (Anreise): {s?._count._all ?? 0} Buchungen · brutto {formatEuro(gross)} € ·
              Provision {formatEuro(commission)} € · netto {formatEuro(gross - commission)} € ·{" "}
              <Link href={`/admin/channels/${c.id}`}>Monatsabrechnung →</Link>
            </span>

            {c.intake === "API_PULL" && (() => {
              const blocker = syncBlocker(c, process.env, adapterFor(c.kind));
              return (
                <details className="ui-details" open={!!c.lastSyncAt && c.lastSyncOk === false}>
                  <summary>
                    Automatischer Abruf{" "}
                    {blocker ? <span className="ui-chip warn">nicht bereit</span>
                      : c.lastSyncAt ? <span className={`ui-chip ${c.lastSyncOk ? "ok" : "warn"}`}>{c.lastSyncOk ? "ok" : "Fehler"} · {formatBerlin(c.lastSyncAt)}</span>
                      : <span className="ui-chip info">bereit</span>}
                  </summary>
                  <div className="ui-stack" style={{ paddingTop: 10 }}>
                    {blocker && <div className="ui-banner">⚠ {blocker}</div>}
                    {c.lastSyncError && <span className="ui-meta">Letzter Fehler: {c.lastSyncError}</span>}
                    <span className="ui-meta">Abruf alle ~5 Minuten (Cron /api/cron/channels). Neue, geänderte und stornierte Buchungen werden übernommen; der Preis des Portals bleibt.{c.syncCursor ? ` Stand: Änderungen seit ${formatBerlin(new Date(c.syncCursor))}.` : ""}</span>
                    {c.syncRuns.map((r) => {
                      const det = (Array.isArray(r.details) ? r.details : []) as { ref: string | null; action: string; reason?: string }[];
                      const problems = det.filter((d) => d.action === "error");
                      return (
                        <div key={r.id} className="ui-kv">
                          <span>
                            {formatBerlin(r.startedAt)} · {r.trigger === "manual" ? "von Hand" : "automatisch"}
                            <div className="ui-meta">{r.error && r.fetched === 0 ? r.error : runSummary(r)}</div>
                            {problems.map((d, i) => <div key={i} className="ui-meta">⚠ {d.ref ?? "?"}: {d.reason}</div>)}
                          </span>
                          <span className={`ui-chip ${r.ok ? "ok" : "warn"}`} style={{ alignSelf: "flex-start" }}>{r.ok ? "ok" : "Fehler"}</span>
                        </div>
                      );
                    })}
                    <form action={syncChannelNowAction}>
                      <input type="hidden" name="id" value={c.id} />
                      {keep}
                      <button className="btn soft" type="submit">Jetzt abrufen</button>
                    </form>
                  </div>
                </details>
              );
            })()}

            <details className="ui-details">
              <summary>Einstellungen bearbeiten</summary>
              <form action={updateChannelAction} className="ui-stack" style={{ paddingTop: 10 }}>
                <input type="hidden" name="id" value={c.id} />
                {keep}
                <ChannelFields c={c} />
                <div><button className="btn" type="submit">Speichern</button></div>
              </form>
            </details>

            <details className="ui-details">
              <summary>Produkte des Portals → unsere Tarife ({c.rateMaps.length})</summary>
              <div className="ui-stack" style={{ paddingTop: 10 }}>
                <span className="ui-meta">Für den automatischen Import: welcher Produkt- bzw. Parkplatz-Code des Portals zu welchem Tarif gehört. Bei der manuellen Eingabe wählt das Büro den Tarif selbst.</span>
                {c.rateMaps.map((m) => (
                  <form key={m.id} action={deleteRateMapAction} className="ui-kv">
                    <input type="hidden" name="id" value={m.id} />
                    {keep}
                    <span><span className="ui-code">{m.externalCode}</span> → {m.rate.name}</span>
                    <button className="btn soft sm" type="submit">Entfernen</button>
                  </form>
                ))}
                <form action={addRateMapAction} className="ui-kgrid">
                  <input type="hidden" name="channelId" value={c.id} />
                  {keep}
                  <Field text label="Produktcode des Portals" name="externalCode" required />
                  <label className="ui-field">
                    <span>Unser Tarif</span>
                    <select className="ui-inp" name="rateId">
                      {rates.map((r) => <option key={r.id} value={r.id}>{r.name}{r.active ? "" : " (inaktiv)"}</option>)}
                    </select>
                  </label>
                  <div><button className="btn soft" type="submit">Zuordnen</button></div>
                </form>
              </div>
            </details>
          </section>
        );
      })}

      <form action={createChannelAction} className="card pad ui-stack">
        <input type="hidden" name="brandId" value={b.id} />
        {keep}
        <div className="ui-sec-t" style={{ marginBottom: 0 }}>Neuer Kanal für {b.name}</div>
        <ChannelFields />
        <div><button className="btn" type="submit">Kanal anlegen</button></div>
      </form>
    </div>
  );
}
