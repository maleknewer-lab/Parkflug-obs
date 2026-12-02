import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { brandCssVars, parseLogoUrl } from "@/lib/brand/look";
import { optionalStaff } from "@/lib/staff-optional";
import { PublicHeader } from "../_components/public-header";

// Header for every public page of a brand (price/booking, payment, confirmation): logo, favicon and the
// brand colour come from the brand's admin settings (Tarife & Preise → Logo & Farbe), never from code.
export async function generateMetadata({ params }: { params: Promise<{ brand: string }> }): Promise<Metadata> {
  const { brand: slug } = await params;
  const brand = await db.brand.findFirst({ where: { slug, active: true }, select: { name: true, iconUrl: true } });
  if (!brand) return {};
  const icon = brand.iconUrl ? parseLogoUrl(brand.iconUrl) : null;
  return { title: { template: `%s – ${brand.name}`, default: brand.name }, ...(icon ? { icons: { icon } } : {}) };
}

export default async function BrandLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ brand: string }>;
}) {
  const { brand: slug } = await params;
  const brand = await db.brand.findFirst({
    where: { slug, active: true },
    select: { name: true, logoUrl: true, logoDarkUrl: true, colors: true },
  });
  if (!brand) notFound();
  const staff = await optionalStaff();
  const vars = brandCssVars(brand.colors);
  const safe = (u: string | null) => (u ? parseLogoUrl(u) ?? null : null);
  return (
    <div className="pub-brand" style={(vars ?? undefined) as React.CSSProperties | undefined}>
      <PublicHeader brandName={brand.name} logoUrl={safe(brand.logoUrl)} logoDarkUrl={safe(brand.logoDarkUrl)} staff={staff} />
      {children}
    </div>
  );
}
