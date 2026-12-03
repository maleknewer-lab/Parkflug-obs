import Link from "next/link";
import {
  adjustPriceTableAction,
  createSeasonAction,
  deleteSeasonAction,
  deleteSeasonTableAction,
  moveSeasonUpAction,
  savePriceTableAction,
  saveSeasonAction,
  updateBrandDynamicAction,
  updateBrandShuttleCapAction,
} from "@/app/actions/rates";
import { dateColumnKey, MAX_TIERS, readTiers, seasonCalendar } from "@/lib/pricing";
import { formatEuro } from "@/lib/rates/form";
import { Check, Field, LOT_LABEL, SERVICE_LABEL } from "./ui";

// Phase 7 parts of "Tarife & Preise" (docs/ui-html/tarife.html: "Saisons & Zeiträume", rate cards with
// Grundpreis / season tabs and "Alle + %", "Preisautomatik nach Auslastung"). Server components only.

type Range = { startDate: Date; endDate: Date; yearly: boolean };
export type SeasonRow = { id: string; name: string; color: string | null; active: boolean; priority: number; ranges: Range[] };
type Table = { seasonId: string | null; dayPriceCents: number[]; extraDayCents: number };
export type RateRow = {
  id: string;
  name: string;
  active: boolean;
  publicVisible: boolean;
  service: keyof typeof SERVICE_LABEL;
  lotType: keyof typeof LOT_LABEL;
  location: { name: string; capacity: number };
  priceTables: Table[];
};

/** Status chips of a rate: active / inactive, and whether visitors can book it on the booking page. */
export function RateChips({ rate }: { rate: { name: string; active: boolean; publicVisible: boolean } }) {
  const placeholder = /^\s*\[PLACEHOLDER\]/i.test(rate.name);
  return (
    <>
      <span className={`ui-chip ${rate.active ? "ok" : "warn"}`}>{rate.active ? "aktiv" : "inaktiv"}</span>
      {rate.active && !rate.publicVisible && <span className="ui-chip">nur intern</span>}
      {placeholder && <span className="ui-chip warn" title="Namen ändern, sonst nie auf der Buchungsseite">Platzhalter-Name · nicht öffentlich</span>}
    </>
  );
}

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const DEFAULT_COLOR = "#7b8494";
const deDate = (d: Date) => dateColumnKey(d).split("-").reverse().join(".");
const deDay = (d: Date) => deDate(d).slice(0, 6);

function rangeText(r: Range): string {
  return r.yearly ? `${deDay(r.startDate)} – ${deDay(r.endDate)} (jedes Jahr)` : `${deDate(r.startDate)} – ${deDate(r.endDate)}`;
}

/** Hidden fields that keep the admin on the same brand (and season tab) after saving. */
function Keep({ brandId, seasonId }: { brandId: string; seasonId?: string | null }) {
  return (
    <>
      <input type="hidden" name="returnBrand" value={brandId} />
      {seasonId && <input type="hidden" name="returnSeason" value={seasonId} />}
    </>
  );
}

