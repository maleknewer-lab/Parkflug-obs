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
import { useLocale, useTranslations } from "next-intl";
import { Check, Field, LOT_LABEL, SERVICE_LABEL } from "./ui";
import { formatInputAmount } from "@/lib/i18n";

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
  const t = useTranslations("adminPricing");
  const ta = useTranslations("admin");
  const placeholder = /^\s*\[PLACEHOLDER\]/i.test(rate.name);
  return (
    <>
      <span className={`ui-chip ${rate.active ? "ok" : "warn"}`}>{rate.active ? ta("active") : ta("inactive")}</span>
      {rate.active && !rate.publicVisible && <span className="ui-chip">{t("internalOnly")}</span>}
      {placeholder && <span className="ui-chip warn" title={t("placeholderTitle")}>{t("placeholderChip")}</span>}
    </>
  );
}

const DEFAULT_COLOR = "#7b8494";
const deDate = (d: Date) => dateColumnKey(d).split("-").reverse().join(".");
const deDay = (d: Date) => deDate(d).slice(0, 6);

function rangeText(r: Range, yearlyText: (range: string) => string): string {
  return r.yearly ? yearlyText(`${deDay(r.startDate)} – ${deDay(r.endDate)}`) : `${deDate(r.startDate)} – ${deDate(r.endDate)}`;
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
  const t = useTranslations("adminPricing");
  const ta = useTranslations("admin");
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
    return m === 0 ? `${t(`month${m + 1}`)} ${String(y).slice(2)}` : t(`month${m + 1}`);
  });
  const freeDays = cal.filter((d) => d.seasonId === null).length;

  return (
    <section className="card pad ui-stack">
      <div className="ui-sec-t" style={{ marginBottom: 0 }}>{t("seasonsTitle")}</div>
      <span className="ui-meta">
        {t("seasonsHint")}
      </span>

      {seasons.length > 0 && (
        <div>
          <div className="ui-legend">
            {seasons.map((s) => (
              <span key={s.id} className={s.active ? "" : "ui-dim"}>
                <i style={{ background: s.color ?? DEFAULT_COLOR }} />
                {s.name}
                {s.active ? "" : ` ${t("offParen")}`}
              </span>
            ))}
          </div>
          <div className="ui-scal" style={{ height: Math.max(1, seasons.length) * 14 + 6 }} role="img" aria-label={t("calendarAria")}>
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
            <div className="ui-scal-now" style={{ left: `${todayPct}%` }} title={t("today")} />
          </div>
          <div className="ui-scal-m">{months.map((m, i) => <span key={i}>{m}</span>)}</div>
          <div className="ui-meta" style={{ marginTop: 6 }}>
            {freeDays === 0 ? t("allDaysCovered") : t("freeDays", { n: freeDays })}
          </div>
        </div>
      )}

      {seasons.map((s, i) => (
        <form key={s.id} action={saveSeasonAction} className="ui-season">
          <input type="hidden" name="id" value={s.id} />
          <Keep brandId={brandId} seasonId={selected} />
          <div className="ui-inline">
            <input type="color" name="color" defaultValue={s.color ?? DEFAULT_COLOR} className="ui-color" aria-label={t("color")} />
            <input className="ui-inp" name="name" defaultValue={s.name} aria-label={t("seasonName")} style={{ maxWidth: 240 }} required />
            <label className="ui-check"><input type="checkbox" name="active" defaultChecked={s.active} /><span>{ta("active")}</span></label>
            <span style={{ flex: 1 }} />
            {i > 0 && <button className="btn soft sm" formAction={moveSeasonUpAction} title={t("higherPriority")}>↑</button>}
          </div>
          {[...s.ranges, null].map((r, n) => (
            <div key={n} className="ui-inline">
              <input className="ui-inp" type="date" name={`from_${n}`} defaultValue={r ? dateColumnKey(r.startDate) : ""} aria-label={t("from")} style={{ width: "auto" }} />
              <span className="ui-meta">{t("to")}</span>
              <input className="ui-inp" type="date" name={`to_${n}`} defaultValue={r ? dateColumnKey(r.endDate) : ""} aria-label={t("to")} style={{ width: "auto" }} />
              <label className="ui-check"><input type="checkbox" name={`yearly_${n}`} defaultChecked={r ? r.yearly : true} /><span>{t("everyYear")}</span></label>
              {r ? <span className="ui-meta">{rangeText(r, (range) => t("yearlyRange", { range }))}</span> : <span className="ui-meta">{t("addRange")}</span>}
            </div>
          ))}
          <span className="ui-meta">{t("rangeHint")}</span>
          <div className="ui-btn-row">
            <button className="btn sm" type="submit">{t("saveSeason")}</button>
            <details className="ui-confirm">
              <summary className="btn soft sm">{ta("delete")}</summary>
              <span className="ui-meta">{t("deleteSeasonHint")}</span>
              <button className="btn soft sm " formAction={deleteSeasonAction}>{t("deleteForever")}</button>
            </details>
          </div>
        </form>
      ))}

      <form action={createSeasonAction} className="ui-inline">
        <input type="hidden" name="brandId" value={brandId} />
        <Keep brandId={brandId} />
        <input type="color" name="color" defaultValue="#c0894a" className="ui-color" aria-label={t("color")} />
        <input className="ui-inp" name="name" placeholder={t("newSeasonPlaceholder")} required aria-label={t("newSeasonName")} style={{ maxWidth: 280 }} />
        <button className="btn soft sm" type="submit">{t("newSeason")}</button>
      </form>
    </section>
  );
}

