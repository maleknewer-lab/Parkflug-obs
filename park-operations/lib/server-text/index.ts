// Display-time translation of German messages from lib/ and server actions (banners, form errors,
// price-check errors, flight chips, message log reasons, channel problems). Pure, unit-tested.
import type { Locale } from "@/lib/i18n";
import type { TextRules } from "./types";
import { rules as booking } from "./en-booking";
import { rules as admin } from "./en-admin";

const SETS: TextRules[] = [booking, admin];

const EXACT: Record<string, string> = Object.assign({}, ...SETS.map((s) => s.exact));
const PATTERNS = SETS.flatMap((s) => s.patterns);

function one(msg: string, depth: number): string | null {
  const s = msg.trim();
  if (s === "") return msg;
  const hit = EXACT[s];
  if (hit !== undefined) return hit;
  for (const [re, rep] of PATTERNS) {
    const m = re.exec(s);
    if (!m) continue;
    if (typeof rep === "function") return rep(m, (x) => toEnglish(x, depth + 1));
    return rep.replace(/\$(\d)/g, (_, i: string) => m[Number(i)] ?? "");
  }
  return null;
}

/** German → English; parts joined by newline, "; " or " · " are translated one by one if the whole is unknown. */
export function toEnglish(msg: string, depth = 0): string {
  if (depth > 4) return msg;
  const whole = one(msg, depth);
  if (whole !== null) return whole;
  for (const sep of ["\n", "; ", " · "]) {
    if (!msg.includes(sep)) continue;
    const parts = msg.split(sep);
    const out = parts.map((p) => toEnglish(p, depth + 1));
    if (out.some((p, i) => p !== parts[i])) return out.join(sep);
  }
  return msg;
}

/** The message in the reader's language (German text is the source). */
export function serverText(msg: string, locale: Locale | string): string;
export function serverText(msg: string | null | undefined, locale: Locale | string): string | null | undefined;
export function serverText(msg: string | null | undefined, locale: Locale | string) {
  if (msg === null || msg === undefined || locale !== "en") return msg;
  return toEnglish(msg);
}