export function SeasonsCard({ brandId, seasons, selected, now }: { brandId: string; seasons: SeasonRow[]; selected: string | null; now: Date }) {
  // 12-month bar from the first day of this month: one row per season, blocks where that season WINS
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const days = 365;
  const cal = seasonCalendar(
    seasons.map((s) => ({ ...s, ranges: s.ranges.map((r) => ({ start: dateColumnKey(r.startDate), end: dateColumnKey(r.endDate), yearly: r.yearly })) })),
    start,
    days,
  );
  const blocks = (id: string) => {
    const out: { from: number; len: number }[] = [];
    cal.forEach((d, i) => {
      if (d.seasonId !== id) return;
      const last = out[out.length - 1];
      if (last && last.from + last.len === i) last.len++;
      else out.push({ from: i, len: 1 });
    });
    return out;
  };
  const todayPct = ((now.getTime() - start.getTime()) / 86_400_000 / days) * 100;
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = (start.getUTCMonth() + i) % 12;
    const y = start.getUTCFullYear() + Math.floor((start.getUTCMonth() + i) / 12);
    return m === 0 ? `${MONTHS[m]} ${String(y).slice(2)}` : MONTHS[m];
  });
  const freeDays = cal.filter((d) => d.seasonId === null).length;

  return (
    <section className="card pad ui-stack">
      <div className="ui-sec-t" style={{ marginBottom: 0 }}>Saisons &amp; Zeiträume</div>
      <span className="ui-meta">
        Maßgeblich ist das Ankunftsdatum. Überschneiden sich Saisons, gilt die obere (Reihenfolge = Priorität). Hat ein Tarif für eine Saison keine eigene Preisliste, gilt sein Grundpreis.
      </span>

      {seasons.length > 0 && (
        <div>
          <div className="ui-legend">
            {seasons.map((s) => (
              <span key={s.id} className={s.active ? "" : "ui-dim"}>
                <i style={{ background: s.color ?? DEFAULT_COLOR }} />
                {s.name}
                {s.active ? "" : " (aus)"}
              </span>
            ))}
          </div>
          <div className="ui-scal" style={{ height: Math.max(1, seasons.length) * 14 + 6 }} role="img" aria-label="Saisonkalender der nächsten 12 Monate">
            {seasons.map((s, row) =>
              blocks(s.id).map((b) => (
                <div
                  key={`${s.id}-${b.from}`}
                  className="ui-scal-b"
                  style={{ left: `${(b.from / days) * 100}%`, width: `${(b.len / days) * 100}%`, top: row * 14 + 3, background: s.color ?? DEFAULT_COLOR }}
                  title={`${s.name}: ${cal[b.from].key.split("-").reverse().join(".")} – ${cal[b.from + b.len - 1].key.split("-").reverse().join(".")}`}
                />
              )),
            )}
            <div className="ui-scal-now" style={{ left: `${todayPct}%` }} title="heute" />
          </div>
          <div className="ui-scal-m">{months.map((m, i) => <span key={i}>{m}</span>)}</div>
          <div className="ui-meta" style={{ marginTop: 6 }}>
            {freeDays === 0 ? "Jeder Tag der nächsten 12 Monate hat eine Saison." : `${freeDays} Tage ohne Saison: dort gilt der Grundpreis.`}
          </div>
        </div>
      )}

      {seasons.map((s, i) => (
        <form key={s.id} action={saveSeasonAction} className="ui-season">
          <input type="hidden" name="id" value={s.id} />
          <Keep brandId={brandId} seasonId={selected} />
          <div className="ui-inline">
            <input type="color" name="color" defaultValue={s.color ?? DEFAULT_COLOR} className="ui-color" aria-label="Farbe" />
            <input className="ui-inp" name="name" defaultValue={s.name} aria-label="Name der Saison" style={{ maxWidth: 240 }} required />
            <label className="ui-check"><input type="checkbox" name="active" defaultChecked={s.active} /><span>aktiv</span></label>
            <span style={{ flex: 1 }} />
            {i > 0 && <button className="btn soft sm" formAction={moveSeasonUpAction} title="Höhere Priorität">↑</button>}
          </div>
          {[...s.ranges, null].map((r, n) => (
            <div key={n} className="ui-inline">
              <input className="ui-inp" type="date" name={`from_${n}`} defaultValue={r ? dateColumnKey(r.startDate) : ""} aria-label="von" style={{ width: "auto" }} />
              <span className="ui-meta">bis</span>
              <input className="ui-inp" type="date" name={`to_${n}`} defaultValue={r ? dateColumnKey(r.endDate) : ""} aria-label="bis" style={{ width: "auto" }} />
              <label className="ui-check"><input type="checkbox" name={`yearly_${n}`} defaultChecked={r ? r.yearly : true} /><span>jedes Jahr</span></label>
              {r ? <span className="ui-meta">{rangeText(r)}</span> : <span className="ui-meta">+ weiterer Zeitraum (leer lassen = keiner)</span>}
            </div>
          ))}
          <span className="ui-meta">Zeitraum entfernen: beide Daten leeren und speichern. „Jedes Jahr“: nur Tag und Monat zählen (01.11. – 31.03. geht über Neujahr).</span>
          <div className="ui-btn-row">
            <button className="btn sm" type="submit">Saison speichern</button>
            <details className="ui-confirm">
              <summary className="btn soft sm">Löschen</summary>
              <span className="ui-meta">Löscht die Saison und ihre Preislisten in allen Tarifen.</span>
              <button className="btn soft sm " formAction={deleteSeasonAction}>Endgültig löschen</button>
            </details>
          </div>
        </form>
      ))}

      <form action={createSeasonAction} className="ui-inline">
        <input type="hidden" name="brandId" value={brandId} />
        <Keep brandId={brandId} />
        <input type="color" name="color" defaultValue="#c0894a" className="ui-color" aria-label="Farbe" />
        <input className="ui-inp" name="name" placeholder="Neue Saison, z. B. Sommersaison" required aria-label="Name der neuen Saison" style={{ maxWidth: 280 }} />
        <button className="btn soft sm" type="submit">+ Neue Saison</button>
      </form>
    </section>
  );
}

