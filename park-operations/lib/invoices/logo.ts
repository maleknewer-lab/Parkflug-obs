// Brand logo for invoice PDFs. The logo address is stored in the invoice's seller snapshot when it is
// issued (`seller.logo` = Brand.logoEmailUrl, PNG), so a later logo change never alters an old invoice.
// Invoices issued before the logo existed (no `logo` key) use the brand's current PNG logo.
// Local files ("/brands/<slug>/…") are read from /public; https addresses are fetched (5 s, max 2 MB).
// Any problem → null, and the PDF prints the brand name instead.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseLogoUrl } from "@/lib/brand/look";
import { db } from "@/lib/db";

const cache = new Map<string, Uint8Array | null>();
const MAX_BYTES = 2_000_000;

/** Which logo an invoice uses: its stored one, else (old invoice without the key) the brand's current one. */
export function invoiceLogoRef(seller: unknown, brandLogo: string | null): string | null {
  const s = seller && typeof seller === "object" ? (seller as Record<string, unknown>) : {};
  if ("logo" in s) return typeof s.logo === "string" ? s.logo : null;
  return brandLogo;
}

export async function loadLogo(ref: string | null): Promise<Uint8Array | null> {
  const url = ref ? parseLogoUrl(ref) : null;
  if (!url || /\.svg$/i.test(url)) return null; // PDFs take PNG/JPG only
  if (cache.has(url)) return cache.get(url)!;
  let bytes: Uint8Array | null = null;
  try {
    if (url.startsWith("/")) {
      const buf = await readFile(path.join(process.cwd(), "public", ...url.split("/").filter(Boolean)));
      bytes = buf.length <= MAX_BYTES ? new Uint8Array(buf) : null;
    } else {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      const buf = res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
      bytes = buf && buf.length <= MAX_BYTES ? buf : null;
    }
  } catch (e) {
    console.error("[invoice-pdf] logo not loaded:", url, e instanceof Error ? e.message : e);
    bytes = null;
  }
  cache.set(url, bytes);
  return bytes;
}

/** Logo bytes for one invoice (looks up the brand only for invoices without a stored logo). */
export async function logoForInvoice(inv: { seller: unknown; brandId: string }): Promise<Uint8Array | null> {
  const s = inv.seller && typeof inv.seller === "object" ? (inv.seller as Record<string, unknown>) : {};
  const brandLogo = "logo" in s ? null : ((await db.brand.findUnique({ where: { id: inv.brandId }, select: { logoEmailUrl: true } }))?.logoEmailUrl ?? null);
  return loadLogo(invoiceLogoRef(inv.seller, brandLogo));
}
