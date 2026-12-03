// English for German server messages (see ./types.ts). Keys must be copied exactly from the source.
// Admin side: Tarife & Preise (rates, seasons, brand settings, look, sender, messages), Firmen, Zahlungskonten,
// Angebote senden (coupons, campaigns), Kanäle (channels, automatic intake), Belegung.
import type { Replacement, TextRules } from "./types";

const exact: Record<string, string> = {
  // ── Common ──
  "Marke nicht gefunden": "Brand not found",
  "Marke wählen": "Choose a brand",
  "Kein Zugriff auf diese Marke": "No access to this brand",
  "Keine Änderung": "No change",

  // ── Tarife & Preise: brand settings / links / look / sender / messages ──
  "Frist für unbezahlte Online-Buchungen: 5–1440 Minuten": "Hold time for unpaid online bookings: 5–1440 minutes",
  "Links gespeichert": "Links saved",
  "Logo für E-Mails muss PNG/JPG sein (E-Mail-Programme zeigen kein SVG)": "The e-mail logo must be PNG/JPG (e-mail programs do not show SVG)",
  "Farbe als Hex-Code, z. B. #FF5F00": "Colour as a hex code, e.g. #FF5F00",
  "Logo & Farbe gespeichert": "Logo & colour saved",
  "Zahlungskonto nicht gefunden": "Payment account not found",
  "Kontoauszug-Text: 2–12 Zeichen, nur Buchstaben, Ziffern, Leerzeichen, Punkt, Bindestrich (mind. ein Buchstabe)":
    "Statement text: 2–12 characters, only letters, digits, spaces, dot, hyphen (at least one letter)",
  'Absendername ungültig (max. 80 Zeichen, keine Zeilenumbrüche oder < > ")':
    'Invalid sender name (max. 80 characters, no line breaks or < > ")',
  "Absender-E-Mail ungültig": "Invalid sender e-mail",
  "Antwort-E-Mail ungültig": "Invalid reply-to e-mail",
  "SMS-Absender: 3–11 Buchstaben/Ziffern ohne Leerzeichen (mind. ein Buchstabe)":
    "SMS sender: 3–11 letters/digits without spaces (at least one letter)",
  "Telefonnummer ungültig": "Invalid phone number",
  "Mindestens eine Zahlungsart muss eingeschaltet bleiben.": "At least one payment method must stay switched on.",
  "Zahlung & Absender gespeichert": "Payment & sender saved",
  "Versandmodus ungültig": "Invalid sending mode",
  "Nachrichten gespeichert": "Messages saved",
  "Bitte eine gültige E-Mail-Adresse für die Test-E-Mail eingeben": "Please enter a valid e-mail address for the test e-mail",
  "Phone-Number-ID: nur Ziffern (aus Meta → WhatsApp → API-Setup)": "Phone Number ID: digits only (from Meta → WhatsApp → API Setup)",
  "Hinweis nach der Landung: höchstens 200 Zeichen": "Note after landing: at most 200 characters",
  "Für WhatsApp zuerst die Phone-Number-ID eintragen": "Enter the Phone Number ID first to use WhatsApp",
  "WhatsApp gespeichert": "WhatsApp saved",
  "Bewertungslink muss eine vollständige https://-Adresse sein": "The review link must be a full https:// address",
  "Für die Bewertungs-E-Mail zuerst den Bewertungslink eintragen": "Enter the review link first to use the review e-mail",
  "Bewertung gespeichert": "Review saved",
  "Bitte eine Telefonnummer mit Ländervorwahl eingeben, z. B. +49 170 1234567": "Please enter a phone number with country code, e.g. +49 170 1234567",

  // ── Rates & price tables ──
  "Name des Tarifs: 2–80 Zeichen": "Rate name: 2–80 characters",
  "Service ungültig": "Invalid service",
  "Standort gehört nicht zu dieser Marke": "The location does not belong to this brand",
  "Tarif angelegt – jetzt Preise eintragen": "Rate created – now enter the prices",
  "Tarif nicht gefunden": "Rate not found",
  "Name: 2–80 Zeichen": "Name: 2–80 characters",
  "Name: 2–60 Zeichen": "Name: 2–60 characters",
  "Name: 2–40 Zeichen": "Name: 2–40 characters",
  "Sortierung: Zahl 0–999": "Sort order: number 0–999",
  "Ungültiger Wert bei den Abweichungen": "Invalid value in the overrides",
  "Zuerst Preise speichern, dann aktivieren": "Save the prices first, then activate",
  "Tarif gespeichert": "Rate saved",
  "Saison nicht gefunden": "Season not found",
  "Bitte 31 Werte einfügen (der 31. = Preis je weiterer Tag)": "Please paste 31 values (the 31st = price per extra day)",
  "Preise gespeichert": "Prices saved",
  "Prozent: Zahl zwischen -90 und 300": "Percent: a number between -90 and 300",
  "Zuerst die Grundpreise speichern": "Save the base prices first",
  "Saisonpreisliste nicht gefunden": "Season price list not found",
  "Saisonpreisliste entfernt – in dieser Saison gilt der Grundpreis": "Season price list removed – the base price applies in this season",
  "Saison: Name 2–40 Zeichen": "Season: name 2–40 characters",
  "Saison steht schon oben": "The season is already at the top",
  "Mindestens eine Stufe eintragen": "Enter at least one tier",
  "Preisautomatik gespeichert": "Occupancy pricing saved",
  "Zeitfenster: 10–240 Minuten, z. B. 15, 30 oder 60": "Time window: 10–240 minutes, e.g. 15, 30 or 60",
  "Personen je Zeitfenster: 0–999": "Persons per time window: 0–999",
  "Zum Einschalten die Personen je Zeitfenster eintragen": "Enter the persons per time window to switch it on",
  "Shuttle-Kapazität gespeichert": "Shuttle capacity saved",
  "Extra: Name 2–80 Zeichen": "Extra: name 2–80 characters",
  "Extra: ungültiger Preis": "Extra: invalid price",
  "Extra nicht gefunden": "Extra not found",
  "Preis pro Zusatztag: ungültig": "Price per extra day: invalid",
  "Preis pro Zusatztag muss größer als 0 sein": "Price per extra day must be greater than 0",

  // ── Firmen (companies) ──
  "Firma nicht gefunden": "Company not found",
  "Das Rechnungskürzel kann nicht mehr geändert werden: es gibt schon Rechnungen mit diesem Nummernkreis":
    "The invoice prefix can no longer be changed: invoices with this number range already exist",
  "Firmenname: 2–120 Zeichen": "Company name: 2–120 characters",
  "Rechnungskürzel: 2–5 Großbuchstaben/Ziffern, beginnend mit einem Buchstaben (z. B. PG)":
    "Invoice prefix: 2–5 capital letters/digits, starting with a letter (e.g. PG)",
  "IBAN ungültig (z. B. DE12 3456 7890 1234 5678 90)": "Invalid IBAN (e.g. DE12 3456 7890 1234 5678 90)",
  "BIC ungültig (8 oder 11 Zeichen)": "Invalid BIC (8 or 11 characters)",
  "E-Mail ungültig": "Invalid e-mail",
  "USt-IdNr. ungültig (z. B. DE123456789)": "Invalid VAT ID (e.g. DE123456789)",
  Anschrift: "Address",
  "Steuernummer oder USt-IdNr.": "Tax number or VAT ID",

  // ── Zahlungskonten (payment accounts) ──
  "Kürzel: 2–40 Zeichen, nur a–z, 0–9 und Bindestrich": "Slug: 2–40 characters, only a–z, 0–9 and hyphen",
  "Schlüssel-Name: DEFAULT oder GROSSBUCHSTABEN/ZIFFERN/_ (2–40 Zeichen)": "Key name: DEFAULT or CAPITALS/DIGITS/_ (2–40 characters)",
  "Dieses Kürzel gibt es schon": "This slug already exists",
  "Konto nicht gefunden": "Account not found",

  // ── Angebote senden (coupons, campaigns) ──
  "Rabatt: ganze Zahl 1–100 %": "Discount: whole number 1–100 %",
  "Max. Einlösungen: Zahl ab 1 oder leer (unbegrenzt)": "Max. uses: number from 1 or empty (unlimited)",
  "„Buchbar bis“ liegt vor „Gültig ab“": "“Bookable until” is before “Valid from”",
  "Reisezeitraum: „bis“ liegt vor „von“": "Travel period: “to” is before “from”",
  "Gutschein nicht gefunden": "Coupon not found",
  "Code: 3–30 Zeichen, Buchstaben, Ziffern oder „-“": "Code: 3–30 characters, letters, digits or “-”",
  "Name der Aktion: 2–40 Zeichen (z. B. Sommer 2027)": "Offer name: 2–40 characters (e.g. Summer 2027)",
  "Betreff: 3–120 Zeichen": "Subject: 3–120 characters",
  "Text: 20–3000 Zeichen": "Text: 20–3000 characters",
  "Der Text muss den Platzhalter {code} enthalten": "The text must contain the placeholder {code}",
  "Bitte bestätigen, dass Text und Empfänger geprüft sind": "Please confirm that the text and recipients have been checked",
  "Keine Empfänger für diese Auswahl": "No recipients for this selection",
  "Aktion läuft nicht": "The offer is not running",

  // ── Kanäle (channels) ──
  "Kanal nicht gefunden": "Channel not found",
  "Produktcode des Portals: 1–60 Zeichen": "Portal product code: 1–60 characters",
  "Tarif nicht gefunden (nur Tarife der Marke des Kanals)": "Rate not found (only rates of the channel's brand)",
  "Zuordnung nicht gefunden": "Mapping not found",
  "Abruf fehlgeschlagen": "Fetch failed",
  "Art ungültig": "Invalid type",
  "Eingangsweg ungültig": "Invalid intake",
  "Provision: Prozent zwischen 0 und 100 (z. B. 20 oder 12,5)": "Commission: percent between 0 and 100 (e.g. 20 or 12.5)",
  "API-Adresse: nur https://…": "API address: https://… only",
  "Variable für den API-Schlüssel: muss mit XPARK_API_KEY_ oder CHANNEL_API_KEY_ beginnen (z. B. XPARK_API_KEY_DUS)":
    "Variable for the API key: must start with XPARK_API_KEY_ or CHANNEL_API_KEY_ (e.g. XPARK_API_KEY_DUS)",
  "API-Adresse: für diese Art ist nur der Server des Portals erlaubt (X-Park: https://x-parkairport.de)":
    "API address: only the portal's own server is allowed for this type (X-Park: https://x-parkairport.de)",
  "API-Adresse ist für dieses Portal nicht erlaubt": "API address is not allowed for this portal",
  "Variable für den API-Schlüssel ist nicht erlaubt (XPARK_API_KEY_… / CHANNEL_API_KEY_…)":
    "Variable for the API key is not allowed (XPARK_API_KEY_… / CHANNEL_API_KEY_…)",
  "Notiz: höchstens 500 Zeichen": "Note: at most 500 characters",
  // automatic intake (run log, problems, blockers, adapter errors)
  "Buchungsnummer fehlt oder ungültig": "Booking number missing or invalid",
  "Datum ungültig": "Invalid date",
  "Abreise vor Anreise": "Departure before arrival",
  "Aufenthalt länger als 365 Tage": "Stay longer than 365 days",
  "Preis fehlt": "Price missing",
  "Provision ungültig": "Invalid commission",
  "Name fehlt": "Name missing",
  "Personenzahl ungültig": "Invalid number of persons",
  "storniert, bei uns nicht vorhanden": "cancelled, not in our system",
  "bereits storniert": "already cancelled",
  "Storno vom Portal, Fahrzeug ist schon da – bitte im Büro klären": "Cancelled by the portal, but the car is already here – please resolve in the office",
  "bei uns storniert, beim Portal aktiv – bitte im Büro klären": "Cancelled here, active at the portal – please resolve in the office",
  unverändert: "unchanged",
  "Interner Fehler beim Speichern": "Internal error while saving",
  "Interner Fehler": "Internal error",
  "Zeitüberschreitung": "Timeout",
  "Verbindung fehlgeschlagen": "Connection failed",
  "Antwort hat ein unbekanntes Format": "The response has an unknown format",
  "Eintrag ist kein Objekt": "Entry is not an object",
  "ohne Erstattung": "without refund",
  "Erstattung": "refund",
  "Entscheidung: 3–500 Zeichen": "Decision: 3–500 characters",
  "Entscheidung gespeichert": "Decision saved",
  "Kanal ist aus": "Channel is off",
  "Eingang ist nicht „API – wir holen ab“": "Intake is not “API – we fetch”",
  "Für dieses Portal gibt es noch keinen Anschluss (Integrationsunterlagen fehlen)": "There is no connection for this portal yet (integration documents missing)",
  "Anschluss noch nicht fertig": "Connection not ready yet",
  "API-Adresse fehlt": "API address missing",
  "Variable für den API-Schlüssel fehlt": "Variable for the API key missing",

  // ── Belegung (occupancy, blocked days) ──
  "Kapazität: ganze Zahl 0–100000": "Capacity: whole number 0–100000",
  "Parkplatz gehört nicht zur Marke": "The lot does not belong to the brand",
  "Gesperrte Tage: Datum „von“ angeben": "Blocked days: enter the “from” date",
  "Gesperrte Tage: „bis“ liegt vor „von“": "Blocked days: “to” is before “from”",
  "Gesperrte Tage gespeichert": "Blocked days saved",
  "Eintrag nicht gefunden": "Entry not found",
  "Sperre aufgehoben": "Block removed",
};

