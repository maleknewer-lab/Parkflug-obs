import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { isValidBookingCode, normalizeBookingCode } from "@/lib/booking/code";

// "Buchung verwalten": the customer types the booking code and lands on the manage page.

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("manage"))("metaTitle") };
}
export const dynamic = "force-dynamic";

export default async function ManageLookupPage({
  params,
  searchParams,
}: {
  params: Promise<{ brand: string }>;
  searchParams: Promise<{ code?: string }>;
}) {
  const { brand: slug } = await params;
  const raw = String((await searchParams).code ?? "");
  const code = normalizeBookingCode(raw.slice(0, 30));
  if (code && isValidBookingCode(code)) redirect(`/book/${slug}/manage/${code}`);

  const t = await getTranslations("manage");
  return (
    <main className="pub-wrap">
      <section className="pub-card">
        <h2>{t("title")}</h2>
        <p className="pub-note">{t("lookupHint")}</p>
        {raw && <div className="pub-error" role="alert">⚠ {t("invalidCode")}</div>}
        <form method="get" className="pub-form">
          <label className="pub-field">
            {t("code")}
            <input className="pub-inp pub-mono" name="code" required maxLength={12} autoComplete="off" autoCapitalize="characters" defaultValue={raw} />
          </label>
          <button className="pub-btn go lg" type="submit">{t("show")}</button>
        </form>
      </section>
    </main>
  );
}
