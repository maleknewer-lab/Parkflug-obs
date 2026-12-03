import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { savePriceTableAction, updateRateAction } from "@/app/actions/rates";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { Check, Field, Message, TriSelect, grid } from "../ui";
import { RateChips } from "../pricing-parts";
import { formatInputAmount } from "@/lib/i18n";

// One rate: its settings and its base price table (1–30 days + price per extra day).
// Season price lists come in Phase 7; the table structure already allows them.
export default async function RatePage({
  params,
  searchParams,
}: {
  params: Promise<{ rateId: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const locale = await getLocale();
  await requireRole("admin");
  const t = await getTranslations("adminRateDetail");
  const tp = await getTranslations("adminPricing");
  const ta = await getTranslations("admin");
  const { rateId } = await params;
  const sp = await searchParams;

  const rate = await db.rate.findUnique({
    where: { id: rateId },
    include: { brand: true, location: true, priceTables: { where: { seasonId: null } } },
  });
  if (!rate) notFound();
  const table = rate.priceTables[0];
  const b = rate.brand;

  return (
    <div className="page">
      <div className="ui-ph">
        <div>
          <Link href={`/admin/rates?brand=${b.id}`} className="ui-back">← {t("back")}</Link>
          <h1>{rate.name}</h1>
          <p>{b.name} · {ta(`service_${rate.service}`)} · {ta(`lot_${rate.lotType}`)} · {rate.location.name}</p>
        </div>
        <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><RateChips rate={rate} /></span>
      </div>

      <Message saved={sp.saved} error={sp.error} />

      <form action={savePriceTableAction} className="card pad ui-stack">
        <input type="hidden" name="id" value={rate.id} />
        <div className="ui-sec-t">{t("priceListTitle")}</div>
        <span className="ui-meta">
          {t("priceListHint")}
        </span>
        <div className="ui-ptable">
          {Array.from({ length: 30 }, (_, i) => (
            <label key={i}>
              {tp("days", { n: i + 1 })}
              <input name={`d${i + 1}`} inputMode="decimal" autoComplete="off" defaultValue={table ? formatInputAmount(table.dayPriceCents[i], locale) : ""} />
            </label>
          ))}
          <label>
            {tp("eachExtra")}
            <input name="extra" inputMode="decimal" autoComplete="off" defaultValue={table ? formatInputAmount(table.extraDayCents, locale) : ""} />
          </label>
        </div>
        <div><button className="btn" type="submit">{tp("savePrices")}</button></div>
      </form>

      <form action={updateRateAction} className="card pad ui-stack">
        <input type="hidden" name="id" value={rate.id} />
        <div className="ui-sec-t">{t("settingsTitle")}</div>
        <div className="ui-kgrid">
          <Field text label={t("name")} name="name" defaultValue={rate.name} required />
          <Field label={t("sort")} name="sort" defaultValue={rate.sort} />
          <Check label={t("active")} name="active" checked={rate.active} />
          <Check label={t("publicVisible")} name="publicVisible" checked={rate.publicVisible} />
        </div>

        <div className="ui-sec-t" style={{ marginTop: 6 }}>{t("overridesTitle")}</div>
        <span className="ui-meta">{t("overridesHint")}</span>
        <div style={grid}>
          <Field label={t("personsIncluded")} name="personsIncluded" defaultValue={rate.personsIncluded ?? ""} placeholder={String(b.personsIncluded)} />
          <Field label={t("extraPersonPrice")} name="extraPersonPrice" defaultValue={rate.extraPersonPriceCents === null ? "" : formatInputAmount(rate.extraPersonPriceCents, locale)} placeholder={formatInputAmount(b.extraPersonPriceCents, locale)} />
          <Field label={t("seatPrice")} name="seatPrice" defaultValue={rate.seatPriceCents === null ? "" : formatInputAmount(rate.seatPriceCents, locale)} placeholder={formatInputAmount(b.seatPriceCents, locale)} />
          <Field label={t("oversize")} name="oversizeSurchargePct" defaultValue={rate.oversizeSurchargePct ?? ""} placeholder={String(b.oversizeSurchargePct)} />
          <TriSelect label={t("kidsCount")} name="kidsCountAsPerson" value={rate.kidsCountAsPerson} brandValue={b.kidsCountAsPerson} />
          <TriSelect label={t("seatsEnabled")} name="seatsEnabled" value={rate.seatsEnabled} brandValue={b.seatsEnabled} />
        </div>
        <div><button className="btn" type="submit">{t("saveSettings")}</button></div>
      </form>
    </div>
  );
}
