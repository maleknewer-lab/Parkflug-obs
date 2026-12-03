import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { loadPublicBrand } from "@/lib/booking/public-quote";
import { anyMethod, methodsFor } from "@/lib/payments/methods";
import { ONLINE_HINT, onlineStatus } from "@/lib/payments/status";
import { toBerlinLocalInput } from "@/lib/pricing";
import { optionalStaff } from "@/lib/staff-optional";
import { parsePrefill } from "@/lib/booking/website-form";
import { LegalFooter } from "@/app/book/_components/legal-footer";
import { BookingForm } from "./booking-form";

// Public booking page: one page with six steps and a live price (layout of the approved prototype).
// The price always comes from the server (lib/pricing); creating the booking is createPublicBookingAction.

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("booking"))("metaTitle") };
}
export const dynamic = "force-dynamic";

const DAY = 86_400_000;

export default async function PublicBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ brand: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const brand = await loadPublicBrand(slug);
  if (!brand) notFound();

  const t = await getTranslations("booking");
  const staff = await optionalStaff();
  const status = onlineStatus(brand.paymentAccount, process.env);
  // Only the methods the brand switched on (Tarife & Preise → Zahlungsarten) and can take right now
  const methods = methodsFor(status, brand.paymentAccount, brand);

  const now = Date.now();
  const dayOf = (n: number) => toBerlinLocalInput(new Date(now + n * DAY)).slice(0, 10);
  // Travel dates from the booking form on the brand's website (?arr=&arrTime=&dep=&depTime=)
  const defaults = parsePrefill(sp, { arrDate: dayOf(5), depDate: dayOf(12), arrTime: "06:30", depTime: "18:00" }, dayOf(0));

  return (
    <main className="pub-wrap">
      <div className="pub-ph">
        <h1>{t("title")}</h1>
        <p>{t("intro", { hours: brand.freeCancelHours })}</p>
      </div>

      {brand.rates.length === 0 || !anyMethod(methods) ? (
        <div className="pub-card">{t("unavailable")}</div>
      ) : (
        <BookingForm
          brandSlug={brand.slug}
          rates={brand.rates.map((r) => ({ id: r.id, name: r.name, service: r.service, lotType: r.lotType }))}
          extras={brand.extras}
          showSeats={brand.rates.some((r) => r.seatsEnabled ?? brand.seatsEnabled)}
          freeCancelHours={brand.freeCancelHours}
          smallBusiness={!!brand.company?.smallBusiness}
          methods={methods}
          onlineHint={staff && brand.payOnlineEnabled && status !== "ok" ? ONLINE_HINT[status] : null}
          checkoutKey={crypto.randomUUID()}
          termsUrl={brand.termsUrl}
          whatsapp={brand.whatsappEnabled && !!brand.whatsappPhoneNumberId}
          privacyUrl={brand.privacyUrl}
          defaults={defaults}
        />
      )}

      <LegalFooter brand={brand} />
    </main>
  );
}
