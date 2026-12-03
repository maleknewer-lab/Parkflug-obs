// Pure helper (no DB), so it can be unit-tested.
import { berlinDateKey } from "@/lib/pricing/dates";

/** Berlin day keys from arrival to departure (both included). */
export function stayDayKeys(arrival: Date, departure: Date): string[] {
  const from = berlinDateKey(arrival);
  const to = berlinDateKey(departure);
  const keys: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); keys.length < 400; t += 86_400_000) {
    const k = new Date(t).toISOString().slice(0, 10);
    if (k > to) break;
    keys.push(k);
  }
  return keys;
}
