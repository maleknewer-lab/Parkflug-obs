// Brand look (logo, icon, colour) — pure rules, unit-tested in tests/brand-look.test.ts.
// Everything is brand data typed in the admin (Tarife & Preise → "Logo & Farbe"), never code:
//   logoUrl      logo for LIGHT backgrounds (SVG)        → public header in light mode
//   logoDarkUrl  logo for DARK backgrounds (SVG)         → public header in dark mode
//   iconUrl      square icon (SVG or PNG)                → favicon of the brand's booking pages
//   logoEmailUrl logo for e-mails (PNG; e-mail programs do not show SVG)
//   colors       { brand: "#RRGGBB", ink?: "#RRGGBB" }  → buttons/accents of the booking pages
// A logo address is either a file of this app ("/brands/<slug>/logo.svg", served from /public) or an
// https:// address. Nothing else is accepted (no http, no data:, no javascript:).

export type BrandColors = { brand: string; ink: string | null };

const LOCAL_ASSET = /^\/brands\/[a-z0-9-]+\/[A-Za-z0-9._-]+\.(svg|png|jpe?g|webp)$/;
const HEX = /^#[0-9a-f]{6}$/i;

/** "" → null (no logo); valid local path or https URL → the trimmed value; anything else → undefined (error). */
export function parseLogoUrl(input: string): string | null | undefined {
  const s = input.trim();
  if (s === "") return null;
  if (LOCAL_ASSET.test(s) && !s.includes("..")) return s;
  if (/^https:\/\/[^\s"'<>]+$/i.test(s)) {
    try {
      const u = new URL(s);
      return u.protocol === "https:" ? s : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** "" → null; "#abc123" / "abc123" → "#ABC123"; "#abc" → "#AABBCC"; else undefined (error). */
export function parseHexColor(input: string): string | null | undefined {
  let s = input.trim();
  if (s === "") return null;
  if (!s.startsWith("#")) s = `#${s}`;
  if (/^#[0-9a-f]{3}$/i.test(s)) s = `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return HEX.test(s) ? s.toUpperCase() : undefined;
}

function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = ch.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

export function contrastRatio(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Text colour on the brand colour: the stored one, else the better of white / ParkFlug-black. */
export function inkFor(brand: string, ink: string | null): string {
  if (ink) return ink;
  return contrastRatio(brand, "#FFFFFF") >= contrastRatio(brand, "#111111") ? "#FFFFFF" : "#111111";
}

/** Reads Brand.colors (JSON). Only `brand` (+ optional `ink`) are used; invalid values are ignored. */
export function readBrandColors(json: unknown): BrandColors | null {
  if (!json || typeof json !== "object") return null;
  const o = json as Record<string, unknown>;
  const brand = typeof o.brand === "string" && HEX.test(o.brand) ? o.brand.toUpperCase() : null;
  if (!brand) return null;
  const ink = typeof o.ink === "string" && HEX.test(o.ink) ? o.ink.toUpperCase() : null;
  return { brand, ink };
}

/** CSS variables for the public pages (light and dark mode alike); null = keep the neutral theme. */
export function brandCssVars(json: unknown): Record<string, string> | null {
  const c = readBrandColors(json);
  if (!c) return null;
  return {
    "--brand": c.brand,
    "--brand-ink": inkFor(c.brand, c.ink),
    "--brand-soft": `color-mix(in srgb, ${c.brand} 14%, var(--surface))`,
  };
}

/** Absolute address of a logo for e-mails: local paths get the app's address in front; null if impossible. */
export function absoluteAssetUrl(url: string | null | undefined, base: string | null): string | null {
  const v = url ? parseLogoUrl(url) : null;
  if (!v) return null;
  if (v.startsWith("https://")) return v;
  return base ? `${base.replace(/\/+$/, "")}${v}` : null;
}
