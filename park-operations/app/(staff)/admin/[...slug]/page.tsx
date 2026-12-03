import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ComingSoon } from "@/components/coming-soon";
import { NAV_ITEMS } from "@/lib/permissions";
import { requirePath } from "@/lib/session";

const PHASE: Record<string, number> = {
  uebersicht: 4, transfers: 4, kasse: 4,
  buchungen: 2, kunden: 2, tarife: 2,
  rechnungen: 5, auswertung: 5,
  belegung: 7, marketing: 7, mitarbeiter: 4,
};

// Placeholder for admin pages that are built in later phases. The permission check is already real.
export default async function AdminPlaceholder({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const path = "/admin/" + slug.join("/");
  await requirePath(path); // wrong role → redirect to the role's home

  const item = NAV_ITEMS.find((i) => path === i.href || path.startsWith(i.href + "/"));
  if (!item) notFound();
  const t = await getTranslations();
  const phase = PHASE[item.key];
  return <ComingSoon title={t(`nav.${item.key}`)} phase={phase ? t("comingSoon.phase", { n: phase }) : t("comingSoon.later")} />;
}
