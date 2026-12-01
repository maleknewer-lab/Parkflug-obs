import Link from "next/link";
import { campaignAction, saveCouponAction, stopCampaignAction } from "@/app/actions/marketing";
import { db } from "@/lib/db";
import { AUDIENCE_LABEL, DEFAULT_BODY, DEFAULT_SUBJECT, fillOffer, PLACEHOLDERS, type Audience } from "@/lib/marketing";
import { audienceFor, offerValues } from "@/lib/marketing-server";
import { dateColumnKey, toBerlinLocalInput } from "@/lib/pricing";
import { requireRole } from "@/lib/session";
import { Message } from "../rates/ui";

// "Angebote senden" (admin only), like docs/ui-html/marketing.html: KPIs, new period offer (creates its
// coupon and sends it by e-mail in batches), coupons with travel period / validity / use limit, sent offers.
export const dynamic = "force-dynamic";

const deKey = (d: Date | null) => (d ? dateColumnKey(d).split("-").reverse().join(".") : "");
const deBerlin = (d: Date | null) => (d ? toBerlinLocalInput(d).slice(0, 10).split("-").reverse().join(".") : "");
const inputDay = (d: Date | null, berlin: boolean) => (d ? (berlin ? toBerlinLocalInput(d).slice(0, 10) : dateColumnKey(d)) : "");
const STATUS: Record<string, [string, string]> = {
  queued: ["wartet", "info"],
  sending: ["wird gesendet", "amber"],
  done: ["gesendet", "ok"],
  cancelled: ["gestoppt", "warn"],
};

