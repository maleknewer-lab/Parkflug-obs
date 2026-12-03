// English for German server messages (see ./types.ts). Keys must be copied exactly from the source.
// Covers bookings, public booking / quote / manage pages, pricing, payments, transfers, cash, flights,
// invoices (UI messages only), staff, rate limiting and message-log reasons.
import type { Replacement, TextRules } from "./types";

/** Field labels used inside form errors ("<label>: bitte ausfüllen"). */
const LABEL: Record<string, string> = {
  Vorname: "First name",
  Nachname: "Last name",
  "E-Mail": "E-mail",
  Telefon: "Phone",
  Kennzeichen: "Plate",
  "Extra-Menge": "Extra quantity",
  "Manueller Preis": "Manual price",
  Firma: "Company",
  Hinflug: "Outbound flight",
  Rückflug: "Return flight",
  Erwachsene: "Adults",
  Kinder: "Children",
  Babyschale: "Baby seat",
  Kindersitz: "Child seat",
  Sitzerhöhung: "Booster seat",
  Fahrzeug: "Vehicle",
  "Externe Buchungsnummer": "External booking number",
  Provision: "Commission",
  Kundenhinweis: "Customer note",
  "Interne Notiz": "Internal note",
  "Rechnung: Firma": "Billing: company",
  "Rechnung: z. Hd.": "Billing: attention of",
  "Rechnung: Adresse": "Billing: address",
  "Preis laut Portal": "Portal price",
  Grund: "Reason",
  Passwort: "Password",
  Gutschein: "Coupon",
  Anreise: "Arrival",
  Abreise: "Departure",
  Rückkehr: "Return",
};
const label = (s: string, tr: (s: string) => string) => LABEL[s] ?? tr(s);

const WHAT: Record<string, string> = { Anreise: "arrival", Rückkehr: "return" };

/** Names of messages in "<what> gesendet" banners. */
const sentWhat = (s: string): string => {
  if (s === "Buchungsbestätigung") return "Booking confirmation";
  if (s === "Übergabeprotokoll") return "Handover protocol";
  let m = /^Rechnung (\S+)$/.exec(s);
  if (m) return `Invoice ${m[1]}`;
  m = /^Test-E-Mail an (.+)$/.exec(s);
  if (m) return `Test e-mail to ${m[1]}`;
  m = /^WhatsApp-Test an (.+)$/.exec(s);
  if (m) return `WhatsApp test to ${m[1]}`;
  return s;
};
const SENT_WHAT = "(Buchungsbestätigung|Übergabeprotokoll|Rechnung \\S+|Test-E-Mail an \\S+|WhatsApp-Test an \\S+)";

const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const PLURAL: Record<string, [string, string]> = {
  Kind: ["child", "children"],
  Kinder: ["child", "children"],
  Kindersitz: ["child seat", "child seats"],
  Kindersitze: ["child seat", "child seats"],
  Erwachsener: ["adult", "adults"],
  Erwachsene: ["adult", "adults"],
  Tag: ["day", "days"],
  Tage: ["day", "days"],
};
const plural = (n: string, word: string) => `${n} ${PLURAL[word]![n === "1" ? 0 : 1]}`;

const refundNote = (s: string): string => {
  if (s === "") return "";
  if (s === " – über Stripe automatisch erstattet") return " – refunded automatically via Stripe";
  const m = /^ – ACHTUNG: (.+) € konnten nicht automatisch erstattet werden, bitte manuell in Stripe erstatten$/.exec(s);
  if (m) return ` – ATTENTION: ${m[1]} € could not be refunded automatically, please refund by hand in Stripe`;
  return s;
};

