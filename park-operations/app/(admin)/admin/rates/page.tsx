import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import {
  createExtraAction,
  createRateAction,
  saveExtraAction,
  sendTestEmailAction,
  sendTestWhatsappAction,
  updateBrandReviewAction,
  updateBrandWhatsappAction,
  updateBrandLinksAction,
  updateBrandLookAction,
  updateBrandMessagingAction,
  updateBrandPaymentSenderAction,
  updateBrandSettingsAction,
} from "@/app/actions/rates";
import { appBaseUrl } from "@/lib/app-url";
import { parseLogoUrl, readBrandColors } from "@/lib/brand/look";
import { websiteFormSnippet } from "@/lib/booking/website-form";
import { db } from "@/lib/db";
import { liveAllowed, smtpStatus } from "@/lib/notifications/rules";
import { flightApiReady } from "@/lib/flights/client";
import { WA_TEMPLATES, waEnvStatus } from "@/lib/whatsapp/rules";
import { formatVatPercent } from "@/lib/rates/form";
import { requireRole } from "@/lib/session";
import { Check, Field, Message, TextArea } from "./ui";
import { DynamicPricingCard, RatePriceCard, SeasonsCard, ShuttleCapCard } from "./pricing-parts";
import { formatAmount, formatInputAmount } from "@/lib/i18n";