/** One rate: tabs Grundpreis / seasons, the selected price grid, paste + "± %" helpers. */
export function RatePriceCard({ brandId, rate, seasons, selected }: { brandId: string; rate: RateRow; seasons: SeasonRow[]; selected: SeasonRow | null }) {
  const base = rate.priceTables.find((t) => t.seasonId === null) ?? null;
  const own = selected ? rate.priceTables.find((t) => t.seasonId === selected.id) ?? null : base;
  const shown = own ?? base; // a season without its own list starts with the base prices
  const seasonId = selected?.id ?? "";
  const hidden = (
    <>
      <input type="hidden" name="id" value={rate.id} />
      <input type="hidden" name="seasonId" value={seasonId} />
      <input type="hidden" name="from" value="list" />
      <Keep brandId={brandId} seasonId={selected?.id} />
    </>
  );
  const tab = (id: string | null) => `/admin/rates?brand=${brandId}${id ? `&season=${id}` : ""}#rate-${rate.id}`;

  return (
    <section id={`rate-${rate.id}`} className="card pad ui-stack" style={{ opacity: rate.active ? 1 : 0.8 }}>
      <div className="ui-sec-t" style={{ marginBottom: 0 }}>
        <div>
          <div className="big">{rate.name}</div>
          <div className="ui-meta">
            {SERVICE_LABEL[rate.service]} · {LOT_LABEL[rate.lotType]} · {rate.location.name}
            {rate.location.capacity > 0 ? ` · ${rate.location.capacity} Plätze` : ""}
          </div>
        </div>
        <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <RateChips rate={rate} />
          <Link className="btn soft sm" href={`/admin/rates/${rate.id}`}>Einstellungen</Link>
        </span>
      </div>

      {seasons.length > 0 && (
        <nav className="ui-seg" aria-label="Preisliste wählen">
          <Link href={tab(null)} className={selected ? "" : "on"}><i className="ui-dot" />Grundpreis</Link>
          {seasons.map((s) => (
            <Link key={s.id} href={tab(s.id)} className={selected?.id === s.id ? "on" : ""}>
              <i className="ui-dot" style={{ background: s.color ?? DEFAULT_COLOR }} />
              {s.name}
              {rate.priceTables.some((t) => t.seasonId === s.id) ? "" : " ·"}
            </Link>
          ))}
        </nav>
      )}

      <div className="ui-meta">
        {selected
          ? own
            ? `Preisliste „${selected.name}“: gilt bei Ankunft in dieser Saison.`
            : `„${selected.name}“ hat für diesen Tarif noch keine eigene Preisliste – es gilt der Grundpreis. Speichern oder „Aus Grundpreis + %“ legt sie an.`
          : "Grundpreis: gilt immer, wenn keine Saison zutrifft."}{" "}
        Preis für die gesamte Dauer, Anreise- und Abreisetag zählen mit.
      </div>
      {!base && <div className="ui-banner">Noch keine Grundpreise: alle 30 Felder ausfüllen, danach kann der Tarif aktiviert werden.</div>}

      {(base || !selected) && (
        <form action={savePriceTableAction} className="ui-stack">
          {hidden}
          <div className="ui-ptable">
            {Array.from({ length: 30 }, (_, i) => (
              <label key={i}>
                {i + 1} {i === 0 ? "Tag" : "Tage"}
                <input name={`d${i + 1}`} inputMode="decimal" autoComplete="off" defaultValue={shown ? formatEuro(shown.dayPriceCents[i]) : ""} />
              </label>
            ))}
            <label>
              Jeder weitere
              <input name="extra" inputMode="decimal" autoComplete="off" defaultValue={shown ? formatEuro(shown.extraDayCents) : ""} />
            </label>
          </div>
          <div><button className="btn" type="submit">{selected && !own ? `Preisliste „${selected.name}“ anlegen` : "Preise speichern"}</button></div>
        </form>
      )}

      <div className="ui-btn-row">
        {base && (
          <form action={adjustPriceTableAction} className="ui-inline">
            {hidden}
            <input type="hidden" name="source" value={selected && !own ? "base" : "self"} />
            <input className="ui-inp ui-mono" name="pct" defaultValue={selected && !own ? "20" : "5"} inputMode="decimal" aria-label="Prozent" style={{ width: 80 }} />
            <span className="ui-meta">%</span>
            <label className="ui-check"><input type="checkbox" name="roundEuro" defaultChecked /><span>auf volle Euro</span></label>
            <button className="btn soft sm" type="submit">{selected && !own ? "Aus Grundpreis + %" : "Alle ± %"}</button>
          </form>
        )}
        {selected && own && (
          <form action={deleteSeasonTableAction}>
            {hidden}
            <button className="btn soft sm" type="submit">Saisonpreisliste entfernen</button>
          </form>
        )}
      </div>

      <details className="ui-details">
        <summary>Werte einfügen (z. B. Spalte aus Excel)</summary>
        <form action={savePriceTableAction} className="ui-stack" style={{ paddingTop: 8 }}>
          {hidden}
          <textarea className="ui-inp ui-mono" name="paste" rows={5} placeholder={"15\n19\n23\n… (30 Preise, optional als 31. Wert der Preis je weiterer Tag)"} aria-label="Preise einfügen" />
          <div><button className="btn soft sm" type="submit">Eingefügte Preise speichern{selected ? ` („${selected.name}“)` : ""}</button></div>
        </form>
      </details>
    </section>
  );
}

