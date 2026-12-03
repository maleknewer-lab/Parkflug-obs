import { getTranslations } from "next-intl/server";

// Footer of the public pages: links to the brand's Impressum, Datenschutz and AGB on its WordPress site.
// The URLs are per-brand settings (admin → Preise → "Rechtliche Links"); only set ones are shown.
export async function LegalFooter({
  brand,
}: {
  brand: { impressumUrl: string | null; privacyUrl: string | null; termsUrl: string | null };
}) {
  const t = await getTranslations("footer");
  const links = [
    { label: t("impressum"), href: brand.impressumUrl },
    { label: t("privacy"), href: brand.privacyUrl },
    { label: t("terms"), href: brand.termsUrl },
  ].filter((l): l is { label: string; href: string } => !!l.href);
  if (links.length === 0) return null;
  return (
    <footer className="pub-foot pub-muted">
      {links.map((l) => (
        <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer">
          {l.label}
        </a>
      ))}
    </footer>
  );
}
