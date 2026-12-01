// prisma/seed-parkflug-prices.ts — loads ParkFlug's price lists (Fawaz 2026-12-01) ONCE:
//   base list = winter prices, season "Wintersaison" 01.11–31.03 (no own list → base applies),
//   season "Sommersaison" 01.04–31.10 with its own list per rate (≈ +20 %).
// Matches ParkFlug's SHUTTLE rates by lot type (OUTDOOR / GARAGE). Every change is logged.
// RUNS IN THE RENDER BUILD COMMAND on every deploy, but writes only ONCE: it stops when the marker
// (ActivityLog entity "Seed", entityId "parkflug-prices") exists or ParkFlug already has a season price
// list (typed in the admin) — so prices edited in the admin are never overwritten by a deploy.
// It never fails the build: errors are logged with the tag [seed-parkflug-prices].
// Manual run: DATABASE_URL=… npm run seed:parkflug-prices
import { PrismaClient } from "@prisma/client";
import { PARKFLUG_PRICES, PARKFLUG_SEASONS } from "./parkflug-prices";

const db = new PrismaClient();

const TAG = "[seed-parkflug-prices]";
const MARKER = { entity: "Seed", entityId: "parkflug-prices" };

async function main() {
  if (await db.activityLog.findFirst({ where: MARKER })) return console.log(`${TAG} already done – skipped`);
  const brand = await db.brand.findUnique({ where: { slug: "parkflug" }, include: { rates: { where: { service: "SHUTTLE" } } } });
  if (!brand) return console.log(`${TAG} brand 'parkflug' not found – skipped`);
  if (await db.priceTable.findFirst({ where: { rate: { brandId: brand.id }, seasonId: { not: null } } })) {
    await db.activityLog.create({ data: { ...MARKER, action: "skipped_existing_season_prices" } });
    return console.log(`${TAG} ParkFlug already has season prices – skipped`);
  }
  if (brand.rates.length === 0) return console.log(`${TAG} no ParkFlug shuttle rates yet – skipped (runs again next deploy)`);

  const seasonIds: Record<"summer" | "winter", string> = { summer: "", winter: "" };
  for (const s of PARKFLUG_SEASONS) {
    const found = await db.season.findFirst({ where: { brandId: brand.id, name: s.name } });
    const season =
      found ??
      (await db.season.create({ data: { brandId: brand.id, name: s.name, color: s.color, priority: s.priority, active: true } }));
    await db.seasonRange.deleteMany({ where: { seasonId: season.id } });
    await db.seasonRange.create({ data: { seasonId: season.id, startDate: new Date(`${s.start}T00:00:00Z`), endDate: new Date(`${s.end}T00:00:00Z`), yearly: true } });
    await db.season.update({ where: { id: season.id }, data: { priority: s.priority, active: true } });
    seasonIds[s.table] = season.id;
    console.log(`${TAG} season ${s.name}: ${s.start.slice(5)} – ${s.end.slice(5)} (yearly)`);
  }

  for (const rate of brand.rates) {
    const p = PARKFLUG_PRICES[rate.lotType];
    const tables: [string | null, { dayPriceCents: readonly number[]; extraDayCents: number }][] = [
      [null, p.winter],
      [seasonIds.summer, p.summer],
    ];
    for (const [seasonId, t] of tables) {
      const data = { dayPriceCents: [...t.dayPriceCents], extraDayCents: t.extraDayCents };
      const existing = await db.priceTable.findFirst({ where: { rateId: rate.id, seasonId } });
      if (existing) await db.priceTable.update({ where: { id: existing.id }, data });
      else await db.priceTable.create({ data: { rateId: rate.id, seasonId, ...data } });
      await db.activityLog.create({
        data: { entity: "Rate", entityId: rate.id, action: "update_prices", changes: { seasonId: { from: null, to: seasonId }, dayPriceCents: { from: existing?.dayPriceCents ?? null, to: data.dayPriceCents }, source: { from: null, to: "seed-parkflug-prices" } } },
      });
    }
    // The winter season uses the base list; drop an old own winter list so the two can never differ
    await db.priceTable.deleteMany({ where: { rateId: rate.id, seasonId: seasonIds.winter } });
    console.log(`${TAG} rate ${rate.name} (${rate.lotType}): base = winter, summer list set`);
  }
  await db.activityLog.create({ data: { ...MARKER, action: "parkflug_prices_loaded" } });
  console.log(`${TAG} done`);
}

main()
  .catch((e) => console.error(`${TAG} FAILED (build continues, prices not loaded):`, e))
  .finally(() => db.$disconnect());