/** One rate: tabs Grundpreis / seasons, the selected price grid, paste + "± %" helpers. */
export function RatePriceCard({ brandId, rate, seasons, selected }: { brandId: string; rate: RateRow; seasons: SeasonRow[]; selected: SeasonRow | null }) {
  const locale = useLocale();
  const t = useTranslations("adminPricing");
  const ta = useTranslations("admin");
  const base = rate.priceTables.find((x) => x.seasonId === null) ?? null;
  const own = selected ? rate.priceTables.find((x) => x.seasonId === selected.id) ?? null : base;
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
            {ta(`service_${rate.service}`)} · {ta(`lot_${rate.lotType}`)} · {rate.location.name}
            {rate.location.capacity > 0 ? ` · ${t("spaces", { n: rate.location.capacity })}` : ""}
          </div>
        </div>
        <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <RateChips rate={rate} />
          <Link className="btn soft sm" href={`/admin/rates/${rate.id}`}>{t("settings")}</Link>
        </span>
      </div>

      {seasons.length > 0 && (
        <nav className="ui-seg" aria-label={t("choosePriceList")}>
          <Link href={tab(null)} className={selected ? "" : "on"}><i className="ui-dot" />{t("basePrice")}</Link>
          {seasons.map((s) => (
            <Link key={s.id} href={tab(s.id)} className={selected?.id === s.id ? "on" : ""}>
              <i className="ui-dot" style={{ background: s.color ?? DEFAULT_COLOR }} />
              {s.name}
              {rate.priceTables.some((x) => x.seasonId === s.id) ? "" : " ·"}
            </Link>
          ))}
        </nav>
      )}

      <div className="ui-meta">
        {selected
          ? own
            ? t("seasonListHint", { name: selected.name })
            : t("seasonNoListHint", { name: selected.name })
          : t("baseHint")}{" "}
        {t("durationHint")}
      </div>
      {!base && <div className="ui-banner">{t("noBasePrices")}</div>}

      {(base || !selected) && (
        <form action={savePriceTableAction} className="ui-stack">
          {hidden}
          <div className="ui-ptable">
            {Array.from({ length: 30 }, (_, i) => (
              <label key={i}>
                {t("days", { n: i + 1 })}
                <input name={`d${i + 1}`} inputMode="decimal" autoComplete="off" defaultValue={shown ? formatInputAmount(shown.dayPriceCents[i], locale) : ""} />
              </label>
            ))}
            <label>
              {t("eachExtra")}
              <input name="extra" inputMode="decimal" autoComplete="off" defaultValue={shown ? formatInputAmount(shown.extraDayCents, locale) : ""} />
            </label>
          </div>
          <div><button className="btn" type="submit">{selected && !own ? t("createSeasonList", { name: selected.name }) : t("savePrices")}</button></div>
        </form>
      )}

      <div className="ui-btn-row">
        {base && (
          <form action={adjustPriceTableAction} className="ui-inline">
            {hidden}
            <input type="hidden" name="source" value={selected && !own ? "base" : "self"} />
            <input className="ui-inp ui-mono" name="pct" defaultValue={selected && !own ? "20" : "5"} inputMode="decimal" aria-label={t("percent")} style={{ width: 80 }} />
            <span className="ui-meta">%</span>
            <label className="ui-check"><input type="checkbox" name="roundEuro" defaultChecked /><span>{t("roundEuro")}</span></label>
            <button className="btn soft sm" type="submit">{selected && !own ? t("fromBasePct") : t("allPct")}</button>
          </form>
        )}
        {selected && own && (
          <form action={deleteSeasonTableAction}>
            {hidden}
            <button className="btn soft sm" type="submit">{t("removeSeasonList")}</button>
          </form>
        )}
      </div>

      <details className="ui-details">
        <summary>{t("pasteTitle")}</summary>
        <form action={savePriceTableAction} className="ui-stack" style={{ paddingTop: 8 }}>
          {hidden}
          <textarea className="ui-inp ui-mono" name="paste" rows={5} placeholder={t("pastePlaceholder")} aria-label={t("pasteAria")} />
          <div><button className="btn soft sm" type="submit">{selected ? t("savePastedSeason", { name: selected.name }) : t("savePasted")}</button></div>
        </form>
      </details>
    </section>
  );
}

