import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Review 2026-11-26 §4b: every staff page (/admin, /driver, /account) must render inside the app shell
// (top bar + ☰ menu). Pages get the shell from a layout.tsx above them; this test walks app/ and fails
// when a staff page has no such layout (e.g. a new route group without layout.tsx).

const APP = join(__dirname, "..", "app");
const STAFF_PREFIXES = ["/admin", "/driver", "/account"];

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return pages(p);
    return name === "page.tsx" ? [p] : [];
  });
}

/** URL of a page file: route groups "(x)" do not appear in the URL. */
function urlOf(file: string): string {
  const parts = relative(APP, dirname(file)).split(sep).filter((s) => s && !/^\(.*\)$/.test(s));
  return "/" + parts.join("/");
}

/** Does a layout.tsx between the page and app/ (excluding the root layout) render <AppShell>? */
function hasShell(file: string): boolean {
  for (let dir = dirname(file); dir.startsWith(APP) && dir !== APP; dir = dirname(dir)) {
    const layout = join(dir, "layout.tsx");
    if (existsSync(layout) && readFileSync(layout, "utf8").includes("<AppShell")) return true;
  }
  return false;
}

describe("app shell on every staff page", () => {
  const staffPages = pages(APP).filter((f) => STAFF_PREFIXES.some((p) => urlOf(f) === p || urlOf(f).startsWith(p + "/")));

  it("finds the staff pages", () => {
    expect(staffPages.length).toBeGreaterThan(15);
  });

  it.each(staffPages.map((f) => [relative(APP, f)]))("%s renders inside the app shell", (rel) => {
    expect(hasShell(join(APP, rel))).toBe(true);
  });
});
