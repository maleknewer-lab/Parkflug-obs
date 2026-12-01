// Small display helpers (German). Pure, unit-tested.
import { formatBerlin } from "@/lib/pricing/dates";

/** "1 Kind" / "2 Kinder". */
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

/** A value from the booking history: ISO times in Berlin time ("01.12.2026, 10:00"), objects as JSON. */
export function historyValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "string" && ISO.test(v)) return formatBerlin(new Date(v));
  if (typeof v === "boolean") return v ? "ja" : "nein";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