const patterns: ReadonlyArray<readonly [RegExp, Replacement]> = [
  // ── Form validation (lib/booking/form.ts, quote.ts) ──
  [/^(.+): bitte ausfüllen$/, (m, tr) => `${label(m[1], tr)}: required`],
  [/^(.+): höchstens (\d+) Zeichen\.?$/, (m, tr) => `${label(m[1], tr)}: at most ${m[2]} characters`],
  [/^(.+): Zahl zwischen (\d+) und (\d+)$/, (m, tr) => `${label(m[1], tr)}: number between ${m[2]} and ${m[3]}`],
  [/^(.+): ungültiger Betrag$/, (m, tr) => `${label(m[1], tr)}: invalid amount`],
  [/^(.+): ungültige Flugnummer \(z\. B\. EW9421\)$/, (m, tr) => `${label(m[1], tr)}: invalid flight number (e.g. EW9421)`],
  [/^Buchungsdauer: höchstens (\d+) Tage$/, "Booking length: at most $1 days"],
  [/^Passwort: mindestens (\d+) Zeichen\.$/, "Password: at least $1 characters."],

  // ── Public quote / booking (lib/booking/public-quote.ts, availability.ts, capacity.ts) ──
  [
    /^Online-Buchungen sind frühestens (\d+) Std\. vor der Anreise möglich \(früheste Anreise: (.+) Uhr\)\. Bitte rufen Sie uns an, wenn es kurzfristiger sein muss\.$/,
    "Online bookings are possible at the earliest $1 h before arrival (earliest arrival: $2). Please call us if it is more urgent.",
  ],
  [
    /^(Anreise|Rückkehr) am (\S+) ist online nicht möglich: (?:am (\S+)|vom (\S+) bis (\S+)) keine Annahme\/Abholung(?: \((.*)\))?\. Bitte wählen Sie einen anderen Tag oder rufen Sie uns an\.$/,
    (m) => {
      const what = m[1] === "Anreise" ? "Arrival" : "Return";
      const span = m[3] ? `on ${m[3]}` : `from ${m[4]} to ${m[5]}`;
      const reason = m[6] ? ` (${m[6]})` : "";
      return `${what} on ${m[2]} is not possible online: no drop-off/pickup ${span}${reason}. Please choose another day or call us.`;
    },
  ],
  [
    /^Der Shuttle ist zur (Anreise|Rückkehr) zwischen (\S+) Uhr bereits ausgebucht \(noch (\d+) (?:Platz|Plätze) frei\)\.(.*)$/,
    (m) => {
      const free = `${m[3]} ${m[3] === "1" ? "seat" : "seats"} left`;
      const alt = /^ Freie Zeiten am selben Tag: (.+) Uhr\.$/.exec(m[4]);
      const rest = alt ? ` Free times on the same day: ${alt[1]}.` : m[4] ? " Please choose another time or call us." : "";
      return `The shuttle is already fully booked for the ${WHAT[m[1]]} between ${m[2]} (${free}).${rest}`;
    },
  ],
  [
    /^Der Preis konnte gerade nicht berechnet werden\. Bitte versuchen Sie es in einem Moment erneut\.(.*)$/s,
    "The price could not be calculated just now. Please try again in a moment.$1",
  ],
  [/^Der Preis konnte gerade nicht berechnet werden\.(.*)$/s, "The price could not be calculated just now.$1"],
  [
    /^Die Buchung konnte gerade nicht gespeichert werden\. Bitte versuchen Sie es in einem Moment erneut\.(.*)$/s,
    "The booking could not be saved just now. Please try again in a moment.$1",
  ],
  [/^Extra „(.+)“ ist nicht aktiv$/, "Extra “$1” is not active"],

  // ── Price lines (lib/pricing/calculate.ts) ──
  [/^Parken \((\d+) (Tag|Tage)\)$/, (m) => `Parking (${plural(m[1], m[2])})`],
  [/^Aufschlag Übergröße \((.+) %\)$/, "Oversize surcharge ($1 %)"],
  [/^Gutschein \((.+) %\)$/, "Coupon ($1 %)"],
  [/^Stammkunden-Rabatt \((.+) %\)$/, "Returning-customer discount ($1 %)"],
  [/^Stufe (\d+): Auslastung 1–100 %$/, "Tier $1: occupancy 1–100 %"],
  [/^Stufe (\d+): Aufschlag 1–100 %$/, "Tier $1: surcharge 1–100 %"],
  [/^Auslastung (\d+) % doppelt$/, "Occupancy $1 % appears twice"],

  // ── Admin bookings (app/actions/bookings.ts) ──
  [/^Buchung (\S+) angelegt$/, "Booking $1 created"],
  [/^Hinweis: diese Telefonnummer gehört auch zu (.+) \(Kunden → zusammenführen\)$/, "Note: this phone number also belongs to $1 (Customers → merge)"],
  [/^(.+)-Buchung (\S+) ist schon eingetragen \(Buchung (\S+)\)$/, "$1 booking $2 has already been entered (booking $3)"],
  [
    /^Neuer Preis (.+) € übernommen( – Nachzahlung kassieren| – Differenz erstatten)?$/,
    (m) =>
      `New price ${m[1]} € applied${m[2] === " – Nachzahlung kassieren" ? " – collect the extra payment" : m[2] ? " – refund the difference" : ""}`,
  ],
  [/^Storniert \(kostenlos\)\. Rückzahlung: (.+?) €(.*)$/, (m) => `Cancelled (free). Refund: ${m[1]} €${refundNote(m[2])}`],
  [/^Storniert nach Frist – keine Erstattung(?:, offen: (.+) €)?$/, (m) => `Cancelled after the deadline – no refund${m[1] ? `, open: ${m[1]} €` : ""}`],
  [/^(.+) mit (.+) zusammengeführt$/, "Merged $1 into $2"],

  // ── Transfers / driver app (app/actions/transfers.ts) ──
  [/^(Check-in|Check-out) nicht möglich \(Status: (.+)\)$/, (m, tr) => `${m[1]} not possible (status: ${tr(m[2])})`],
  [/^Eingecheckt · (.+) € (bar|per EC) kassiert$/, (m) => `Checked in · ${m[1]} € collected ${m[2] === "bar" ? "in cash" : "by EC card"}`],
  [/^Ausgecheckt · (.+) € (bar|per EC) kassiert$/, (m) => `Checked out · ${m[1]} € collected ${m[2] === "bar" ? "in cash" : "by EC card"}`],
  [/^Bitte (.+) € kassieren und Bar oder EC wählen$/, "Please collect $1 € and choose cash or EC"],
  [/^Bitte bestätigen, dass (.+) € erhalten wurden$/, "Please confirm that $1 € were received"],

  // ── Cash (app/actions/cash.ts) ──
  [/^Kasse abgeschlossen · Differenz (.+) €$/, "Register closed · difference $1 €"],
  [/^Mehr als Ihr Bargeld heute \((.+) €\)$/, "More than your cash today ($1 €)"],
  [/^(.+) € an das Büro übergeben$/, "$1 € handed over to the office"],

  // ── Invoices (app/actions/invoices.ts, lib/invoices/list.ts) ──
  [/^Rechnung (\S+) erstellt$/, "Invoice $1 created"],
  [/^Stornorechnung (\S+) erstellt – jetzt kann eine neue Rechnung erstellt werden$/, "Cancellation invoice $1 created – a new invoice can now be created"],
  [new RegExp(`^(${MONTHS.join("|")}) (\\d{4})$`), (m) => `${MONTHS_EN[MONTHS.indexOf(m[1])]} ${m[2]}`],

  // ── Messages (SEND_RESULT_TEXT, lib/notifications) ──
  [new RegExp(`^${SENT_WHAT} gesendet$`), (m) => `${sentWhat(m[1])} sent`],
  [new RegExp(`^${SENT_WHAT} nicht gesendet: (.+)$`), (m, tr) => `${sentWhat(m[1])} not sent: ${tr(m[2])}`],
  [new RegExp(`^${SENT_WHAT} fehlgeschlagen: (.+)$`), (m, tr) => `${sentWhat(m[1])} failed: ${tr(m[2])}`],
  [/^Testempfänger: „(.+)“ ist keine E-Mail-Adresse oder Telefonnummer$/, "Test recipients: “$1” is not an e-mail address or phone number"],

  // ── Flights (lib/flights) ──
  [/^gelandet (\d{1,2}:\d{2})$/, "landed $1"],
  [/^früher · (\d{1,2}:\d{2})$/, "early · $1"],
  [/^pünktlich (\d{1,2}:\d{2})$/, "on time $1"],
  [/^Abflug (\d{1,2}:\d{2})$/, "Departure $1"],
  [/^Flugstatus: (.+)$/, (m, tr) => `Flight status: ${tr(m[1])}`],
  [/^Flugdaten-API antwortet (\d+)$/, "Flight data API answered $1"],

  // ── Staff (app/actions/staff.ts) ──
  [/^Einladung an (\S+) gesendet \(Link gilt (\d+) Stunden\)\.$/, "Invitation sent to $1 (link valid for $2 hours)."],
  [/^Link zum Passwort setzen an (\S+) gesendet \(gilt (\d+) Stunden\)\.$/, "Link to set a password sent to $1 (valid for $2 hours)."],
  [/^Benutzer angelegt, aber die E-Mail ging nicht raus: (.+)\.$/, (m, tr) => `User created, but the e-mail was not sent: ${tr(m[1])}.`],
  [/^E-Mail ging nicht raus: (.+)\.$/, (m, tr) => `E-mail was not sent: ${tr(m[1])}.`],

  // ── Small counts (lib/format.ts plural) ──
  [/^(\d+) (Kind|Kinder|Kindersitz|Kindersitze|Erwachsener|Erwachsene)$/, (m) => plural(m[1], m[2])],
];

