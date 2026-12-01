import Link from "next/link";
import {
  createExtraAction,
  createRateAction,
  savePriceTableAction,
  saveExtraAction,
  sendTestEmailAction,
  sendTestWhatsappAction,
  updateBrandReviewAction,
  updateBrandWhatsappAction,
  updateBrandLinksAction,
  updateBrandMessagingAction,
  updateBrandPaymentSenderAction,
  updateBrandSettingsAction,
} from "@/app/actions/rates";
import { appBaseUrl } from "@/lib/app-url";
import { websiteFormSnippet } from "@/lib/booking/website-form";
import { db } from "@/lib/db";
import { liveAllowed, MESSAGE_MODE_LABEL, smtpStatus } from "@/lib/notifications/rules";
import { flightApiReady } from "@/lib/flights/client";
import { WA_TEMPLATES, waEnvStatus } from "@/lib/whatsapp/rules";
import { formatEuro, formatVatPercent } from "@/lib/rates/form";
import { requireRole } from "@/lib/session";
import { Check, Field, LOT_LABEL, Message, SERVICE_LABEL, TextArea } from "./ui";

// Tarife & Preise (admin only), laid out like the approved prototype:
// header → brand switch → Personen & Kindersitze / Regeln → one card per rate with its price grid → extras → links, payment.
// Seasons and occupancy pricing come in Phase 7. Every form sends `returnBrand` so saving stays on the same brand.
export default async function RatesPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string; brand?: string }>;
}) {
  await requireRole("admin");
  const sp = await searchParams;

  const [brands, accounts] = await Promise.all([
    db.brand.findMany({
      orderBy: { name: "asc" },
      include: {
        locations: { orderBy: { name: "asc" } },
        rates: {
          orderBy: [{ sort: "asc" }, { name: "asc" }],
          include: { location: true, priceTables: { where: { seasonId: null } } },
        },
        extras: { orderBy: { name: "asc" } },
        paymentAccount: { select: { name: true } },
      },
    }),
    db.paymentAccount.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, active: true } }),
  ]);

  const b = brands.find((x) => x.id === sp.brand) ?? brands[0];

  const head = (
    <div className="ui-ph">
      <div>
        <h1>Tarife &amp; Preise</h1>
        <p>Grundpreis gilt das ganze Jahr. Alle Preise in Euro, z. B. 12,50. Saisonpreise und Preisautomatik folgen in Phase 7.</p>
      </div>
    </div>
  );
  if (!b) {
    return (
      <div className="page">
        {head}
        <div className="card pad">Noch keine Marke angelegt.</div>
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
        <nav className="ui-seg" aria-label="Marke wählen">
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
            <span className={`ui-chip ${b.active ? "ok" : "warn"}`}>{b.active ? "aktiv" : "inaktiv"}</span>
            <span className={`ui-chip ${activeRates > 0 ? "ok" : "warn"}`}>{activeRates} aktive Tarife</span>
            <span className="ui-chip">{b.paymentAccount ? `Zahlung: ${b.paymentAccount.name}` : "nur Barzahlung"}</span>
          </span>
        </div>
        <div className="ui-meta">
          Buchungsseite: <Link href={`/book/${b.slug}`}>/book/{b.slug}</Link>
          {b.active ? "" : " · Marke ist inaktiv, die Seite ist nicht erreichbar"}
        </div>
      </section>

      {/* Personen, Kindersitze & Regeln */}
      <form action={updateBrandSettingsAction} className="card pad ui-stack">
        <input type="hidden" name="id" value={b.id} />
        {hidden}
        <div className="ui-sec-t">Personen &amp; Kindersitze</div>
        <div className="ui-kgrid">
          <Check label="Kindersitze anbieten" name="seatsEnabled" checked={b.seatsEnabled} />
          <Check label="Kinder zählen als Person" name="kidsCountAsPerson" checked={b.kidsCountAsPerson} />
          <Field label="Personen inklusive" name="personsIncluded" defaultValue={b.personsIncluded} />
          <Field label="Preis je weitere Person (€)" name="extraPersonPrice" defaultValue={formatEuro(b.extraPersonPriceCents)} />
          <Field label="Preis je Kindersitz (€, 0 = kostenlos)" name="seatPrice" defaultValue={formatEuro(b.seatPriceCents)} />
        </div>
        <div className="ui-meta">
          Beispiel: 2 Erwachsene + 2 Kinder + 1 Kindersitz = {formatEuro(exampleCents)} € Aufpreis. Sitzarten: Babyschale (0–15 Monate), Kindersitz (1–4 Jahre), Sitzerhöhung (4–12 Jahre).
        </div>

        <div className="ui-sec-t" style={{ marginTop: 6 }}>Regeln &amp; Zuschläge</div>
        <div className="ui-kgrid">
          <Field label="Aufschlag Übergröße (%)" name="oversizeSurchargePct" defaultValue={b.oversizeSurchargePct} hint="auf den Parkpreis" />
          <Field label="Mindestvorlauf Online-Buchung (Std.)" name="minLeadHours" defaultValue={b.minLeadHours} />
          <Field label="Kostenlos stornieren bis (Std. vor Anreise)" name="freeCancelHours" defaultValue={b.freeCancelHours} />
          <Field label="Überziehung Parkhaus (€/Tag)" name="overstayFeeGarage" defaultValue={formatEuro(b.overstayFeeGarageCents)} />
          <Field label="Überziehung Außenparkplatz (€/Tag)" name="overstayFeeOutdoor" defaultValue={formatEuro(b.overstayFeeOutdoorCents)} />
          <Field label="Stammkunden-Rabatt (%)" name="returningDiscountPct" defaultValue={b.returningDiscountPct} />
          <Field label="MwSt.-Satz (%)" name="vatRate" defaultValue={formatVatPercent(b.vatRateBp)} hint="für neue Rechnungen; 19 % bis der Steuerberater antwortet" />
        </div>
        <div><button className="btn" type="submit">Speichern</button></div>
      </form>

      {/* Tarife: eine Karte je Tarif mit Preisgitter */}
      {b.rates.length === 0 && <div className="card pad ui-meta">Noch kein Tarif für diese Marke.</div>}
      {b.rates.map((r) => {
        const t = r.priceTables[0];
        return (
          <form key={r.id} action={savePriceTableAction} className="card pad ui-stack" style={{ opacity: r.active ? 1 : 0.8 }}>
            <input type="hidden" name="id" value={r.id} />
            <input type="hidden" name="from" value="list" />
            {hidden}
            <div className="ui-sec-t" style={{ marginBottom: 0 }}>
              <div>
                <div className="big">{r.name}</div>
                <div className="ui-meta">
                  {SERVICE_LABEL[r.service]} · {LOT_LABEL[r.lotType]} · {r.location.name}
                </div>
              </div>
              <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span className={`ui-chip ${r.active ? "ok" : "warn"}`}>{r.active ? "aktiv" : "inaktiv"}</span>
                <Link className="btn soft sm" href={`/admin/rates/${r.id}`}>Einstellungen</Link>
              </span>
            </div>
            <div className="ui-meta">Grundpreis: gilt immer, wenn keine Saison zutrifft. Preis für die gesamte Dauer, Anreise- und Abreisetag zählen mit.</div>
            {!t && <div className="ui-banner">Noch keine Preise: alle 30 Felder ausfüllen, danach kann der Tarif aktiviert werden.</div>}
            <div className="ui-ptable">
              {Array.from({ length: 30 }, (_, i) => (
                <label key={i}>
                  {i + 1} {i === 0 ? "Tag" : "Tage"}
                  <input name={`d${i + 1}`} inputMode="decimal" autoComplete="off" defaultValue={t ? formatEuro(t.dayPriceCents[i]) : ""} />
                </label>
              ))}
              <label>
                Jeder weitere
                <input name="extra" inputMode="decimal" autoComplete="off" defaultValue={t ? formatEuro(t.extraDayCents) : ""} />
              </label>
            </div>
            <div><button className="btn" type="submit">Preise speichern</button></div>
          </form>
        );
      })}

      {/* Neuer Tarif */}
      <section className="card pad">
        <details>
          <summary className="ui-sec-t" style={{ cursor: "pointer", marginBottom: 0 }}>+ Neuen Tarif anlegen</summary>
          <form action={createRateAction} className="ui-stack" style={{ paddingTop: 12 }}>
            <input type="hidden" name="brandId" value={b.id} />
            {hidden}
            <div className="ui-kgrid">
              <Field text label="Name" name="name" required />
              <label className="ui-field">
                <span>Standort</span>
                <select className="ui-inp" name="locationId" required>
                  {b.locations.map((l) => (
                    <option key={l.id} value={l.id}>{l.name} ({LOT_LABEL[l.type]})</option>
                  ))}
                </select>
              </label>
              <label className="ui-field">
                <span>Service</span>
                <select className="ui-inp" name="service">
                  <option value="SHUTTLE">Shuttle</option>
                  <option value="VALET">Valet</option>
                </select>
              </label>
            </div>
            <div className="ui-meta">Neue Tarife sind inaktiv, bis Preise gespeichert und der Tarif aktiviert wurde.</div>
            <div><button className="btn" type="submit">Tarif anlegen</button></div>
          </form>
        </details>
      </section>

      {/* Extras */}
      <section className="card pad ui-stack">
        <div className="ui-sec-t">Extras ({b.extras.length})</div>
        <div className="ui-rows">
          {b.extras.map((e) => (
            <form key={e.id} action={saveExtraAction} className="ui-row" style={{ opacity: e.active ? 1 : 0.7 }}>
              <input type="hidden" name="id" value={e.id} />
              {hidden}
              <input className="ui-inp" name="name" defaultValue={e.name} aria-label="Name" />
              <input className="ui-inp ui-mono" name="price" inputMode="decimal" defaultValue={formatEuro(e.priceCents)} aria-label="Preis in Euro" />
              <label className="ui-check"><input type="checkbox" name="active" defaultChecked={e.active} /><span>aktiv</span></label>
              <button className="btn soft sm" type="submit">Speichern</button>
            </form>
          ))}
        </div>
        <form action={createExtraAction} className="ui-row" style={{ borderTop: "1px solid var(--line, #dfe3e8)", paddingTop: 12 }}>
          <input type="hidden" name="brandId" value={b.id} />
          {hidden}
          <input className="ui-inp" name="name" placeholder="Neues Extra, z. B. Autowäsche" required aria-label="Name" />
          <input className="ui-inp ui-mono" name="price" inputMode="decimal" placeholder="Preis €" required aria-label="Preis in Euro" />
          <span />
          <button className="btn soft sm" type="submit">+ Extra anlegen</button>
        </form>
      </section>

      {/* Rechtliche Links & Online-Buchung */}
      <form action={updateBrandLinksAction} className="card pad ui-stack">
        <input type="hidden" name="id" value={b.id} />
        {hidden}
        <div className="ui-sec-t">Rechtliche Links &amp; Online-Buchung</div>
        <div className="ui-kgrid">
          <Field text label="Impressum (URL)" name="impressumUrl" defaultValue={b.impressumUrl ?? ""} hint="https://… (WordPress-Seite der Marke)" />
          <Field text label="Datenschutz (URL)" name="privacyUrl" defaultValue={b.privacyUrl ?? ""} hint="https://…" />
          <Field text label="AGB (URL)" name="termsUrl" defaultValue={b.termsUrl ?? ""} hint="https://…" />
          <Field label="Unbezahlte Online-Buchung stornieren nach (Min.)" name="unpaidHoldMinutes" defaultValue={b.unpaidHoldMinutes} hint="Standard 30" />
        </div>
        <div><button className="btn" type="submit">Speichern</button></div>
        {bookUrl && (
          <details className="ui-details">
            <summary>Buchungsformular für die eigene Website</summary>
            <div className="ui-stack" style={{ paddingTop: 12 }}>
              <span className="ui-meta">
                Buchungsseite: <a href={bookUrl} target="_blank" rel="noopener">{bookUrl}</a>. Diesen Code in WordPress als Block
                „Individuelles HTML“ einfügen: Besucher wählen die Reisedaten und landen mit diesen Daten auf der Buchungsseite.
              </span>
              <textarea className="ui-inp ui-mono" readOnly rows={10} defaultValue={websiteFormSnippet(bookUrl)} aria-label="HTML-Code des Buchungsformulars" />
            </div>
          </details>
        )}
      </form>

      {/* Zahlung & Absender */}
      <form action={updateBrandPaymentSenderAction} className="card pad ui-stack">
        <input type="hidden" name="id" value={b.id} />
        {hidden}
        <div className="ui-sec-t">Zahlung &amp; Absender</div>
        <div className="ui-kgrid">
          <label className="ui-field">
            <span>Zahlungskonto (Stripe)</span>
            <select className="ui-inp" name="paymentAccountId" defaultValue={b.paymentAccountId ?? ""}>
              <option value="">– keine Online-Zahlung –</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}{a.active ? "" : " (inaktiv)"}</option>
              ))}
            </select>
          </label>
          <Field text label="Text auf dem Kontoauszug" name="statementDescriptor" defaultValue={b.statementDescriptor ?? ""} hint="z. B. PARKFLUG (max. 12 Zeichen)" />
          <Field text label="E-Mail: Absendername" name="emailFromName" defaultValue={b.emailFromName ?? ""} hint="z. B. ParkFlug" />
          <Field text label="E-Mail: Absenderadresse" name="emailFromAddress" defaultValue={b.emailFromAddress ?? ""} hint="buchung@…" />
          <Field text label="E-Mail: Antwort an" name="emailReplyTo" defaultValue={b.emailReplyTo ?? ""} hint="optional" />
          <Field text label="SMS-Absendername" name="smsSenderName" defaultValue={b.smsSenderName ?? ""} hint="3–11 Zeichen, z. B. ParkFlug" />
          <Field text label="Telefon in Nachrichten" name="contactPhone" defaultValue={b.contactPhone ?? ""} hint="leer = Telefon der Firma" />
        </div>
        <div className="ui-meta">
          Zahlungskonten und ihre Schlüssel-Variablen: <Link href="/admin/payment-accounts">Zahlungskonten</Link>.
          Absendername leer = Name der Marke; Absenderadresse leer = SMTP_FROM bzw. das SMTP-Postfach; „Antwort an“ leer = E-Mail der Firma.
        </div>
        <div><button className="btn" type="submit">Speichern</button></div>
      </form>

      {/* Nachrichten (Phase 6) */}
      <section className="card pad ui-stack">
        <div className="ui-sec-t">Nachrichten</div>
        <form action={updateBrandMessagingAction} className="ui-stack">
          <input type="hidden" name="id" value={b.id} />
          {hidden}
          <div className="ui-kgrid">
            <label className="ui-field">
              <span>Versandmodus</span>
              <select className="ui-inp" name="messageMode" defaultValue={b.messageMode}>
                {(["TEST", "LIVE", "OFF"] as const).map((m) => (
                  <option key={m} value={m}>{MESSAGE_MODE_LABEL[m]}</option>
                ))}
              </select>
              <span className="ui-meta">
                {live ? "Dieser Server erlaubt Live-Versand." : "Dieser Server erlaubt keinen Live-Versand (MESSAGES_ALLOW_LIVE fehlt): auch „Live“ sendet nur an Testempfänger."}
              </span>
            </label>
            <TextArea label="Testempfänger" name="testRecipients" defaultValue={b.testRecipients} rows={3}
              hint="E-Mail-Adressen oder Telefonnummern, eine pro Zeile. Im Testmodus gehen Nachrichten nur an diese." />
          </div>
          <div><button className="btn" type="submit">Speichern</button></div>
        </form>
        <div className="ui-stack" style={{ gap: 4 }}>
          <span className="ui-meta">E-Mail-Server (Variablen auf dem Server, Werte werden nie angezeigt):</span>
          {smtp.vars.map((v) => (
            <div key={v.name} className="ui-kv">
              <span className="ui-mono">{v.name}{v.required ? "" : " (optional)"}</span>
              <span>{v.present ? "✅" : v.required ? "❌" : "–"}</span>
            </div>
          ))}
          <span className={`ui-chip ${smtp.ready ? "ok" : "warn"}`} style={{ alignSelf: "flex-start" }}>{smtp.ready ? "E-Mail-Versand bereit" : "E-Mail-Versand nicht eingerichtet"}</span>
        </div>
        <form action={sendTestEmailAction} className="ui-stack">
          <input type="hidden" name="id" value={b.id} />
          {hidden}
          <Field text label="Test-E-Mail senden an" name="to" defaultValue="" hint="geht immer raus, auch im Testmodus" />
          <div><button className="btn soft" type="submit">Test-E-Mail senden</button></div>
        </form>

        <div className="ui-sec-t">WhatsApp</div>
        <form action={updateBrandWhatsappAction} className="ui-stack">
          <input type="hidden" name="id" value={b.id} />
          {hidden}
          <Check label="Buchungsnachrichten per WhatsApp senden (nur an Kunden, die im Formular zugestimmt haben)" name="whatsappEnabled" checked={b.whatsappEnabled} />
          <div className="ui-kgrid">
            <Field text label="Phone-Number-ID (Meta)" name="whatsappPhoneNumberId" defaultValue={b.whatsappPhoneNumberId ?? ""} hint="Meta → WhatsApp → API-Setup (nicht die Telefonnummer)" />
            <Field text label="Hinweis nach der Landung" name="whatsappLandingNote" defaultValue={b.whatsappLandingNote ?? ""} hint="z. B. Ihr Fahrer wartet am Terminal-Ausgang. Leer = Standardtext" />
          </div>
          <div><button className="btn" type="submit">Speichern</button></div>
        </form>
        <div className="ui-stack" style={{ gap: 4 }}>
          {wa.vars.map((v) => (
            <div key={v.name} className="ui-kv"><span className="ui-mono">{v.name}</span><span>{v.present ? "✅" : "❌"}</span></div>
          ))}
          <div className="ui-kv"><span className="ui-mono">AERODATABOX_API_KEY (Flugstatus)</span><span>{flightApiReady() ? "✅" : "❌"}</span></div>
          <details className="ui-details">
            <summary>Vorlagen, die in Meta angelegt werden müssen (Kategorie „Utility“, Sprache Deutsch)</summary>
            <div className="ui-stack" style={{ paddingTop: 12 }}>
              {Object.values(WA_TEMPLATES).map((t) => (
                <div key={t.name} className="ui-stack" style={{ gap: 2 }}>
                  <b className="ui-mono">{t.name}</b>
                  <span>{t.text}</span>
                  <span className="ui-meta">{t.params.map((p, i) => `{{${i + 1}}} = ${p}`).join(" · ")}</span>
                </div>
              ))}
            </div>
          </details>
        </div>
        <div className="ui-sec-t">Danke &amp; Bewertung</div>
        <form action={updateBrandReviewAction} className="ui-stack">
          <input type="hidden" name="id" value={b.id} />
          {hidden}
          <Check label="Nach der Abholung eine Danke-E-Mail mit Bewertungslink senden" name="reviewEnabled" checked={b.reviewEnabled} />
          <div className="ui-kgrid">
            <Field text label="Bewertungslink" name="reviewUrl" defaultValue={b.reviewUrl ?? ""} hint="https://… (Trustpilot, Google-Bewertung …)" />
            <Field label="Senden nach (Stunden nach dem Check-out)" name="reviewDelayHours" defaultValue={b.reviewDelayHours} hint="1–168, Standard 24" />
          </div>
          <span className="ui-meta">
            Gilt rechtlich als Werbung: geht nur an Website-Buchungen (Hinweis im Formular), nie an Kunden, die widersprochen haben, und enthält immer einen Abmeldelink.
          </span>
          <div><button className="btn" type="submit">Speichern</button></div>
        </form>

        <form action={sendTestWhatsappAction} className="ui-stack">
          <input type="hidden" name="id" value={b.id} />
          {hidden}
          <Field text label="WhatsApp-Test an" name="to" defaultValue="" hint="Meta-Vorlage hello_world; geht immer raus, auch im Testmodus" />
          <div><button className="btn soft" type="submit">WhatsApp-Test senden</button></div>
        </form>
      </section>
    </div>
  );
}
