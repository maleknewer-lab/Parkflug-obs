// Revenue rows from the database, aggregated per Berlin day (see ./revenue.ts for the definition).
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { addDays, dailyTotals, dayRange, RANGES, type RevenueMethod, type RevenueRow, type RevenueSource } from "./revenue";

type Raw = { day: string; method: RevenueMethod; source: RevenueSource; brandId: string; cents: bigint | number; commission: bigint | number; count: bigint | number };

const BERLIN_DAY = (col: string) => Prisma.raw(`to_char((${col} AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD')`);

/**
 * Revenue rows for the Berlin days from..to (both included).
 * `brandIds`: "all" or the brands the user may see (already narrowed by a brand filter).
 */
export async function loadRevenueRows(fromDay: string, toDay: string, brandIds: string[] | "all"): Promise<RevenueRow[]> {
  if (brandIds !== "all" && brandIds.length === 0) return [];
  const brandFilter = brandIds === "all" ? Prisma.empty : Prisma.sql`AND b."brandId" = ANY(${brandIds})`;
  const payDay = BERLIN_DAY(`p."paidAt"`);
  const arrDay = BERLIN_DAY(`b."arrivalAt"`);

  const [payments, partner] = await Promise.all([
    db.$queryRaw<Raw[]>`
      SELECT ${payDay} AS day, p."method"::text AS method, b."source"::text AS source, b."brandId" AS "brandId",
             SUM(p."amountCents" - p."refundedCents") AS cents, 0 AS commission, COUNT(*) AS count
      FROM "Payment" p JOIN "Booking" b ON b."id" = p."bookingId"
      WHERE p."status" IN ('PAID', 'REFUNDED') AND p."paidAt" IS NOT NULL
        AND p."method" IN ('CASH', 'EC', 'ONLINE')
        AND ${payDay} BETWEEN ${fromDay} AND ${toDay}
        ${brandFilter}
      GROUP BY 1, 2, 3, 4`,
    db.$queryRaw<Raw[]>`
      SELECT ${arrDay} AS day, 'PARTNER' AS method, b."source"::text AS source, b."brandId" AS "brandId",
             SUM(b."priceCents") AS cents, SUM(COALESCE(b."commissionCents", 0)) AS commission, COUNT(*) AS count
      FROM "Booking" b
      WHERE b."status" = 'confirmed' AND b."paymentMethod" = 'PARTNER'
        AND ${arrDay} BETWEEN ${fromDay} AND ${toDay}
        ${brandFilter}
      GROUP BY 1, 2, 3, 4`,
  ]);
  return [...payments, ...partner].map((r) => ({
    day: r.day,
    method: r.method,
    source: r.source,
    brandId: r.brandId,
    cents: Number(r.cents),
    commissionCents: Number(r.commission),
    count: Number(r.count),
  }));
}

/** Daily revenue for the chart: two years (current + previous period of the longest range) plus a week for the 7-day average. */
export async function loadRevenueSeries(today: string, brandIds: string[] | "all"): Promise<{ days: string[]; values: number[] }> {
  const from = addDays(today, -(2 * RANGES["1J"] + 6));
  const days = dayRange(from, today);
  const rows = await loadRevenueRows(from, today, brandIds);
  return { days, values: dailyTotals(rows, days) };
}