export function DynamicPricingCard({ brand }: { brand: { id: string; dynamicPricingEnabled: boolean; dynamicPricingTiers: unknown } }) {
  const tiers = readTiers(brand.dynamicPricingTiers);
  return (
    <form action={updateBrandDynamicAction} className="card pad ui-stack">
      <input type="hidden" name="id" value={brand.id} />
      <Keep brandId={brand.id} />
      <div className="ui-sec-t" style={{ marginBottom: 0 }}>
        Preisautomatik nach Auslastung
        <span className={`ui-chip ${brand.dynamicPricingEnabled ? "ok" : ""}`}>{brand.dynamicPricingEnabled ? "aktiv" : "aus"}</span>
      </div>
      <Check label="Aktiv: Parkpreise steigen, wenn der Parkplatz im Zeitraum stark belegt ist" name="enabled" checked={brand.dynamicPricingEnabled} />
      <div className="ui-kgrid">
        {Array.from({ length: MAX_TIERS }, (_, i) => (
          <div key={i} className="ui-tier">
            <Field label={`Stufe ${i + 1}: ab Auslastung (%)`} name={`minPct_${i}`} defaultValue={tiers[i]?.minPct ?? ""} />
            <Field label="Aufschlag (%)" name={`pct_${i}`} defaultValue={tiers[i]?.surchargePct ?? ""} />
          </div>
        ))}
      </div>
      <span className="ui-meta">
        Gilt für alle neuen Buchungen (Website und Mitarbeiter; ein von Hand eingetragener Preis hat Vorrang). Maßgeblich ist die höchste Belegung des Parkplatzes an einem Tag des Aufenthalts (Plätze je Parkplatz auf der Seite Belegung). Der Aufschlag wird auf den Parkpreis der Saison gerechnet und auf volle Euro gerundet; der Kunde sieht nur den Endpreis. Leere Stufen werden ignoriert.
      </span>
      <div><button className="btn" type="submit">Speichern</button></div>
    </form>
  );
}

export function ShuttleCapCard({ brand }: { brand: { id: string; shuttleCapEnabled: boolean; shuttleCapWindowMinutes: number; shuttleCapMaxPersons: number } }) {
  return (
    <form action={updateBrandShuttleCapAction} className="card pad ui-stack">
      <input type="hidden" name="id" value={brand.id} />
      <Keep brandId={brand.id} />
      <div className="ui-sec-t" style={{ marginBottom: 0 }}>
        Shuttle-Kapazität je Zeitfenster
        <span className={`ui-chip ${brand.shuttleCapEnabled ? "ok" : ""}`}>{brand.shuttleCapEnabled ? "aktiv" : "aus (keine Grenze)"}</span>
      </div>
      <Check label="Aktiv: Online-Buchungen prüfen, ob im Zeitfenster noch Platz im Shuttle ist" name="enabled" checked={brand.shuttleCapEnabled} />
      <div className="ui-kgrid">
        <Field label="Zeitfenster (Minuten)" name="windowMinutes" defaultValue={brand.shuttleCapWindowMinutes} hint="z. B. 30" />
        <Field label="Höchstens Personen je Zeitfenster" name="maxPersons" defaultValue={brand.shuttleCapMaxPersons} hint="Anreise und Rückkehr getrennt" />
      </div>
      <span className="ui-meta">
        Nur Shuttle-Tarife. Ist ein Fenster voll, sieht der Kunde freie Zeiten am selben Tag. Buchungen durch Mitarbeiter sind nicht begrenzt.
      </span>
      <div><button className="btn" type="submit">Speichern</button></div>
    </form>
  );
}