// Labels used inside messages (brand settings, links, logo fields, coupon dates)
const LABEL: Record<string, string> = {
  "Inklusive Personen": "Included persons",
  "Preis je weitere Person": "Price per additional person",
  "Preis je Kindersitz": "Price per child seat",
  "Aufschlag Übergröße": "Oversize surcharge",
  "Mindestvorlauf (Stunden)": "Minimum lead time (hours)",
  "Kostenlose Stornierung (Stunden)": "Free cancellation (hours)",
  "Überziehung Parkhaus": "Overstay parking garage",
  "Überziehung Außenparkplatz": "Overstay outdoor lot",
  "Stammkunden-Rabatt": "Returning-customer discount",
  "MwSt.-Satz": "VAT rate",
  Impressum: "Legal notice",
  Datenschutz: "Privacy policy",
  AGB: "Terms",
  "Logo (helle Flächen)": "Logo (light backgrounds)",
  "Logo (dunkle Flächen)": "Logo (dark backgrounds)",
  Icon: "Icon",
  "Logo für E-Mails": "E-mail logo",
  "Gültig ab": "Valid from",
  "Buchbar bis": "Bookable until",
  "Reisezeitraum von": "Travel period from",
  "Reisezeitraum bis": "Travel period to",
};
const label = (s: string) => LABEL[s] ?? s;
const pct = (s: string) => s.replace(",", ".");
const what = (w: string) =>
  w.replace(/^Test-E-Mail an /, "Test e-mail to ").replace(/^WhatsApp-Test an /, "WhatsApp test to ");

