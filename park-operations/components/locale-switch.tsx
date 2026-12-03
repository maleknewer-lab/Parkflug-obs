"use client";

import { useLocale, useTranslations } from "next-intl";
import { useTransition } from "react";
import { setLocaleAction } from "@/app/actions/locale";
import { LOCALES } from "@/lib/i18n";

// Language switch DE | EN, used in the staff top bar and on the public booking pages.
// `className` picks the look: "iconbtn" (staff) or "pub-iconbtn" (public).
export function LocaleSwitch({ className }: { className: string }) {
  const locale = useLocale();
  const t = useTranslations("common");
  const [pending, start] = useTransition();
  const next = LOCALES.find((l) => l !== locale) ?? "de";
  return (
    <button
      type="button"
      className={`${className} locale-sw`}
      aria-label={t("switchLanguage")}
      title={t("switchLanguage")}
      disabled={pending}
      onClick={() => {
        const fd = new FormData();
        fd.set("locale", next);
        start(() => setLocaleAction(fd));
      }}
    >
      {next.toUpperCase()}
    </button>
  );
}
