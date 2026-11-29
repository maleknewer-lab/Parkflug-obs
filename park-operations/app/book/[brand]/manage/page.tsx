import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isValidBookingCode, normalizeBookingCode } from "@/lib/booking/code";

// "Buchung verwalten": the customer types the booking code and lands on the manage page.

export const metadata: Metadata = { title: "Buchung verwalten" };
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

  return (
    <main className="pub-wrap">
      <section className="pub-card">
        <h2>Buchung verwalten</h2>
        <p className="pub-note">Geben Sie Ihren Buchungscode ein (9 Zeichen, z. B. KTRYG1199). Sie finden ihn auf Ihrer Buchungsbestätigung.</p>
        {raw && <div className="pub-error" role="alert">⚠ Ungültiger Buchungscode.</div>}
        <form method="get" className="pub-form">
          <label className="pub-field">
            Buchungscode
            <input className="pub-inp pub-mono" name="code" required maxLength={12} autoComplete="off" autoCapitalize="characters" defaultValue={raw} />
          </label>
          <button className="pub-btn go lg" type="submit">Buchung anzeigen</button>
        </form>
      </section>
    </main>
  );
}
