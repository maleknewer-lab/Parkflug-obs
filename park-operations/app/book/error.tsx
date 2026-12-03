"use client";

import { useTranslations } from "next-intl";

// Friendly fallback for the public pages. The code (digest) lets staff find the real cause in the server log.
export default function PublicError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations("publicError");
  return (
    <main className="pub-wrap">
      <section className="pub-card">
        <h2>{t("title")}</h2>
        <p className="pub-muted" style={{ margin: 0 }}>
          {t("text", { code: error.digest ?? "–" })}
        </p>
        <button type="button" className="pub-btn" onClick={reset}>{t("retry")}</button>
      </section>
    </main>
  );
}
