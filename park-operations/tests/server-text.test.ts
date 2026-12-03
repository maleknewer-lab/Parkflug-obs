import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { serverText, toEnglish } from "@/lib/server-text";
import { rules as booking } from "@/lib/server-text/en-booking";
import { rules as admin } from "@/lib/server-text/en-admin";

function sources(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(f)) out.push(readFileSync(p, "utf8"));
  }
  return out;
}

describe("server text", () => {
  it("leaves German as it is", () => {
    expect(serverText("Irgendwas", "de")).toBe("Irgendwas");
    expect(serverText(undefined, "en")).toBeUndefined();
  });

  it("keeps unknown text", () => {
    expect(toEnglish("Völlig unbekannter Satz")).toBe("Völlig unbekannter Satz");
  });

  it("every exact key exists in the source (no stale or mistyped keys)", () => {
    const code = [...sources("lib"), ...sources("app")].filter((s) => !s.includes("export const rules: TextRules")).join("\n");
    const missing: string[] = [];
    for (const set of [booking, admin]) {
      for (const k of Object.keys(set.exact)) {
        // Template literals keep ${…}; only the literal text before the first placeholder must exist.
        if (!code.includes(k)) missing.push(k);
      }
    }
    expect(missing).toEqual([]);
  });

  it("patterns are anchored", () => {
    for (const [re] of [...booking.patterns, ...admin.patterns]) {
      expect(re.source.startsWith("^") && re.source.endsWith("$"), re.source).toBe(true);
    }
  });

  it("no English value is empty", () => {
    for (const set of [booking, admin]) for (const [k, v] of Object.entries(set.exact)) expect(v.trim(), k).not.toBe("");
  });
});
