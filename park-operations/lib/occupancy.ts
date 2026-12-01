// Occupancy (Belegung): how many cars stand on the lots per Berlin day (pure, unit-tested).
// A booking occupies a place on every calendar day from its arrival day to its pickup day (both
// included, like the price). Cancelled bookings never count; past days count what really happened
// is not stored, so the plan of the bookings is used for every day.
import { berlinDateKey } from "@/lib/pricing/dates";

export type OccBooking = { arrivalAt: Date; departureAt: Date };

/** Day keys "YYYY-MM-DD" → number of bookings whose stay covers that day. */
export function dailyOccupancy(bookings: OccBooking[], dayKeys: string[]): Map<string, number> {
  const out = new Map(dayKeys.map((k) => [k, 0]));
  for (const b of bookings) {
    const from = berlinDateKey(b.arrivalAt);
    const to = berlinDateKey(b.departureAt);
    for (const k of dayKeys) if (k >= from && k <= to) out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

/** Percentage of the capacity (0 when no capacity is set), rounded. */
export const occupancyPct = (cars: number, capacity: number) => (capacity > 0 ? Math.round((cars / capacity) * 100) : 0);
