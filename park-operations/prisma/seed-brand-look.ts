// prisma/seed-brand-look.ts — fills ParkFlug's logo, icon and colour (files in public/brands/parkflug/,
// Fawaz 2026-12-02: orange #FF5F00, black #111111; SVG on the website/system, PNG in e-mails) ONCE.
// Runs in the Render build command (chained to seed:parkflug-prices) but writes only once (marker
// ActivityLog entity "Seed", entityId "brand-look-parkflug") and only into EMPTY fields, so anything set in
// the admin (Tarife & Preise → Logo & Farbe) is never overwritten. Never fails the build.
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const TAG = "[seed-brand-look]";
const MARKER = { entity: "Seed", entityId: "brand-look-parkflug" };

const PARKFLUG = {
  logoUrl: "/brands/parkflug/logo-dunkel.svg",
  logoDarkUrl: "/brands/parkflug/logo-weiss.svg",
  iconUrl: "/brands/parkflug/icon.svg",
  logoEmailUrl: "/brands/parkflug/logo-dunkel.png",
  colors: { brand: "#FF5F00" }, // text on orange: automatic (best contrast = #111111)
};

async function main() {
  if (await db.activityLog.findFirst({ where: MARKER })) return console.log(`${TAG} already done – skipped`);
  const brand = await db.brand.findUnique({ where: { slug: "parkflug" } });
  if (!brand) return console.log(`${TAG} brand 'parkflug' not found – skipped`);
  const data: Record<string, unknown> = {};
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of ["logoUrl", "logoDarkUrl", "iconUrl", "logoEmailUrl"] as const) {
    if (!brand[k]) {
      data[k] = PARKFLUG[k];
      changes[k] = { from: null, to: PARKFLUG[k] };
    }
  }
  // The old seed colour (#1c1c1e, never shown anywhere) is replaced; a colour typed in the admin stays.
  const old = brand.colors as { brand?: string } | null;
  if (!old?.brand || old.brand.toLowerCase() === "#1c1c1e") {
    data.colors = PARKFLUG.colors;
    changes.colors = { from: brand.colors ?? null, to: PARKFLUG.colors };
  }
  if (Object.keys(data).length > 0) {
    await db.brand.update({ where: { id: brand.id }, data });
    await db.activityLog.create({ data: { entity: "Brand", entityId: brand.id, action: "update_look", changes: changes as object } });
  }
  await db.activityLog.create({ data: { ...MARKER, action: "brand_look_loaded" } });
  console.log(`${TAG} done (${Object.keys(data).join(", ") || "nothing to fill"})`);
}

main()
  .catch((e) => console.error(`${TAG} FAILED (build continues, logo not set):`, e))
  .finally(() => db.$disconnect());