export default async function MarketingPage({ searchParams }: { searchParams: Promise<{ brand?: string; saved?: string; error?: string }> }) {
  await requireRole("admin");
  const sp = await searchParams;
  const now = new Date();
  const brands = await db.brand.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
  const b = brands.find((x) => x.id === sp.brand) ?? brands[0];
  if (!b) return <div className="page"><div className="card pad">Noch keine Marke angelegt.</div></div>;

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
          <h1>Angebote senden</h1>
          <p>Ein Angebot je Zeitraum: Rabatt-Code für die Reise in diesem Zeitraum, per E-Mail an Ihre Kunden.</p>
        </div>
      </div>
      <Message saved={sp.saved} error={sp.error} />

      {brands.length > 1 && (
        <nav className="ui-seg" aria-label="Marke wählen">
          {brands.map((x) => <Link key={x.id} href={`/admin/marketing?brand=${x.id}`} className={x.id === b.id ? "on" : ""}>{x.name}</Link>)}
        </nav>
      )}

      <div className="kpis">
        <div className="card kpi"><span className="l">Kunden gesamt</span><span className="v num">{aud.total}</span><span className="s">mit Buchung bei {b.name}</span></div>
        <div className="card kpi hero"><span className="l">E-Mail erlaubt</span><span className="v num">{aud.recipients.length}</span><span className="s">Website-Kunden, nicht abgemeldet</span></div>
        <div className="card kpi"><span className="l">Ohne Hinweis</span><span className="v num">{aud.noNotice}</span><span className="s">nur Telefon/Partner-Buchungen</span></div>
        <div className="card kpi"><span className="l">Abgemeldet</span><span className="v num">{aud.optOut}</span><span className="s">bekommen keine Werbung</span></div>
      </div>

      <form action={campaignAction} className="card pad ui-stack">
        <input type="hidden" name="brandId" value={b.id} />
        {keep}
        <div className="ui-sec-t" style={{ marginBottom: 0 }}>Neue Aktion (Angebot für einen Zeitraum)</div>
        <div className="ui-kgrid">
          <label className="ui-field"><span>Name der Aktion</span><input className="ui-inp" name="name" required maxLength={40} placeholder="z. B. Sommer 2027" /></label>
          <label className="ui-field"><span>Rabatt (%)</span><input className="ui-inp ui-mono" name="pct" defaultValue="10" inputMode="numeric" required /></label>
          <label className="ui-field"><span>Reisezeitraum von (Anreise)</span><input className="ui-inp" type="date" name="arrivalFrom" /></label>
          <label className="ui-field"><span>Reisezeitraum bis</span><input className="ui-inp" type="date" name="arrivalTo" /></label>
          <label className="ui-field"><span>Code buchbar bis</span><input className="ui-inp" type="date" name="validUntil" required /></label>
          <label className="ui-field"><span>Max. Einlösungen (leer = unbegrenzt)</span><input className="ui-inp ui-mono" name="maxUses" inputMode="numeric" /></label>
          <label className="ui-field"><span>Empfänger</span>
            <select className="ui-inp" name="audience" defaultValue="all">
              {audiences.map(([a, n]) => <option key={a} value={a}>{AUDIENCE_LABEL[a]}{a === "inactive" ? " (Monate rechts)" : ""} · {n}</option>)}
            </select>
          </label>
          <label className="ui-field"><span>Lange nicht gebucht: seit Monaten</span><input className="ui-inp ui-mono" name="inactiveMonths" defaultValue="6" inputMode="numeric" /></label>
        </div>
        <label className="ui-field"><span>Betreff</span><input className="ui-inp" name="subject" defaultValue={DEFAULT_SUBJECT} required maxLength={120} /></label>
        <label className="ui-field"><span>Text</span><textarea className="ui-inp" name="body" rows={7} defaultValue={DEFAULT_BODY} required /></label>
        <span className="ui-meta">Platzhalter: {PLACEHOLDERS.join(" ")} · Der Code wird automatisch angelegt. Jede E-Mail enthält „Jetzt buchen“ und den Abmeldelink. Gesendet wird nur an Website-Kunden, die nicht widersprochen haben (UWG § 7 Abs. 3); im Testmodus der Marke nur an die Testempfänger.</span>
        <details className="ui-details">
          <summary>Vorschau (Beispiel)</summary>
          <div className="ui-preview">
            <b>{fillOffer(DEFAULT_SUBJECT, example)}</b>
            <p>{fillOffer(DEFAULT_BODY, example)}</p>
            <span className="ui-meta">[Jetzt buchen] · Keine Angebote mehr? Abmelden</span>
          </div>
        </details>
        <label className="ui-check"><input type="checkbox" name="confirm" /><span>Text, Rabatt und Empfänger geprüft – jetzt senden</span></label>
        <div className="ui-btn-row">
          <button className="btn" type="submit" name="intent" value="send">Aktion anlegen &amp; senden</button>
          <button className="btn soft" type="submit" name="intent" value="test">Test an mich</button>
        </div>
      </form>

      <section className="card pad ui-stack">
        <div className="ui-sec-t" style={{ marginBottom: 0 }}>Gesendete Aktionen</div>
        {campaigns.length === 0 && <span className="ui-meta">Noch keine Aktion gesendet.</span>}
        {campaigns.map((c) => {
          const [label, tone] = STATUS[c.status] ?? [c.status, ""];
          return (
            <form key={c.id} action={stopCampaignAction} className="ui-kv">
              <input type="hidden" name="id" value={c.id} />
              {keep}
              <span>
                <b>{c.name}</b> · <span className="ui-code">{c.coupon.code}</span> · {c.coupon.value} %
                <span className="ui-meta"> · {AUDIENCE_LABEL[c.audience as Audience] ?? c.audience} · angelegt {deBerlin(c.createdAt)}</span>
                <div className="ui-meta">
                  {stat(c.id, "sent")} gesendet · {stat(c.id, "skipped")} übersprungen (Testmodus) · {stat(c.id, "failed")} Fehler · geplant {c.recipients} · eingelöst {c.coupon._count.bookings}
                </div>
              </span>
              <span className="ui-btn-row">
                <span className={`ui-chip ${tone}`}>{label}</span>
                {["queued", "sending"].includes(c.status) && <button className="btn soft sm" type="submit">Stoppen</button>}
              </span>
            </form>
          );
        })}
      </section>

      <section className="card pad ui-stack">
        <div className="ui-sec-t" style={{ marginBottom: 0 }}>Gutscheine ({coupons.length})</div>
        <span className="ui-meta">Rabatt in %, gilt auf den ganzen Preis (nicht mit dem Stammkunden-Rabatt kombinierbar, der größere gewinnt). Reisezeitraum = erlaubte Anreisetage; Einlösungen zählen nicht stornierte Buchungen.</span>
        {coupons.map((c) => {
          const expired = c.validUntil !== null && c.validUntil < now;
          const full = c.maxUses !== null && c._count.bookings >= c.maxUses;
          return (
            <details key={c.id} className="ui-details ui-season">
              <summary>
                <span className="ui-code">{c.code}</span>&nbsp;· {c.kind === "PERCENT" ? `${c.value} %` : `${(c.value / 100).toFixed(2).replace(".", ",")} €`}
                <span className="ui-meta">
                  &nbsp;· {c.brandId ? b.name : "alle Marken"}
                  {c.arrivalFrom || c.arrivalTo ? ` · Reise ${deKey(c.arrivalFrom) || "…"} – ${deKey(c.arrivalTo) || "…"}` : ""}
                  {c.validUntil ? ` · bis ${deBerlin(c.validUntil)}` : ""}
                  {` · ${c._count.bookings}${c.maxUses !== null ? `/${c.maxUses}` : ""} eingelöst`}
                </span>
                &nbsp;<span className={`ui-chip ${!c.active || expired || full ? "warn" : "ok"}`}>{!c.active ? "aus" : expired ? "abgelaufen" : full ? "aufgebraucht" : "aktiv"}</span>
              </summary>
              <form action={saveCouponAction} className="ui-kgrid" style={{ paddingTop: 8 }}>
                <input type="hidden" name="id" value={c.id} />
                <input type="hidden" name="brandId" value={c.brandId ?? ""} />
                {keep}
                <label className="ui-field"><span>Rabatt (%)</span><input className="ui-inp ui-mono" name="pct" defaultValue={c.value} inputMode="numeric" /></label>
                <label className="ui-field"><span>Reise von</span><input className="ui-inp" type="date" name="arrivalFrom" defaultValue={inputDay(c.arrivalFrom, false)} /></label>
                <label className="ui-field"><span>Reise bis</span><input className="ui-inp" type="date" name="arrivalTo" defaultValue={inputDay(c.arrivalTo, false)} /></label>
                <label className="ui-field"><span>Gültig ab</span><input className="ui-inp" type="date" name="validFrom" defaultValue={inputDay(c.validFrom, true)} /></label>
                <label className="ui-field"><span>Buchbar bis</span><input className="ui-inp" type="date" name="validUntil" defaultValue={inputDay(c.validUntil, true)} /></label>
                <label className="ui-field"><span>Max. Einlösungen</span><input className="ui-inp ui-mono" name="maxUses" defaultValue={c.maxUses ?? ""} placeholder="unbegrenzt" inputMode="numeric" /></label>
                <label className="ui-check"><input type="checkbox" name="active" defaultChecked={c.active} /><span>aktiv</span></label>
                <div><button className="btn soft sm" type="submit">Speichern</button></div>
              </form>
            </details>
          );
        })}
        <form action={saveCouponAction} className="ui-kgrid" style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
          {keep}
          <label className="ui-field"><span>Neuer Code</span><input className="ui-inp ui-mono" name="code" required placeholder="z. B. WINTER15" /></label>
          <label className="ui-field"><span>Marke</span>
            <select className="ui-inp" name="brandId" defaultValue={b.id}>
              <option value={b.id}>{b.name}</option>
              <option value="">Alle Marken</option>
            </select>
          </label>
          <label className="ui-field"><span>Rabatt (%)</span><input className="ui-inp ui-mono" name="pct" required inputMode="numeric" /></label>
          <label className="ui-field"><span>Reise von</span><input className="ui-inp" type="date" name="arrivalFrom" /></label>
          <label className="ui-field"><span>Reise bis</span><input className="ui-inp" type="date" name="arrivalTo" /></label>
          <label className="ui-field"><span>Buchbar bis</span><input className="ui-inp" type="date" name="validUntil" /></label>
          <label className="ui-field"><span>Max. Einlösungen</span><input className="ui-inp ui-mono" name="maxUses" placeholder="unbegrenzt" inputMode="numeric" /></label>
          <div><button className="btn" type="submit">Gutschein anlegen</button></div>
        </form>
      </section>
    </div>
  );
}