export const rules: TextRules = {
  exact: {
    // ── Form validation (lib/booking/form.ts, quote.ts, public-form.ts) ──
    "Telefon: bitte ausfüllen": "Phone: required",
    "Kennzeichen: bitte im Format „D-XP 123“ eingeben – oder „Ausländisches Kennzeichen“ ankreuzen":
      "Plate: please use the format “D-XP 123” – or tick “Foreign plate”",
    "E-Mail: ungültige Adresse": "E-mail: invalid address",
    "Telefon: ungültige Nummer": "Phone: invalid number",
    "Anreise: ungültiges Datum oder Uhrzeit": "Arrival: invalid date or time",
    "Abreise: ungültiges Datum oder Uhrzeit": "Departure: invalid date or time",
    "Abreise darf nicht vor der Anreise liegen": "Departure must not be before arrival",
    "Kennzeichen ungültig – z. B. D-XP 123 (Buchstaben und Ziffern)": "Invalid plate – e.g. D-XP 123 (letters and digits)",
    "Zahlart ungültig": "Invalid payment method",
    "Bezahlt: bitte die Zahlart wählen": "Paid: please choose the payment method",
    "Quelle ungültig": "Invalid source",
    "USt-IdNr.: ungültiges Format (z. B. DE123456789)": "VAT ID: invalid format (e.g. DE123456789)",
    "Gutschein: zu lang": "Coupon: too long",
    "Bitte einen Tarif wählen": "Please choose a rate",
    "Anreise: bitte Datum und Uhrzeit angeben": "Arrival: please enter date and time",
    "Abreise: bitte Datum und Uhrzeit angeben": "Departure: please enter date and time",
    "Die Abreise darf nicht vor der Anreise liegen": "Departure must not be before arrival",

    // ── Price calculation (lib/booking/server.ts, public-quote.ts, availability.ts) ──
    "Abreise liegt vor der Anreise": "Departure is before arrival",
    "Ungültige Anzahl bei Personen, Sitzen oder Extras": "Invalid number of persons, seats or extras",
    "Die Preisliste dieses Tarifs ist unvollständig": "This rate's price list is incomplete",
    "Kindersitze sind für diesen Tarif nicht aktiviert": "Child seats are not enabled for this rate",
    "Gutschein ist nicht gültig (abgelaufen, inaktiv oder noch nicht gültig)": "Coupon is not valid (expired, inactive or not valid yet)",
    "Gutschein gilt nicht für dieses Anreisedatum": "Coupon is not valid for this arrival date",
    "Tarif nicht gefunden": "Rate not found",
    "Dieser Tarif ist nicht aktiv": "This rate is not active",
    "Für diesen Tarif sind noch keine Preise hinterlegt": "No prices have been entered for this rate yet",
    "Ein gewähltes Extra gehört nicht zu dieser Marke": "A selected extra does not belong to this brand",
    "Gutschein unbekannt": "Unknown coupon",
    "Gutschein gilt nicht für diese Marke": "Coupon is not valid for this brand",
    "Gutschein wurde bereits so oft eingelöst wie erlaubt": "Coupon has already been used as often as allowed",
    "Dieser Tarif ist nicht verfügbar": "This rate is not available",
    "Fast ausgebucht": "Almost fully booked",
    "Für diesen Zeitraum ist der Parkplatz leider ausgebucht. Bitte wählen Sie einen anderen Tarif oder Zeitraum oder rufen Sie uns an.":
      "Unfortunately the car park is fully booked for this period. Please choose another rate or period, or call us.",

    // ── Price lines (lib/pricing/calculate.ts) ──
    "Zusätzliche Personen": "Additional persons",
    Kindersitze: "Child seats",
    Gutschein: "Coupon",
    "Mindestens eine Zahlungsart muss eingeschaltet bleiben.": "At least one payment method must stay switched on.",

    // ── Customer cancellation (lib/booking/customer-cancel.ts, app/actions/manage-booking.ts) ──
    "Diese Buchung ist bereits storniert.": "This booking is already cancelled.",
    "Ihr Fahrzeug ist bereits bei uns – eine Stornierung ist nicht mehr möglich.": "Your vehicle is already with us – cancellation is no longer possible.",
    "Die Zahlung wurde nicht abgeschlossen. Ohne Zahlung verfällt die Buchung automatisch.":
      "The payment was not completed. Without payment the booking expires automatically.",
    "Diese Buchung wurde über einen Partner gebucht. Bitte stornieren Sie dort.": "This booking was made through a partner. Please cancel it there.",
    "Diese Buchung wurde vor Ort bezahlt. Bitte kontaktieren Sie uns für die Stornierung.":
      "This booking was paid on site. Please contact us to cancel it.",
    "Die kostenlose Stornierungsfrist ist abgelaufen. Bitte kontaktieren Sie uns.": "The free cancellation period has expired. Please contact us.",
    "Ungültiger Buchungscode.": "Invalid booking code.",
    "Bitte bestätigen Sie, dass Sie die Buchung stornieren möchten.": "Please confirm that you want to cancel the booking.",
    "Die E-Mail-Adresse passt nicht zu dieser Buchung.": "The e-mail address does not match this booking.",
    "Die Stornierung konnte gerade nicht gespeichert werden. Bitte versuchen Sie es in einem Moment erneut.":
      "The cancellation could not be saved just now. Please try again in a moment.",

    // ── Public booking (app/actions/public-booking.ts, public-quote.ts) ──
    "Diese Buchungsseite ist nicht verfügbar": "This booking page is not available",
    "Die Sitzung ist abgelaufen. Bitte laden Sie die Seite neu.": "The session has expired. Please reload the page.",
    "Bitte akzeptieren Sie AGB und Datenschutz.": "Please accept the terms and the privacy policy.",
    "Bitte zuerst die Reisedaten angeben": "Please enter the travel dates first",
    "Bitte wählen Sie eine Zahlungsart. Diese Zahlungsart ist zurzeit nicht verfügbar.":
      "Please choose a payment method. This payment method is currently not available.",
    "Online-Zahlung ist erst ab 0,50 € möglich. Bitte wählen Sie eine Zahlung vor Ort.":
      "Online payment is only possible from 0.50 €. Please choose payment on site.",
    "Online-Zahlung ist zurzeit nicht verfügbar. Bitte wählen Sie Barzahlung vor Ort.":
      "Online payment is currently not available. Please choose cash payment on site.",
    "Die Online-Zahlung konnte nicht gestartet werden. Bitte versuchen Sie es erneut oder wählen Sie Barzahlung.":
      "The online payment could not be started. Please try again or choose cash payment.",
    "Bitte versuchen Sie es noch einmal.": "Please try again.",
    "Zu viele Gutschein-Prüfungen. Bitte versuchen Sie es in einigen Minuten erneut.": "Too many coupon checks. Please try again in a few minutes.",
    "Bitte Reisedaten angeben": "Please enter the travel dates",
    "Zu viele Anfragen. Bitte versuchen Sie es in einigen Minuten erneut.": "Too many requests. Please try again in a few minutes.",

    // ── Payments (lib/payments/status.ts) ──
    "Nur für Mitarbeiter sichtbar: Online-Zahlung ist aus, weil dieser Marke kein Zahlungskonto zugeordnet ist (Tarife & Preise → Zahlung & Absender).":
      "Visible to staff only: online payment is off because this brand has no payment account (Rates & prices → Payment & sender).",
    "Nur für Mitarbeiter sichtbar: Online-Zahlung ist aus, weil das Zahlungskonto inaktiv ist (Zahlungskonten).":
      "Visible to staff only: online payment is off because the payment account is inactive (Payment accounts).",
    "Nur für Mitarbeiter sichtbar: Online-Zahlung ist aus, weil Schlüssel-Variablen fehlen oder ungültig sind (Zahlungskonten: ❌ prüfen).":
      "Visible to staff only: online payment is off because key variables are missing or invalid (Payment accounts: check ❌).",

    // ── Admin bookings (app/actions/bookings.ts) ──
    "Kein Zugriff auf diese Marke": "No access to this brand",
    "Kanal nicht gefunden (nur aktive Kanäle der Marke)": "Channel not found (only active channels of the brand)",
    "Preis laut Portal: ungültiger Betrag": "Portal price: invalid amount",
    "Kundendaten aktualisiert (gleiche E-Mail)": "Customer data updated (same e-mail)",
    "Buchung nicht gefunden": "Booking not found",
    "Stornierte Buchungen können nicht bearbeitet werden": "Cancelled bookings cannot be edited",
    "Der Tarif gehört nicht zu dieser Marke": "The rate does not belong to this brand",
    "Der gewählte Tarif ist nicht aktiv": "The selected rate is not active",
    "Zahlart „Online“ kann nicht manuell gesetzt werden": "Payment method “Online” cannot be set by hand",
    "Quelle „Website“ kann nicht manuell gesetzt werden": "Source “Website” cannot be set by hand",
    "Keine Änderungen": "No changes",
    "Änderungen gespeichert": "Changes saved",
    "Stornierte Buchungen können nicht geändert werden": "Cancelled bookings cannot be changed",
    "Portal-Buchung: der Preis des Portals wird nicht neu berechnet": "Portal booking: the portal's price is not recalculated",
    "Preis ist bereits aktuell": "Price is already up to date",
    "Buchung ist bereits storniert": "Booking is already cancelled",
    "Das Fahrzeug ist bereits angekommen – Stornierung nicht möglich": "The vehicle has already arrived – cancellation not possible",
    "Storniert (kostenlos)": "Cancelled (free)",

    // ── Customers (app/actions/customers.ts) ──
    "Ungültige Auswahl": "Invalid selection",
    "Kunde nicht gefunden": "Customer not found",

    // ── Transfers (lib/transfers/flow.ts, app/actions/transfers.ts) ──
    Erwartet: "Expected",
    Eingecheckt: "Checked in",
    "Zum Flughafen gebracht": "Taken to the airport",
    "Wartet auf Rückkehr": "Waiting for return",
    "Zurück am Parkplatz": "Back at the car park",
    Ausgecheckt: "Checked out",
    "Stellplatz: nur Buchstaben, Ziffern und - (z. B. P3-48)": "Parking space: only letters, digits and - (e.g. P3-48)",
    "Kilometerstand: bitte nur Zahlen": "Mileage: digits only",
    "Bitte den Kunden unterschreiben lassen": "Please let the customer sign",
    "Bitte Bar oder EC wählen": "Please choose cash or EC",
    "Dieses Fahrzeug wurde gerade schon eingecheckt": "This vehicle has just been checked in already",
    "Der Status wurde inzwischen geändert": "The status has been changed in the meantime",
    "Dieses Fahrzeug wurde gerade schon ausgecheckt": "This vehicle has just been checked out already",

    // ── Cash (app/actions/cash.ts, lib/cash/server.ts) ──
    "Ohne Firma": "No company",
    "Kasse nicht gefunden": "Register not found",
    "Nur Büro und Admin schließen die Kasse ab": "Only office and admin close the register",
    "Wechselgeld: bitte einen Betrag eingeben": "Opening float: please enter an amount",
    "Gezählt: bitte den gezählten Betrag eingeben": "Counted: please enter the counted amount",
    "Übergabe nur für heute": "Handover for today only",
    "Bitte den übergebenen Betrag eingeben": "Please enter the amount handed over",

    // ── Dashboard greeting (lib/attendance) ──
    "Guten Morgen": "Good morning",
    "Guten Tag": "Good afternoon",
    "Guten Abend": "Good evening",

    // ── Flights (lib/flights) ──
    "Abflug annulliert": "Departure cancelled",
    gelandet: "landed",
    annulliert: "cancelled",
    umgeleitet: "diverted",
    "Status unbekannt": "Status unknown",
    "Keine gültige Rückflugnummer": "No valid return flight number",
    "Kein Flug mit dieser Nummer landet an diesem Tag in DUS": "No flight with this number lands at DUS on this day",
    "Kein Abflug mit dieser Nummer ab DUS gefunden": "No departure with this number from DUS found",
    "AERODATABOX_API_KEY fehlt": "AERODATABOX_API_KEY is missing",
    Fehler: "Error",
    "Flugstatus aktualisiert": "Flight status updated",

    // ── History values (lib/format.ts) ──
    ja: "yes",
    nein: "no",

    // ── Invoices (lib/invoices/rules.ts, server.ts, app/actions/invoices.ts) ──
    "Es gibt schon eine gültige Rechnung – zuerst stornieren": "There is already a valid invoice – cancel it first",
    "Die Buchung ist noch nicht bestätigt": "The booking is not confirmed yet",
    "Kostenlos stornierte Buchung – keine Rechnung": "Booking cancelled free of charge – no invoice",
    "Der Preis ist 0 € – keine Rechnung": "The price is 0 € – no invoice",
    "Die Marke ist keiner Firma zugeordnet (Verwaltung → Firmen)": "The brand is not assigned to a company (Administration → Companies)",
    "Die Firma hat noch kein Rechnungskürzel (Verwaltung → Firmen)": "The company has no invoice prefix yet (Administration → Companies)",
    "Eine Stornorechnung kann nicht storniert werden": "A cancellation invoice cannot be cancelled",
    "Buchung kostenlos storniert": "Booking cancelled free of charge",
    "Preis 0 €": "Price 0 €",
    "Betrag geändert – neue Rechnung": "Amount changed – new invoice",
    "Unerwarteter Fehler": "Unexpected error",
    "Rechnung nicht gefunden": "Invoice not found",
    "Diese Rechnung ist bereits storniert": "This invoice is already cancelled",
    "Die Rechnung konnte gerade nicht gespeichert werden. Bitte erneut versuchen.": "The invoice could not be saved just now. Please try again.",
    "Bitte einen Grund für die Stornierung angeben (3–200 Zeichen)": "Please give a reason for the cancellation (3–200 characters)",

    // ── Message reasons (lib/notifications, lib/whatsapp) ──
    "Kein Empfänger hinterlegt": "No recipient on file",
    "SMTP-Variablen fehlen auf dem Server (siehe Tarife & Preise → Nachrichten)": "SMTP variables are missing on the server (see Rates & prices → Messages)",
    "Keine gültige Telefonnummer": "No valid phone number",
    "WhatsApp ist für diese Marke nicht eingerichtet": "WhatsApp is not set up for this brand",
    "Keine gültige Telefonnummer (mit Ländervorwahl)": "No valid phone number (with country code)",
    "Marke nicht gefunden": "Brand not found",
    "Nur bestätigte Buchungen erhalten eine Bestätigung": "Only confirmed bookings get a confirmation",
    "PUBLIC_APP_URL fehlt": "PUBLIC_APP_URL is missing",
    "Buchung ist nicht storniert": "Booking is not cancelled",
    "Noch kein Check-in": "No check-in yet",
    "AUTH_SECRET oder App-Adresse fehlt (Abmeldelink)": "AUTH_SECRET or app address is missing (unsubscribe link)",
    "Aus – nichts wird gesendet": "Off – nothing is sent",
    "Test – nur an die Testempfänger": "Test – only to the test recipients",
    "Live – an alle Kunden": "Live – to all customers",
    "Testempfänger: höchstens 20 Einträge": "Test recipients: at most 20 entries",
    "Versand für diese Marke ausgeschaltet": "Sending is switched off for this brand",
    "Server erlaubt keinen Live-Versand (MESSAGES_ALLOW_LIVE) – nur Testempfänger":
      "Server does not allow live sending (MESSAGES_ALLOW_LIVE) – test recipients only",
    "Testmodus: Empfänger steht nicht in der Testliste": "Test mode: recipient is not on the test list",
    "Keine Absenderadresse: in Tarife & Preise → Zahlung & Absender eintragen": "No sender address: enter it in Rates & prices → Payment & sender",
    "Keine Absenderadresse: SMTP_FROM oder SMTP_USER (E-Mail-Adresse) setzen": "No sender address: set SMTP_FROM or SMTP_USER (e-mail address)",
    "WHATSAPP_TOKEN fehlt": "WHATSAPP_TOKEN is missing",
    "WhatsApp: Phone-Number-ID ungültig": "WhatsApp: invalid Phone Number ID",
    "WhatsApp: keine Nachrichten-ID erhalten": "WhatsApp: no message ID received",

    // ── Staff (lib/staff.ts, lib/staff-token.ts, app/actions/staff*.ts) ──
    "Name fehlt.": "Name is missing.",
    "E-Mail ist ungültig.": "E-mail is invalid.",
    "Rolle ungültig.": "Invalid role.",
    "Dieser Link wurde bereits benutzt. Bitte melden Sie sich mit Ihrem Passwort an oder bitten Sie den Admin um einen neuen Link.":
      "This link has already been used. Please sign in with your password or ask the admin for a new link.",
    "Dieser Link ist abgelaufen. Bitte bitten Sie den Admin um einen neuen Link.": "This link has expired. Please ask the admin for a new link.",
    "Dieser Zugang ist deaktiviert.": "This login is deactivated.",
    "Passwort: höchstens 200 Zeichen.": "Password: at most 200 characters.",
    "Die beiden Passwörter sind nicht gleich.": "The two passwords do not match.",
    "Dieser Link ist ungültig.": "This link is invalid.",
    "Diese E-Mail existiert bereits.": "This e-mail already exists.",
    "Benutzer angelegt. Passwort jetzt notieren – es wird nur einmal angezeigt.": "User created. Note the password now – it is shown only once.",
    "Diesen Link dem Mitarbeiter selbst schicken (nur einmal sichtbar):": "Send this link to the employee yourself (visible only once):",
    "Benutzer nicht gefunden.": "User not found.",
    "Neues Passwort gesetzt. Nur einmal sichtbar.": "New password set. Visible only once.",
    "Der Zugang ist gesperrt – zuerst entsperren.": "The login is locked – unlock it first.",
    "unbekannter Fehler": "unknown error",
    "Büro / Disposition": "Office / dispatch",
  },
  patterns,
};
