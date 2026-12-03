import { describe, expect, it } from "vitest";
import de from "../messages/de.json";
import en from "../messages/en.json";
import { formatDateTime, formatMoney, isLocale, toLocale } from "@/lib/i18n";

// Every text exists in both languages (review 2026-11-26 §3): a key missing in one file would show the
// raw key on the page.
type Tree = { [k: string]: string | Tree };
const keys = (t: Tree, prefix = ""): string[] =>
  Object.entries(t).flatMap(([k, v]) => (typeof v === "string" ? [prefix + k] : keys(v, `${prefix}${k}.`)));
// argument names ({name}, {n, plural, …}); select/plural branch texts like "{Guten Morgen}" are not arguments
const placeholders = (s: string) => [...new Set([...s.matchAll(/\{(\w+)\s*[,}]/g)].map((m) => m[1]))].sort();

describe("messages de / en", () => {
  it("have the same keys", () => {
    expect(keys(en as Tree).sort()).toEqual(keys(de as Tree).sort());
  });
  it("use the same placeholders and no empty texts", () => {
    const get = (t: Tree, path: string) => path.split(".").reduce<string | Tree>((n, k) => (n as Tree)[k], t) as string;
    for (const k of keys(de as Tree)) {
      const a = get(de as Tree, k);
      const b = get(en as Tree, k);
      expect(a.trim(), k).not.toBe("");
      expect(b.trim(), k).not.toBe("");
      expect(placeholders(b), k).toEqual(placeholders(a));
    }
  });
});

describe("locale helpers", () => {
  it("only de / en, default de", () => {
    expect(isLocale("en")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(toLocale("fr")).toBe("de");
    expect(toLocale(undefined)).toBe("de");
  });
  it("money and Berlin date per language", () => {
    expect(formatMoney(4200, "de").replace(/\s/g, " ")).toBe("42,00 €");
    expect(formatMoney(4200, "en")).toBe("€42.00");
    expect(formatDateTime(new Date("2026-12-01T09:00:00Z"), "de")).toBe("01.12.2026, 10:00");
    expect(formatDateTime(new Date("2026-07-01T09:00:00Z"), "en")).toBe("01/07/2026, 11:00");
  });
});

import { NAV_ITEMS } from "@/lib/permissions";
describe("menu texts", () => {
  it("every menu item and group has a translation", () => {
    for (const i of NAV_ITEMS) {
      expect((de as Tree).nav, i.key).toHaveProperty(i.key);
      expect(((de as Tree).navGroup as Tree)[i.group], i.group).toBeTruthy();
    }
  });
});