export function DynamicPricingCard({ brand }: { brand: { id: string; dynamicPricingEnabled: boolean; dynamicPricingTiers: unknown } }) {
  const t = useTranslations("adminPricing");
  const ta = useTranslations("admin");
  const tiers = readTiers(brand.dynamicPricingTiers);
  return (
    <form action={updateBrandDynamicAction} className="card pad ui-stack">
      <input type="hidden" name="id" value={brand.id} />
      <Keep brandId={brand.id} />
      <div className="ui-sec-t" style={{ marginBottom: 0 }}>
        {t("dynamicTitle")}
        <span className={`ui-chip ${brand.dynamicPricingEnabled ? "ok" : ""}`}>{brand.dynamicPricingEnabled ? ta("active") : t("off")}</span>
      </div>
      <Check label={t("dynamicEnabled")} name="enabled" checked={brand.dynamicPricingEnabled} />
      <div className="ui-kgrid">
        {Array.from({ length: MAX_TIERS }, (_, i) => (
          <div key={i} className="ui-tier">
            <Field label={t("tierFrom", { n: i + 1 })} name={`minPct_${i}`} defaultValue={tiers[i]?.minPct ?? ""} />
            <Field label={t("surchargePct")} name={`pct_${i}`} defaultValue={tiers[i]?.surchargePct ?? ""} />
          </div>
        ))}
      </div>
      <span className="ui-meta">
        {t("dynamicHint")}
      </span>
      <div><button className="btn" type="submit">{ta("save")}</button></div>
    </form>
  );
}

export function ShuttleCapCard({ brand }: { brand: { id: string; shuttleCapEnabled: boolean; shuttleCapWindowMinutes: number; shuttleCapMaxPersons: number } }) {
  const t = useTranslations("adminPricing");
  const ta = useTranslations("admin");
  return (
    <form action={updateBrandShuttleCapAction} className="card pad ui-stack">
      <input type="hidden" name="id" value={brand.id} />
      <Keep brandId={brand.id} />
      <div className="ui-sec-t" style={{ marginBottom: 0 }}>
        {t("shuttleTitle")}
        <span className={`ui-chip ${brand.shuttleCapEnabled ? "ok" : ""}`}>{brand.shuttleCapEnabled ? ta("active") : t("offNoLimit")}</span>
      </div>
      <Check label={t("shuttleEnabled")} name="enabled" checked={brand.shuttleCapEnabled} />
      <div className="ui-kgrid">
        <Field label={t("windowMinutes")} name="windowMinutes" defaultValue={brand.shuttleCapWindowMinutes} hint={t("windowHint")} />
        <Field label={t("maxPersons")} name="maxPersons" defaultValue={brand.shuttleCapMaxPersons} hint={t("maxPersonsHint")} />
      </div>
      <span className="ui-meta">
        {t("shuttleHint")}
      </span>
      <div><button className="btn" type="submit">{ta("save")}</button></div>
    </form>
  );
}