const own: [RegExp, Replacement][] = [
  // brand settings / links / logo
  [/^ungültiger Wert bei „(.+)“$/, (m) => `invalid value for “${label(m[1])}”`],
  [/^„(.+)“ muss eine vollständige https:\/\/-Adresse sein$/, (m) => `“${label(m[1])}” must be a full https:// address`],
  [
    /^„(.+)“: Datei der App \(\/brands\/<marke>\/datei\.svg\) oder https:\/\/-Adresse$/,
    (m) => `“${label(m[1])}”: a file of the app (/brands/<brand>/file.svg) or an https:// address`,
  ],
  // test messages (SEND_RESULT_TEXT with "Test-E-Mail an …" / "WhatsApp-Test an …")
  [/^((?:Test-E-Mail|WhatsApp-Test) an \S*) gesendet$/, (m) => `${what(m[1])} sent`],
  [/^((?:Test-E-Mail|WhatsApp-Test) an \S*) nicht gesendet: (.+)$/, (m, tr) => `${what(m[1])} not sent: ${tr(m[2])}`],
  [/^((?:Test-E-Mail|WhatsApp-Test) an \S*) fehlgeschlagen: (.+)$/, (m, tr) => `${what(m[1])} failed: ${tr(m[2])}`],
  // rates & price tables
  [/^Preise ([+-]?[\d,.]+) % übernommen$/, (m) => `Prices ${pct(m[1])} % applied`],
  [/^(\d+) Tag\(e\): ungültiger Preis$/, "$1 day(s): invalid price"],
  [/^(\d+) Tag\(e\): Preis muss größer als 0 sein$/, "$1 day(s): price must be greater than 0"],
  [/^30 Preise \(optional 31\. = Zusatztag\) erwartet, gefunden: (\d+)$/, "Expected 30 prices (optional 31st = extra day), found: $1"],
  [/^Wert (\d+) \(„(.*)“\) ist kein gültiger Preis$/, "Value $1 (“$2”) is not a valid price"],
  [/^Saison „(.+)“ angelegt – jetzt Zeitraum eintragen$/, "Season “$1” created – now enter its period"],
  [/^Saison „(.+)“ gespeichert$/, "Season “$1” saved"],
  [/^Saison „(.+)“ gelöscht$/, "Season “$1” deleted"],
  [/^„(.+)“ nach oben verschoben$/, "“$1” moved up"],
  [/^Zeitraum (\d+) braucht „von“ und „bis“$/, "Period $1 needs “from” and “to”"],
  [/^Zeitraum (\d+) endet vor dem Beginn$/, "Period $1 ends before it starts"],
  [/^Stufe (\d+): Auslastung 1–100 %$/, "Tier $1: occupancy 1–100 %"],
  [/^Stufe (\d+): Aufschlag 1–100 %$/, "Tier $1: surcharge 1–100 %"],
  [/^Auslastung (\d+) % doppelt$/, "Occupancy $1 % appears twice"],
  [/^Extra „(.+)“ angelegt$/, "Extra “$1” created"],
  [/^Extra „(.+)“ gespeichert$/, "Extra “$1” saved"],
  // companies
  [/^Das Rechnungskürzel (\S+) gibt es schon$/, "The invoice prefix $1 already exists"],
  [/^(.+) → ohne Firma$/, "$1 → no company"],
  // coupons & campaigns
  [/^(Gültig ab|Buchbar bis|Reisezeitraum von|Reisezeitraum bis): ungültiges Datum$/, (m) => `${label(m[1])}: invalid date`],
  [/^Gutschein (\S+) gespeichert$/, "Coupon $1 saved"],
  [/^Gutschein (\S+) angelegt$/, "Coupon $1 created"],
  [/^Code (\S+) gibt es schon$/, "Code $1 already exists"],
  [
    /^Aktion „(.+)“ angelegt: Code (\S+), (\d+) E-Mails werden in den nächsten Minuten verschickt$/,
    "Offer “$1” created: code $2, $3 e-mails will be sent in the next few minutes",
  ],
  [/^Versand von „(.+)“ gestoppt \(der Code bleibt gültig\)$/, "Sending of “$1” stopped (the code stays valid)"],
  // channels
  [/^Unbekannter Status „(.*)“$/, "Unknown status “$1”"],
  [/^Währung (\S+) wird nicht unterstützt$/, "Currency $1 is not supported"],
  [/^Parkplatz überbelegt an (\d+) Tag\(en\) \(max\. (\d+) von (\d+)\)$/, "Lot over capacity on $1 day(s) (max. $2 of $3)"],
  [/^Kanal „(.+)“ gibt es schon$/, "Channel “$1” already exists"],
  [/^Kanal (.+) angelegt$/, "Channel $1 created"],
  [/^Kanal (.+) gespeichert$/, "Channel $1 saved"],
  [/^Produktcode „(.+)“ ist schon zugeordnet$/, "Product code “$1” is already mapped"],
  [/^Zuordnung (.+) entfernt$/, "Mapping $1 removed"],
  [/^Buchungsnummer von (.+): bitte ausfüllen$/, "Booking number from $1: please fill in"],
  [/^Preis laut (.+) \(brutto\): bitte ausfüllen$/, "Price according to $1 (gross): please fill in"],
  [/^Produktcode „(.*)“ ist keinem Tarif zugeordnet \(Kanäle → Produkte\)$/, "Product code “$1” is not mapped to a rate (Channels → Products)"],
  [/^Variable (\S+) ist auf dem Server nicht gesetzt$/, "Variable $1 is not set on the server"],
  [/^(\d+) Fehler$/, "$1 errors"],
  [/^(\d+) Buchung\(en\) nicht übernommen$/, "$1 booking(s) not imported"],
  // run summary "3 abgerufen · 1 neu · 0 geändert · 0 storniert · 2 unverändert · 1 Fehler" (also as parts)
  [
    /^(\d+) abgerufen · (\d+) neu · (\d+) geändert · (\d+) storniert · (\d+) unverändert(?: · (\d+) Fehler)?$/,
    (m) => `${m[1]} fetched · ${m[2]} new · ${m[3]} changed · ${m[4]} cancelled · ${m[5]} unchanged${m[6] ? ` · ${m[6]} errors` : ""}`,
  ],
  [/^(\d+) abgerufen$/, "$1 fetched"],
  [/^(\d+) neu$/, "$1 new"],
  [/^(\d+) geändert$/, "$1 changed"],
  [/^(\d+) storniert$/, "$1 cancelled"],
  [/^(\d+) unverändert$/, "$1 unchanged"],
  // occupancy
  [/^(\d+) Stellplätze gespeichert$/, "$1 spaces saved"],
];

/** A known message on its own (exact or one of the patterns above), or null. */
function known(s: string, tr: (x: string) => string): string | null {
  const hit = exact[s];
  if (hit !== undefined) return hit;
  for (const [re, rep] of own) {
    const m = re.exec(s);
    if (!m) continue;
    return typeof rep === "function" ? rep(m, tr) : rep.replace(/\$(\d)/g, (_, i: string) => m[Number(i)] ?? "");
  }
  return null;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const TAIL = [...Object.keys(exact).map(esc), ...own.map(([re]) => re.source.slice(1, -1))].map((s) => `(?:${s})`).join("|");

export const rules: TextRules = {
  exact,
  patterns: [
    ...own,
    // "<brand / rate / channel / lot name>: <known message>" (most admin messages are prefixed with a name)
    [new RegExp(`^([^:\\n]{1,80}?): ((?:${TAIL}))$`), (m, tr) => `${m[1]}: ${known(m[2], tr) ?? m[2]}`],
    // "<name> gespeichert" / "<name> angelegt" (brand, payment account); kept last, names only
    [/^([^:;·\n„“]{1,80}) gespeichert$/, "$1 saved"],
    [/^([^:;·\n„“]{1,80}) angelegt$/, "$1 created"],
  ],
};