// Tarife & Preise (admin only), laid out like the approved prototype:
// header → brand switch → Personen & Kindersitze / Regeln → one card per rate with its price grid → extras → links, payment.
// Seasons (`?season=` picks the price list shown in every rate card), occupancy pricing and shuttle capacity: Phase 7. Every form sends `returnBrand` so saving stays on the same brand.
export default async function RatesPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string; brand?: string; season?: string }>;
}) {
  const locale = await getLocale();
  await requireRole("admin");
  const t = await getTranslations("adminRates");
  const ta = await getTranslations("admin");
  const sp = await searchParams;

  const [brands, accounts] = await Promise.all([
    db.brand.findMany({
      orderBy: { name: "asc" },
      include: {
        locations: { orderBy: { name: "asc" } },
        rates: {
          orderBy: [{ sort: "asc" }, { name: "asc" }],
          include: { location: true, priceTables: true },
        },
        seasons: { include: { ranges: { orderBy: { startDate: "asc" } } }, orderBy: [{ priority: "desc" }, { name: "asc" }] },
        extras: { orderBy: { name: "asc" } },
        paymentAccount: { select: { name: true } },
      },
    }),
    db.paymentAccount.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, active: true } }),
  ]);

  const b = brands.find((x) => x.id === sp.brand) ?? brands[0];
  const season = b?.seasons.find((x) => x.id === sp.season) ?? null;

  const head = (
    <div className="ui-ph">
      <div>
        <h1>{t("title")}</h1>
        <p>{t("intro")}</p>
      </div>
    </div>
  );
  if (!b) {
    return (
      <div className="page">
        {head}
        <div className="card pad">{t("noBrand")}</div>
      </div>
    );
  }

  // Example line like in the prototype: 2 adults + 2 children + 1 seat
  const persons = 2 + (b.kidsCountAsPerson ? 2 : 0);
  const exampleCents =
    Math.max(0, persons - b.personsIncluded) * b.extraPersonPriceCents + (b.seatsEnabled ? b.seatPriceCents : 0);
  const hidden = <input type="hidden" name="returnBrand" value={b.id} />;
  const activeRates = b.rates.filter((r) => r.active).length;
  const base = await appBaseUrl();
  const bookUrl = base ? `${base}/book/${b.slug}` : null;
  const smtp = smtpStatus(process.env);
  const live = liveAllowed(process.env);
  const wa = waEnvStatus(process.env);

  return (
    <div className="page">
      {head}
      <Message saved={sp.saved} error={sp.error} />

      {brands.length > 1 && (
        <nav className="ui-seg" aria-label={t("chooseBrand")}>
          {brands.map((x) => (
            <Link key={x.id} href={`/admin/rates?brand=${x.id}`} className={x.id === b.id ? "on" : ""}>
              {x.name}
            </Link>
          ))}
        </nav>
      )}

      {/* Marke: Status */}
      <section className="card pad ui-stack">
        <div className="ui-sec-t">
          <span className="big">{b.name}</span>
          <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <span className={`ui-chip ${b.active ? "ok" : "warn"}`}>{b.active ? ta("active") : ta("inactive")}</span>
            <span className={`ui-chip ${activeRates > 0 ? "ok" : "warn"}`}>{t("activeRates", { n: activeRates })}</span>
            <span className="ui-chip">{b.paymentAccount ? t("paymentAccount", { name: b.paymentAccount.name }) : t("cashOnly")}</span>
          </span>
        </div>
        <div className="ui-meta">
          {t("bookingPage")} <Link href={`/book/${b.slug}`}>/book/{b.slug}</Link>
          {b.active ? "" : ` · ${t("brandInactive")}`}
        </div>
      </section>

      {/* Personen, Kindersitze & Regeln */}
      <form action={updateBrandSettingsAction} className="card pad ui-stack">
        <input type="hidden" name="id" value={b.id} />
        {hidden}
        <div className="ui-sec-t">{t("personsTitle")}</div>
        <div className="ui-kgrid">
          <Check label={t("seatsEnabled")} name="seatsEnabled" checked={b.seatsEnabled} />
          <Check label={t("kidsCount")} name="kidsCountAsPerson" checked={b.kidsCountAsPerson} />
          <Field label={t("personsIncluded")} name="personsIncluded" defaultValue={b.personsIncluded} />
          <Field label={t("extraPersonPrice")} name="extraPersonPrice" defaultValue={formatInputAmount(b.extraPersonPriceCents, locale)} />
          <Field label={t("seatPrice")} name="seatPrice" defaultValue={formatInputAmount(b.seatPriceCents, locale)} />
        </div>
        <div className="ui-meta">
          {t("example", { amount: formatAmount(exampleCents, locale) })}
        </div>

        <div className="ui-sec-t" style={{ marginTop: 6 }}>{t("rulesTitle")}</div>
        <div className="ui-kgrid">
          <Field label={t("oversize")} name="oversizeSurchargePct" defaultValue={b.oversizeSurchargePct} hint={t("oversizeHint")} />
          <Field label={t("minLead")} name="minLeadHours" defaultValue={b.minLeadHours} />
          <Field label={t("freeCancel")} name="freeCancelHours" defaultValue={b.freeCancelHours} />
          <Field label={t("overstayGarage")} name="overstayFeeGarage" defaultValue={formatInputAmount(b.overstayFeeGarageCents, locale)} />
          <Field label={t("overstayOutdoor")} name="overstayFeeOutdoor" defaultValue={formatInputAmount(b.overstayFeeOutdoorCents, locale)} />
          <Field label={t("returningDiscount")} name="returningDiscountPct" defaultValue={b.returningDiscountPct} />
          <Field label={t("vatRate")} name="vatRate" defaultValue={formatVatPercent(b.vatRateBp)} hint={t("vatHint")} />
        </div>
        <div><button className="btn" type="submit">{ta("save")}</button></div>
      </form>

      <SeasonsCard brandId={b.id} seasons={b.seasons} selected={season?.id ?? null} now={new Date()} />

      {/* Tarife: eine Karte je Tarif mit Preisgitter (Grundpreis / Saison) */}
      {b.rates.length === 0 && <div className="card pad ui-meta">{t("noRates")}</div>}
      {b.rates.map((r) => (
        <RatePriceCard key={r.id} brandId={b.id} rate={r} seasons={b.seasons} selected={season} />
      ))}

      <DynamicPricingCard brand={b} />
      <ShuttleCapCard brand={b} />

      {/* Neuer Tarif */}
      <section className="card pad">
        <details>
          <summary className="ui-sec-t" style={{ cursor: "pointer", marginBottom: 0 }}>{t("newRate")}</summary>
          <form action={createRateAction} className="ui-stack" style={{ paddingTop: 12 }}>
            <input type="hidden" name="brandId" value={b.id} />
            {hidden}
            <div className="ui-kgrid">
              <Field text label={t("name")} name="name" required />
              <label className="ui-field">
                <span>{t("location")}</span>
                <select className="ui-inp" name="locationId" required>
                  {b.locations.map((l) => (
                    <option key={l.id} value={l.id}>{l.name} ({ta(`lot_${l.type}`)})</option>
                  ))}
                </select>
              </label>
              <label className="ui-field">
                <span>{t("service")}</span>
                <select className="ui-inp" name="service">
                  <option value="SHUTTLE">{ta("service_SHUTTLE")}</option>
                  <option value="VALET">{ta("service_VALET")}</option>
                </select>
              </label>
            </div>
            <div className="ui-meta">{t("newRateHint")}</div>
            <div><button className="btn" type="submit">{t("createRate")}</button></div>
          </form>
        </details>
      </section>

      {/* Extras */}
      <section className="card pad ui-stack">
        <div className="ui-sec-t">{t("extrasTitle", { n: b.extras.length })}</div>
        <div className="ui-rows">
          {b.extras.map((e) => (
            <form key={e.id} action={saveExtraAction} className="ui-row" style={{ opacity: e.active ? 1 : 0.7 }}>
              <input type="hidden" name="id" value={e.id} />
              {hidden}
              <input className="ui-inp" name="name" defaultValue={e.name} aria-label={t("name")} />
              <input className="ui-inp ui-mono" name="price" inputMode="decimal" defaultValue={formatInputAmount(e.priceCents, locale)} aria-label={t("priceEuro")} />
              <label className="ui-check"><input type="checkbox" name="active" defaultChecked={e.active} /><span>{ta("active")}</span></label>
              <button className="btn soft sm" type="submit">{ta("save")}</button>
            </form>
          ))}
        </div>
        <form action={createExtraAction} className="ui-row" style={{ borderTop: "1px solid var(--line, #dfe3e8)", paddingTop: 12 }}>
          <input type="hidden" name="brandId" value={b.id} />
          {hidden}
          <input className="ui-inp" name="name" placeholder={t("newExtraPlaceholder")} required aria-label={t("name")} />
          <input className="ui-inp ui-mono" name="price" inputMode="decimal" placeholder={t("pricePlaceholder")} required aria-label={t("priceEuro")} />
          <span />
          <button className="btn soft sm" type="submit">{t("createExtra")}</button>
        </form>
      </section>

      {/* Rechtliche Links & Online-Buchung */}
      <form action={updateBrandLinksAction} className="card pad ui-stack">
        <input type="hidden" name="id" value={b.id} />
        {hidden}
        <div className="ui-sec-t">{t("linksTitle")}</div>
        <div className="ui-kgrid">
          <Field text label={t("impressumUrl")} name="impressumUrl" defaultValue={b.impressumUrl ?? ""} hint={t("impressumHint")} />
          <Field text label={t("privacyUrl")} name="privacyUrl" defaultValue={b.privacyUrl ?? ""} hint="https://…" />
          <Field text label={t("termsUrl")} name="termsUrl" defaultValue={b.termsUrl ?? ""} hint="https://…" />
          <Field label={t("unpaidHold")} name="unpaidHoldMinutes" defaultValue={b.unpaidHoldMinutes} hint={t("unpaidHoldHint")} />
        </div>
        <div><button className="btn" type="submit">{ta("save")}</button></div>
        {bookUrl && (
          <details className="ui-details">
            <summary>{t("websiteFormTitle")}</summary>
            <div className="ui-stack" style={{ paddingTop: 12 }}>
              <span className="ui-meta">
                {t("bookingPage")} <a href={bookUrl} target="_blank" rel="noopener">{bookUrl}</a>. {t("websiteFormHint")}
              </span>
              <textarea className="ui-inp ui-mono" readOnly rows={10} defaultValue={websiteFormSnippet(bookUrl)} aria-label={t("websiteFormAria")} />
            </div>
          </details>
        )}
      </form>

      {/* Logo & Farbe (Brand.logoUrl / logoDarkUrl / iconUrl / logoEmailUrl / colors, lib/brand/look.ts) */}
      <form action={updateBrandLookAction} className="card pad ui-stack">
        <input type="hidden" name="id" value={b.id} />
        {hidden}
        <div className="ui-sec-t">{t("lookTitle")}</div>
        <span className="ui-meta">
          {t("lookHint1")} <span className="ui-mono">/brands/{b.slug}/…</span> {t("lookHint2")}
        </span>
        <div className="ui-kgrid">
          <Field text label={t("logoLight")} name="logoUrl" defaultValue={b.logoUrl ?? ""} hint={t("example_", { v: "…/logo-dunkel.svg" })} />
          <Field text label={t("logoDark")} name="logoDarkUrl" defaultValue={b.logoDarkUrl ?? ""} hint={t("example_", { v: "…/logo-weiss.svg" })} />
          <Field text label={t("icon")} name="iconUrl" defaultValue={b.iconUrl ?? ""} hint={t("example_", { v: "…/icon.svg" })} />
          <Field text label={t("logoEmail")} name="logoEmailUrl" defaultValue={b.logoEmailUrl ?? ""} hint={t("example_", { v: "…/logo-dunkel.png" })} />
          <Field text label={t("brandColor")} name="brandColor" defaultValue={readBrandColors(b.colors)?.brand ?? ""} hint={t("brandColorHint")} />
          <Field text label={t("brandInk")} name="brandInk" defaultValue={readBrandColors(b.colors)?.ink ?? ""} hint={t("brandInkHint")} />
        </div>
        {(() => {
          const prev = [
            [parseLogoUrl(b.logoUrl ?? ""), "light"],
            [parseLogoUrl(b.logoDarkUrl ?? ""), "dark"],
            [parseLogoUrl(b.iconUrl ?? ""), "light"],
          ].filter(([u]) => u) as [string, string][];
          return prev.length > 0 ? (
            <div className="ui-logo-prev">
              {prev.map(([u, bg]) => (
                // eslint-disable-next-line @next/next/no-img-element -- brand logo preview
                <img key={u} src={u} alt="" className={bg === "dark" ? "on-dark" : "on-light"} />
              ))}
            </div>
          ) : null;
        })()}
        <div><button className="btn" type="submit">{ta("save")}</button></div>
      </form>

      {/* Zahlung & Absender */}
      <form action={updateBrandPaymentSenderAction} className="card pad ui-stack">
        <input type="hidden" name="id" value={b.id} />
        {hidden}
        <div className="ui-sec-t">{t("paymentTitle")}</div>
        <div className="ui-stack">
          <span className="ui-meta">{t("payMethodsHint")}</span>
          <Check label={t("payCash")} name="payCashEnabled" checked={b.payCashEnabled} />
          <Check label={t("payCardOnSite")} name="payCardOnSiteEnabled" checked={b.payCardOnSiteEnabled} />
          <Check label={t("payOnline")} name="payOnlineEnabled" checked={b.payOnlineEnabled} />
        </div>
        <div className="ui-kgrid">
          <label className="ui-field">
            <span>{t("paymentAccountLabel")}</span>
            <select className="ui-inp" name="paymentAccountId" defaultValue={b.paymentAccountId ?? ""}>
              <option value="">{t("noOnlinePayment")}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}{a.active ? "" : ` (${ta("inactive")})`}</option>
              ))}
            </select>
          </label>
          <Field text label={t("statementDescriptor")} name="statementDescriptor" defaultValue={b.statementDescriptor ?? ""} hint={t("statementHint")} />
          <Field text label={t("emailFromName")} name="emailFromName" defaultValue={b.emailFromName ?? ""} hint={t("example_", { v: "ParkFlug" })} />
          <Field text label={t("emailFromAddress")} name="emailFromAddress" defaultValue={b.emailFromAddress ?? ""} hint="buchung@…" />
          <Field text label={t("emailReplyTo")} name="emailReplyTo" defaultValue={b.emailReplyTo ?? ""} hint={t("optional")} />
          <Field text label={t("smsSenderName")} name="smsSenderName" defaultValue={b.smsSenderName ?? ""} hint={t("smsSenderHint")} />
          <Field text label={t("contactPhone")} name="contactPhone" defaultValue={b.contactPhone ?? ""} hint={t("contactPhoneHint")} />
        </div>
        <div className="ui-meta">
          {t("accountsLinkHint")} <Link href="/admin/payment-accounts">{t("accountsLink")}</Link>.{" "}
          {t("senderFallbackHint")}
        </div>
        <div><button className="btn" type="submit">{ta("save")}</button></div>
      </form>

      {/* Nachrichten (Phase 6) */}
      <section className="card pad ui-stack">
        <div className="ui-sec-t">{t("messagesTitle")}</div>
        <form action={updateBrandMessagingAction} className="ui-stack">
          <input type="hidden" name="id" value={b.id} />
          {hidden}
          <div className="ui-kgrid">
            <label className="ui-field">
              <span>{t("sendMode")}</span>
              <select className="ui-inp" name="messageMode" defaultValue={b.messageMode}>
                {(["TEST", "LIVE", "OFF"] as const).map((m) => (
                  <option key={m} value={m}>{t(`mode_${m}`)}</option>
                ))}
              </select>
              <span className="ui-meta">
                {live ? t("liveAllowed") : t("liveNotAllowed")}
              </span>
            </label>
            <TextArea label={t("testRecipients")} name="testRecipients" defaultValue={b.testRecipients} rows={3}
              hint={t("testRecipientsHint")} />
          </div>
          <div><button className="btn" type="submit">{ta("save")}</button></div>
        </form>
        <div className="ui-stack" style={{ gap: 4 }}>
          <span className="ui-meta">{t("smtpVarsHint")}</span>
          {smtp.vars.map((v) => (
            <div key={v.name} className="ui-kv">
              <span className="ui-mono">{v.name}{v.required ? "" : ` (${t("optional")})`}</span>
              <span>{v.present ? "✅" : v.required ? "❌" : "–"}</span>
            </div>
          ))}
          <span className={`ui-chip ${smtp.ready ? "ok" : "warn"}`} style={{ alignSelf: "flex-start" }}>{smtp.ready ? t("smtpReady") : t("smtpNotReady")}</span>
        </div>
        <form action={sendTestEmailAction} className="ui-stack">
          <input type="hidden" name="id" value={b.id} />
          {hidden}
          <Field text label={t("testEmailTo")} name="to" defaultValue="" hint={t("testEmailHint")} />
          <div><button className="btn soft" type="submit">{t("sendTestEmail")}</button></div>
        </form>

        <div className="ui-sec-t">WhatsApp</div>
        <form action={updateBrandWhatsappAction} className="ui-stack">
          <input type="hidden" name="id" value={b.id} />
          {hidden}
          <Check label={t("whatsappEnabled")} name="whatsappEnabled" checked={b.whatsappEnabled} />
          <div className="ui-kgrid">
            <Field text label={t("waPhoneNumberId")} name="whatsappPhoneNumberId" defaultValue={b.whatsappPhoneNumberId ?? ""} hint={t("waPhoneNumberIdHint")} />
            <Field text label={t("waLandingNote")} name="whatsappLandingNote" defaultValue={b.whatsappLandingNote ?? ""} hint={t("waLandingNoteHint")} />
          </div>
          <div><button className="btn" type="submit">{ta("save")}</button></div>
        </form>
        <div className="ui-stack" style={{ gap: 4 }}>
          {wa.vars.map((v) => (
            <div key={v.name} className="ui-kv"><span className="ui-mono">{v.name}</span><span>{v.present ? "✅" : "❌"}</span></div>
          ))}
          <div className="ui-kv"><span className="ui-mono">AERODATABOX_API_KEY ({t("flightStatus")})</span><span>{flightApiReady() ? "✅" : "❌"}</span></div>
          <details className="ui-details">
            <summary>{t("waTemplatesTitle")}</summary>
            <div className="ui-stack" style={{ paddingTop: 12 }}>
              {Object.values(WA_TEMPLATES).map((tpl) => (
                <div key={tpl.name} className="ui-stack" style={{ gap: 2 }}>
                  <b className="ui-mono">{tpl.name} <span className="ui-chip">{tpl.category === "UTILITY" ? t("catUtility") : t("catMarketing")}</span></b>
                  <span>{tpl.text}</span>
                  {tpl.footer && <span className="ui-meta">{t("footer")} {tpl.footer}</span>}
                  <span className="ui-meta">{tpl.params.map((p, i) => `{{${i + 1}}} = ${p}`).join(" · ")}</span>
                </div>
              ))}
            </div>
          </details>
        </div>
        <div className="ui-sec-t">{t("reviewTitle")}</div>
        <form action={updateBrandReviewAction} className="ui-stack">
          <input type="hidden" name="id" value={b.id} />
          {hidden}
          <Check label={t("reviewEnabled")} name="reviewEnabled" checked={b.reviewEnabled} />
          <div className="ui-kgrid">
            <Field text label={t("reviewUrl")} name="reviewUrl" defaultValue={b.reviewUrl ?? ""} hint={t("reviewUrlHint")} />
            <Field label={t("reviewDelay")} name="reviewDelayHours" defaultValue={b.reviewDelayHours} hint={t("reviewDelayHint")} />
          </div>
          <span className="ui-meta">
            {t("reviewLegalHint")}
          </span>
          <div><button className="btn" type="submit">{ta("save")}</button></div>
        </form>

        <form action={sendTestWhatsappAction} className="ui-stack">
          <input type="hidden" name="id" value={b.id} />
          {hidden}
          <Field text label={t("waTestTo")} name="to" defaultValue="" hint={t("waTestHint")} />
          <div><button className="btn soft" type="submit">{t("sendWaTest")}</button></div>
        </form>
      </section>
    </div>
  );
}
