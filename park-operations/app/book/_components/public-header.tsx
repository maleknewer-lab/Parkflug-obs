import { getTranslations } from "next-intl/server";
import { LocaleSwitch } from "@/components/locale-switch";
import type { OptionalStaff } from "@/lib/staff-optional";
import { ThemeToggle } from "./theme-toggle";

// Topbar of the public pages: brand logo + name (same structure as the staff app).
// Logged-in staff additionally get the ☰ menu with the pages they may open, so they can move between
// the booking pages and the admin without typing addresses. Visitors see no staff elements.
// With a brand logo (admin → Tarife & Preise → Logo & Farbe) the logo replaces the letter + name: the light-
// background logo in light mode, the dark-background one in dark mode (CSS in public.css decides).
export async function PublicHeader({
  brandName,
  logoUrl,
  logoDarkUrl,
  staff,
}: {
  brandName: string;
  logoUrl?: string | null;
  logoDarkUrl?: string | null;
  staff: OptionalStaff | null;
}) {
  const t = await getTranslations();
  const groups = staff ? [...new Set(staff.nav.map((n) => n.group))] : [];
  return (
    <header className="pub-top">
      {staff && (
        <details className="pub-menu">
          <summary className="pub-iconbtn" aria-label={t("common.openMenu")}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </summary>
          <nav aria-label={t("common.mainMenu")}>
            {groups.map((g) => (
              <div key={g}>
                <div className="grp">{t(`navGroup.${g}`)}</div>
                {staff.nav.filter((n) => n.group === g).map((n) => (
                  <a key={n.key} href={n.href}>{t(`nav.${n.key}`)}</a>
                ))}
              </div>
            ))}
          </nav>
        </details>
      )}
      {logoUrl || logoDarkUrl ? (
        <div className="pub-logo has-img">
          {/* eslint-disable-next-line @next/next/no-img-element -- SVG logo from brand data, no optimisation needed */}
          <img className="lg-light" src={(logoUrl ?? logoDarkUrl)!} alt={brandName} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="lg-dark" src={(logoDarkUrl ?? logoUrl)!} alt={brandName} />
        </div>
      ) : (
        <div className="pub-logo">
          <span className="m">{brandName.slice(0, 1).toUpperCase()}</span>
          {brandName}
        </div>
      )}
      <span className="sp" />
      {staff && <span className="pub-pill">{staff.name} · {t(`roles.${staff.role}`)}</span>}
      <LocaleSwitch className="pub-iconbtn" />
      <ThemeToggle label={t("common.toggleTheme")} />
    </header>
  );
}
