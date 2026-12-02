// E-mail texts (German) as pure functions: every template returns subject, plain text and HTML.
// Everything coming from the database is escaped. Calm, simple HTML (tables + inline styles), because
// e-mail programs ignore style sheets. Unit-tested in tests/notifications.test.ts.

export type Mail = { subject: string; text: string; html: string };

export type MailFooter = {
  brandName: string;
  companyName: string | null;
  companyAddress: string | null;
  phone: string | null;
  replyTo: string | null;
  impressumUrl: string | null;
  privacyUrl: string | null;
  termsUrl: string | null;
  logoUrl?: string | null; // absolute https/http address of the brand's PNG e-mail logo (Brand.logoEmailUrl)
};

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const safeUrl = (u: string | null) => (u && /^https:\/\//i.test(u) ? u : null);

const C = { text: "#1f2733", muted: "#5b6573", line: "#dde1e7", bg: "#eef0f3", card: "#f8f9fa", primary: "#2f4a7d" };

// Brand logo (PNG, 40 px high; width/height attributes for Outlook) with the name as alt text, else the name.
function headerHtml(f: MailFooter): string {
  const u = f.logoUrl && /^https?:\/\/[^\s"'<>]+$/i.test(f.logoUrl) ? f.logoUrl : null;
  if (!u) return esc(f.brandName);
  return `<img src="${esc(u)}" alt="${esc(f.brandName)}" height="40" style="display:block;height:40px;width:auto;max-width:240px;border:0">`;
}

function layout(title: string, bodyHtml: string, f: MailFooter): string {
  const links = [
    ["Impressum", safeUrl(f.impressumUrl)],
    ["Datenschutz", safeUrl(f.privacyUrl)],
    ["AGB", safeUrl(f.termsUrl)],
  ]
    .filter(([, u]) => u)
    .map(([l, u]) => `<a href="${esc(u!)}" style="color:${C.muted}">${l}</a>`)
    .join(" · ");
  const company = [f.companyName, f.companyAddress].filter(Boolean).map((v) => esc(v!)).join(" · ");
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};font-family:Arial,Helvetica,sans-serif;color:${C.text}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${C.card};border:1px solid ${C.line};border-radius:10px">
<tr><td style="padding:20px 24px;border-bottom:1px solid ${C.line};font-size:18px;font-weight:bold">${headerHtml(f)}</td></tr>
<tr><td style="padding:20px 24px;font-size:15px;line-height:1.5">${bodyHtml}</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid ${C.line};font-size:12px;color:${C.muted};line-height:1.5">
${f.phone ? `Fragen? Rufen Sie uns an: <a href="tel:${esc(f.phone.replace(/\s/g, ""))}" style="color:${C.muted}">${esc(f.phone)}</a> oder antworten Sie einfach auf diese E-Mail.<br>` : "Fragen? Antworten Sie einfach auf diese E-Mail.<br>"}
${company ? `${company}<br>` : ""}${links}
</td></tr></table></td></tr></table></body></html>`;
}

function textFooter(f: MailFooter): string {
  const lines = ["", "—", f.phone ? `Fragen? Telefon ${f.phone} oder antworten Sie auf diese E-Mail.` : "Fragen? Antworten Sie auf diese E-Mail."];
  const company = [f.companyName, f.companyAddress].filter(Boolean).join(" · ");
  if (company) lines.push(company);
  for (const [l, u] of [["Impressum", f.impressumUrl], ["Datenschutz", f.privacyUrl], ["AGB", f.termsUrl]] as const) {
    if (safeUrl(u)) lines.push(`${l}: ${u}`);
  }
  return lines.join("\n");
}

const row = (label: string, value: string) =>
  `<tr><td style="padding:4px 12px 4px 0;color:${C.muted};vertical-align:top;white-space:nowrap">${esc(label)}</td><td style="padding:4px 0">${esc(value)}</td></tr>`;

// ───────── Booking confirmation ─────────

export type BookingMailData = {
  updated: boolean; // "Aktualisierte Buchungsbestätigung" after staff changed the booking
  code: string;
  customerName: string;
  arrival: string; // "01.12.2026, 10:00"
  departure: string;
  rateName: string;
  plate: string;
  vehicle: string | null;
  outboundFlight: string | null;
  returnFlight: string | null;
  persons: string; // "2 Erwachsene, 1 Kind"
  seats: string | null; // "1 × Kindersitz"
  extras: string[];
  price: string; // "89,00 €"
  smallBusiness?: boolean; // Kleinunternehmer: no "inkl. MwSt."
  payment: string; // "Online bezahlt" / "Zahlung vor Ort (Bar)"
  customerNote: string | null;
  freeCancelUntil: string | null; // null = free window already over
  manageUrl: string;
  qrCid: string | null; // inline image of the QR code (cid:…)
  invoiceAttached: string | null; // invoice number when the PDF is attached
};

export function bookingConfirmationMail(d: BookingMailData, f: MailFooter): Mail {
  const title = d.updated ? "Aktualisierte Buchungsbestätigung" : "Buchungsbestätigung";
  const subject = `${title} ${d.code} – ${f.brandName}`;
  const details: [string, string][] = [
    ["Anreise", d.arrival],
    ["Rückkehr", d.departure],
    ["Tarif", d.rateName],
    ["Kennzeichen", d.vehicle ? `${d.plate} (${d.vehicle})` : d.plate],
  ];
  if (d.outboundFlight || d.returnFlight) details.push(["Flüge", [d.outboundFlight && `Hin ${d.outboundFlight}`, d.returnFlight && `Rück ${d.returnFlight}`].filter(Boolean).join(" · ")]);
  details.push(["Personen", d.persons]);
  if (d.seats) details.push(["Kindersitze", d.seats]);
  if (d.extras.length) details.push(["Extras", d.extras.join(", ")]);
  details.push(["Preis", d.smallBusiness ? d.price : `${d.price} inkl. MwSt.`], ["Zahlung", d.payment]);
  if (d.customerNote) details.push(["Ihr Hinweis", d.customerNote]);

  const intro = d.updated
    ? "Ihre Buchung wurde geändert. Hier sind die aktuellen Daten."
    : "vielen Dank für Ihre Buchung. Hier ist Ihre Bestätigung.";
  const cancelText = d.freeCancelUntil
    ? `Kostenlos stornieren bis ${d.freeCancelUntil}.`
    : "Die Frist für eine kostenlose Stornierung ist abgelaufen.";

  const html = `<p style="margin:0 0 12px">Hallo ${esc(d.customerName)},</p>
<p style="margin:0 0 16px">${esc(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border:1px solid ${C.line};border-radius:8px"><tr><td align="center" style="padding:16px">
<div style="font-size:13px;color:${C.muted}">Ihr Buchungscode</div>
<div style="font-size:28px;font-weight:bold;letter-spacing:3px;font-family:'Courier New',monospace;margin:4px 0 8px">${esc(d.code)}</div>
${d.qrCid ? `<img src="cid:${esc(d.qrCid)}" width="180" height="180" alt="QR-Code ${esc(d.code)}" style="display:block;margin:0 auto">` : ""}
<div style="font-size:13px;color:${C.muted};margin-top:8px">Bitte zeigen Sie diesen Code bei der Ankunft vor.</div>
</td></tr></table>
<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin:0 0 16px">${details.map(([l, v]) => row(l, v)).join("")}</table>
<p style="margin:0 0 8px">${esc(cancelText)}</p>
<p style="margin:0 0 16px"><a href="${esc(d.manageUrl)}" style="display:inline-block;background:${C.primary};color:#f8f9fa;text-decoration:none;padding:10px 16px;border-radius:8px">Buchung ansehen / stornieren</a></p>
${d.invoiceAttached ? `<p style="margin:0 0 8px;color:${C.muted};font-size:13px">Ihre Rechnung ${esc(d.invoiceAttached)} finden Sie im Anhang.</p>` : ""}`;

  const text = [
    `Hallo ${d.customerName},`,
    "",
    intro,
    "",
    `Ihr Buchungscode: ${d.code}`,
    "Bitte zeigen Sie diesen Code bei der Ankunft vor.",
    "",
    ...details.map(([l, v]) => `${l}: ${v}`),
    "",
    cancelText,
    `Buchung ansehen / stornieren: ${d.manageUrl}`,
    ...(d.invoiceAttached ? ["", `Ihre Rechnung ${d.invoiceAttached} finden Sie im Anhang.`] : []),
  ].join("\n") + textFooter(f);

  return { subject, text, html: layout(title, html, f) };
}

// ───────── Invoice ─────────

export type InvoiceMailData = {
  number: string;
  storno: boolean;
  originalNumber: string | null;
  bookingCode: string;
  customerName: string;
  amount: string; // "89,00 €"
  paid: boolean;
};

export function invoiceMail(d: InvoiceMailData, f: MailFooter): Mail {
  const what = d.storno ? `Stornorechnung ${d.number}` : `Rechnung ${d.number}`;
  const subject = `Ihre ${what} – Buchung ${d.bookingCode} – ${f.brandName}`;
  const sentence = d.storno
    ? `anbei erhalten Sie die Stornorechnung ${d.number}${d.originalNumber ? ` zur Rechnung ${d.originalNumber}` : ""} für Ihre Buchung ${d.bookingCode}.`
    : `anbei erhalten Sie die Rechnung ${d.number} für Ihre Buchung ${d.bookingCode} über ${d.amount}.`;
  const status = d.storno ? "" : d.paid ? "Der Betrag ist bereits bezahlt." : "Der Betrag ist noch offen.";
  const html = `<p style="margin:0 0 12px">Hallo ${esc(d.customerName)},</p>
<p style="margin:0 0 12px">${esc(sentence)}</p>${status ? `<p style="margin:0 0 12px">${esc(status)}</p>` : ""}
<p style="margin:0">Die Rechnung finden Sie als PDF im Anhang.</p>`;
  const text = [`Hallo ${d.customerName},`, "", sentence, ...(status ? [status] : []), "", "Die Rechnung finden Sie als PDF im Anhang."].join("\n") + textFooter(f);
  return { subject, text, html: layout(what, html, f) };
}

// ───────── Cancellation ─────────

export type CancellationMailData = {
  code: string;
  customerName: string;
  arrival: string;
  free: boolean;
  refund: string | null; // "89,00 €" when an online payment is refunded automatically
  refundPending: boolean; // refund must be done by hand (Stripe failed)
  stornoAttached: string | null;
};

export function cancellationMail(d: CancellationMailData, f: MailFooter): Mail {
  const subject = `Stornierung Ihrer Buchung ${d.code} – ${f.brandName}`;
  const lines = [`Ihre Buchung ${d.code} (Anreise ${d.arrival}) wurde storniert.`];
  if (d.free) {
    if (d.refund) lines.push(`Der bezahlte Betrag von ${d.refund} wird auf Ihr Zahlungsmittel zurückerstattet. Je nach Bank kann das einige Tage dauern.`);
    else if (d.refundPending) lines.push("Die Rückerstattung Ihrer Zahlung veranlassen wir in Kürze.");
  } else {
    lines.push("Die Stornierung erfolgte nach Ablauf der kostenlosen Frist; der Preis bleibt laut unseren AGB fällig.");
  }
  if (d.stornoAttached) lines.push(`Die Stornorechnung ${d.stornoAttached} finden Sie im Anhang.`);
  const html = `<p style="margin:0 0 12px">Hallo ${esc(d.customerName)},</p>${lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join("")}`;
  const text = [`Hallo ${d.customerName},`, "", ...lines].join("\n") + textFooter(f);
  return { subject, text, html: layout("Stornierung", html, f) };
}

// ───────── Thank you + review (after the pickup) ─────────

export type ReviewMailData = { customerName: string; reviewUrl: string; unsubscribeUrl: string };

/** Counts as advertising (BGH VI ZR 225/17): only under UWG §7(3), with the objection link in the mail. */
export function reviewMail(d: ReviewMailData, f: MailFooter): Mail {
  const subject = `Danke für Ihren Besuch bei ${f.brandName}`;
  const lines = [
    `vielen Dank, dass Sie bei ${f.brandName} geparkt haben. Wir hoffen, Sie hatten eine gute Reise.`,
    "Wie zufrieden waren Sie mit uns? Ihre Bewertung hilft uns und anderen Reisenden sehr – sie dauert nur eine Minute.",
  ];
  const optOut = "Sie möchten keine solchen E-Mails mehr erhalten? Dann können Sie hier jederzeit widersprechen:";
  const html = `<p style="margin:0 0 12px">Hallo ${esc(d.customerName)},</p>${lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join("")}
<p style="margin:0 0 16px"><a href="${esc(d.reviewUrl)}" style="display:inline-block;background:${C.primary};color:#f8f9fa;text-decoration:none;padding:10px 16px;border-radius:8px">Jetzt bewerten</a></p>
<p style="margin:0;color:${C.muted};font-size:12px">${esc(optOut)} <a href="${esc(d.unsubscribeUrl)}" style="color:${C.muted}">Abmelden</a></p>`;
  const text = [`Hallo ${d.customerName},`, "", ...lines, "", `Jetzt bewerten: ${d.reviewUrl}`, "", `${optOut} ${d.unsubscribeUrl}`].join("\n") + textFooter(f);
  return { subject, text, html: layout("Danke", html, f) };
}

// ───────── Reminder before arrival ─────────

export type ReminderMailData = { code: string; customerName: string; arrival: string; plate: string; manageUrl: string | null };

export function arrivalReminderMail(d: ReminderMailData, f: MailFooter): Mail {
  const subject = `Erinnerung: Ihre Anreise am ${d.arrival} – ${f.brandName}`;
  const lines = [`wir freuen uns auf Sie: Ihre Anreise ist am ${d.arrival} Uhr (Fahrzeug ${d.plate}).`, `Ihr Buchungscode: ${d.code}. Bitte halten Sie ihn bei der Ankunft bereit.`];
  const html = `<p style="margin:0 0 12px">Hallo ${esc(d.customerName)},</p>${lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join("")}
${d.manageUrl ? `<p style="margin:0"><a href="${esc(d.manageUrl)}" style="display:inline-block;background:${C.primary};color:#f8f9fa;text-decoration:none;padding:10px 16px;border-radius:8px">Buchung ansehen</a></p>` : ""}`;
  const text = [`Hallo ${d.customerName},`, "", ...lines, ...(d.manageUrl ? ["", `Buchung ansehen: ${d.manageUrl}`] : [])].join("\n") + textFooter(f);
  return { subject, text, html: layout("Erinnerung", html, f) };
}

// ───────── Handover protocol (check-in) ─────────

export type HandoverMailData = {
  code: string;
  customerName: string;
  plate: string;
  vehicle: string | null;
  checkedInAt: string; // "01.12.2026, 10:00"
  mileage: string | null; // "45.210 km"
  receivedBy: string; // first name of the employee
  pickup: string; // planned return "08.12.2026, 18:00"
  payment: string; // "Bezahlt (Bar)" / "Zahlung bei Abholung"
  signatureCid: string | null;
};

export function handoverMail(d: HandoverMailData, f: MailFooter): Mail {
  const subject = `Übergabeprotokoll ${d.code} – ${f.brandName}`;
  const rows: [string, string][] = [
    ["Buchung", d.code],
    ["Fahrzeug", d.vehicle ? `${d.plate} (${d.vehicle})` : d.plate],
    ["Übernommen am", d.checkedInAt],
    ...(d.mileage ? ([["Kilometerstand", d.mileage]] as [string, string][]) : []),
    ["Übernommen von", d.receivedBy],
    ["Geplante Rückgabe", d.pickup],
    ["Zahlung", d.payment],
  ];
  const intro = "wir haben Ihr Fahrzeug übernommen. Hier ist das Übergabeprotokoll für Ihre Unterlagen.";
  const html = `<p style="margin:0 0 12px">Hallo ${esc(d.customerName)},</p>
<p style="margin:0 0 16px">${esc(intro)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin:0 0 16px">${rows.map(([l, v]) => row(l, v)).join("")}</table>
${d.signatureCid ? `<div style="font-size:13px;color:${C.muted};margin-bottom:4px">Ihre Unterschrift</div><img src="cid:${esc(d.signatureCid)}" width="240" alt="Unterschrift" style="display:block;border:1px solid ${C.line};border-radius:8px;background:#f8f9fa">` : ""}
<p style="margin:16px 0 0">Gute Reise! Bei Fragen erreichen Sie uns über die Kontaktdaten unten.</p>`;
  const text = [`Hallo ${d.customerName},`, "", intro, "", ...rows.map(([l, v]) => `${l}: ${v}`), "", "Gute Reise! Bei Fragen erreichen Sie uns über die Kontaktdaten unten."].join("\n") + textFooter(f);
  return { subject, text, html: layout("Übergabeprotokoll", html, f) };
}

// ───────── Staff: invitation / new password ─────────

export type StaffLinkMailData = { name: string; purpose: "invite" | "reset"; link: string; hours: number; role: string };

export function staffLinkMail(d: StaffLinkMailData, f: MailFooter): Mail {
  const invite = d.purpose === "invite";
  const subject = invite ? `Ihr Zugang zu ${f.brandName}` : `Neues Passwort für ${f.brandName}`;
  const sentence = invite
    ? `Sie wurden als ${d.role} eingeladen. Bitte legen Sie über den folgenden Link Ihr Passwort fest.`
    : "Über den folgenden Link können Sie ein neues Passwort festlegen.";
  const note = `Der Link gilt ${d.hours} Stunden und nur einmal. Wenn Sie diese E-Mail nicht erwartet haben, ignorieren Sie sie bitte.`;
  const html = `<p style="margin:0 0 12px">Hallo ${esc(d.name)},</p>
<p style="margin:0 0 16px">${esc(sentence)}</p>
<p style="margin:0 0 16px"><a href="${esc(d.link)}" style="display:inline-block;background:${C.primary};color:#f8f9fa;text-decoration:none;padding:10px 16px;border-radius:8px">Passwort festlegen</a></p>
<p style="margin:0;color:${C.muted};font-size:13px">${esc(note)}</p>`;
  const text = [`Hallo ${d.name},`, "", sentence, d.link, "", note].join("\n") + textFooter(f);
  return { subject, text, html: layout(subject, html, f) };
}

// ───────── Test ─────────

export function testMail(f: MailFooter, sender: string): Mail {
  const line = `Diese Test-E-Mail wurde von ${sender} gesendet. Wenn Sie sie lesen, funktioniert der E-Mail-Versand von ${f.brandName}.`;
  return {
    subject: `Test-E-Mail – ${f.brandName}`,
    text: line + textFooter(f),
    html: layout("Test-E-Mail", `<p style="margin:0">${esc(line)}</p>`, f),
  };
}

// ───────── Offer / campaign (Phase 7.5) ─────────

export type OfferMailData = { subject: string; body: string; bookUrl: string | null; unsubscribeUrl: string };

/** Advertising e-mail of a campaign: the admin's text (placeholders already filled) + booking button + unsubscribe. */
export function offerMail(d: OfferMailData, f: MailFooter): Mail {
  const paras = d.body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const optOut = "Sie möchten keine Angebote mehr erhalten? Dann können Sie hier jederzeit widersprechen:";
  const html = `${paras.map((p) => `<p style="margin:0 0 12px">${esc(p).replace(/\n/g, "<br>")}</p>`).join("")}
${d.bookUrl ? `<p style="margin:0 0 16px"><a href="${esc(d.bookUrl)}" style="display:inline-block;background:${C.primary};color:#f8f9fa;text-decoration:none;padding:10px 16px;border-radius:8px">Jetzt buchen</a></p>` : ""}
<p style="margin:0;color:${C.muted};font-size:12px">${esc(optOut)} <a href="${esc(d.unsubscribeUrl)}" style="color:${C.muted}">Abmelden</a></p>`;
  const text = [d.body, ...(d.bookUrl ? ["", `Jetzt buchen: ${d.bookUrl}`] : []), "", `${optOut} ${d.unsubscribeUrl}`].join("\n") + textFooter(f);
  return { subject: d.subject, text, html: layout("Angebot", html, f) };
}
