// Small display helpers (German). Pure, unit-tested.
import { formatBerlin } from "@/lib/pricing/dates";
import { formatDateTime } from "@/lib/i18n";

/** "1 Kind" / "2 Kinder". */
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

/** A value from the booking history: ISO times in Berlin time ("01.12.2026, 10:00"), objects as JSON. */
export function historyValue(v: unknown, locale: string = "de"): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "string" && ISO.test(v)) return locale === "de" ? formatBerlin(new Date(v)) : formatDateTime(new Date(v), locale);
  if (typeof v === "boolean") return locale === "en" ? (v ? "yes" : "no") : v ? "ja" : "nein";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
