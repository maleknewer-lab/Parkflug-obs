import { describe, expect, it } from "vitest";
import {
  bookingCodeFromScan,
  bookingQrText,
  cleanTestRecipients,
  deliveryDecision,
  liveAllowed,
  normalizePhone,
  parseContactPhone,
  parseTestRecipients,
  resolveSender,
  smtpStatus,
} from "@/lib/notifications/rules";
import { bookingConfirmationMail, cancellationMail, esc, invoiceMail, type BookingMailData, type MailFooter } from "@/lib/notifications/templates";
import { parsePrefill, websiteFormSnippet } from "@/lib/booking/website-form";
import { appUrlFromEnv } from "@/lib/app-url";

describe("test recipients", () => {
  it("splits e-mails and phones, normalises", () => {
    const r = parseTestRecipients("Test@Example.de, +49 170 1234567\n0170/1234567; 0049 211 99 ;nonsense");
    expect(r.emails).toEqual(["test@example.de"]);
    expect(r.phones).toEqual(["+491701234567", "+4921199"]);
  });
  it("normalizes phone numbers", () => {
    expect(normalizePhone("0049 (211) 123-45")).toBe("+4921112345");
    expect(normalizePhone("0211 12345")).toBe("+4921112345");
    expect(normalizePhone("+31 6 123")).toBe("+316123");
  });
  it("validates the admin list", () => {
    expect(cleanTestRecipients("  a@b.de ,\n+49 170 1 ")).toEqual({ ok: true, value: "a@b.de\n+49 170 1" });
    expect(cleanTestRecipients("")).toEqual({ ok: true, value: null });
    expect(cleanTestRecipients("a@b.de, hallo").ok).toBe(false);
    expect(cleanTestRecipients(Array.from({ length: 21 }, (_, i) => `t${i}@x.de`).join(",")).ok).toBe(false);
  });
});

describe("deliveryDecision", () => {
  const base = { allowLive: false, testRecipients: "tester@example.de\n+49 170 1234567", channel: "EMAIL" as const };
  it("OFF never sends", () => {
    expect(deliveryDecision({ ...base, mode: "OFF", to: "tester@example.de" }).send).toBe(false);
  });
  it("TEST sends only to listed recipients (case-insensitive)", () => {
    expect(deliveryDecision({ ...base, mode: "TEST", to: "Tester@Example.de" })).toEqual({ send: true, live: false });
    expect(deliveryDecision({ ...base, mode: "TEST", to: "kunde@gmail.com" }).send).toBe(false);
  });
  it("LIVE needs the server switch, otherwise behaves like TEST", () => {
    expect(deliveryDecision({ ...base, mode: "LIVE", to: "kunde@gmail.com" }).send).toBe(false);
    expect(deliveryDecision({ ...base, mode: "LIVE", to: "tester@example.de" }).send).toBe(true);
    expect(deliveryDecision({ ...base, allowLive: true, mode: "LIVE", to: "kunde@gmail.com" })).toEqual({ send: true, live: true });
  });
  it("phones compare normalised", () => {
    expect(deliveryDecision({ ...base, channel: "WHATSAPP", mode: "TEST", to: "0170 1234567" }).send).toBe(true);
  });
  it("no recipient → skipped", () => {
    expect(deliveryDecision({ ...base, allowLive: true, mode: "LIVE", to: " " }).send).toBe(false);
  });
  it("liveAllowed only for exactly 1", () => {
    expect(liveAllowed({ MESSAGES_ALLOW_LIVE: "1" })).toBe(true);
    expect(liveAllowed({ MESSAGES_ALLOW_LIVE: "true" })).toBe(false);
    expect(liveAllowed({})).toBe(false);
  });
});

describe("sender", () => {
  const brand = { name: "DUS Valet", emailFromName: null, emailFromAddress: null, emailReplyTo: null, contactPhone: null };
  const company = { name: "Park GmbH", email: "info@firma.de", phone: "+49 211 1" };
  it("falls back to brand name, SMTP_FROM / SMTP_USER, company e-mail and phone", () => {
    expect(resolveSender({ brand, company }, { SMTP_USER: "Info@DUS-Valet.de" })).toEqual({
      from: '"DUS Valet" <info@dus-valet.de>',
      fromAddress: "info@dus-valet.de",
      replyTo: "info@firma.de",
      phone: "+49 211 1",
    });
    expect(resolveSender({ brand, company: null }, { SMTP_FROM: "noreply@system.de", SMTP_USER: "user123" })).toMatchObject({ fromAddress: "noreply@system.de", replyTo: null });
  });
  it("brand settings win", () => {
    const s = resolveSender({ brand: { ...brand, emailFromName: "ParkFlug", emailFromAddress: "b@p.de", emailReplyTo: "r@p.de", contactPhone: "0211" }, company }, { SMTP_USER: "x@y.de" });
    expect(s).toEqual({ from: '"ParkFlug" <b@p.de>', fromAddress: "b@p.de", replyTo: "r@p.de", phone: "0211" });
  });
  it("no address → error", () => {
    expect("error" in resolveSender({ brand, company }, { SMTP_USER: "login-without-at" })).toBe(true);
  });
  it("contact phone parser", () => {
    expect(parseContactPhone("")).toBeNull();
    expect(parseContactPhone(" +49 211 123 ")).toBe("+49 211 123");
    expect(parseContactPhone("abc")).toBeUndefined();
  });
});

describe("smtpStatus", () => {
  it("ready only with all four required variables, never shows values", () => {
    const env = { SMTP_HOST: "smtp.ionos.de", SMTP_PORT: "587", SMTP_USER: "u", SMTP_PASSWORD: "geheim" };
    const s = smtpStatus(env);
    expect(s.ready).toBe(true);
    expect(JSON.stringify(s)).not.toContain("geheim");
    expect(smtpStatus({ ...env, SMTP_PASSWORD: " " }).ready).toBe(false);
  });
});

describe("QR text", () => {
  it("manage link and reading the code back", () => {
    const t = bookingQrText("https://app.example.de/", "KTOYG1199");
    expect(t).toBe("https://app.example.de/manage/KTOYG1199");
    expect(bookingCodeFromScan(t)).toBe("KTOYG1199");
    expect(bookingCodeFromScan(" ktoyg1199 ")).toBe("KTOYG1199");
    expect(bookingCodeFromScan("https://x.de/manage/KTOYG1199?x=1")).toBe("KTOYG1199");
    expect(bookingCodeFromScan("https://x.de/manage/KTOYG11990")).toBeNull();
    expect(bookingCodeFromScan("hello")).toBeNull();
  });
});

const footer: MailFooter = {
  brandName: "DUS Valet",
  companyName: "Park GmbH",
  companyAddress: "Straße 1, 40474 Düsseldorf",
  phone: "+49 211 123",
  replyTo: "info@dus-valet.de",
  impressumUrl: "https://dus-valet.de/impressum",
  privacyUrl: "javascript:alert(1)",
  termsUrl: null,
};

const booking: BookingMailData = {
  updated: false,
  code: "KTOYG1199",
  customerName: "Max <b>TEST</b>",
  arrival: "01.12.2026, 10:00",
  departure: "08.12.2026, 18:00",
  rateName: "Valet",
  plate: "D-XP 123",
  vehicle: "VW Golf",
  outboundFlight: "EW9580",
  returnFlight: null,
  persons: "2 Erwachsene",
  seats: null,
  extras: ["Autowäsche"],
  price: "89,00 €",
  payment: "Zahlung vor Ort (Bar)",
  customerNote: null,
  freeCancelUntil: "30.11.2026, 10:00",
  manageUrl: "https://app.example.de/manage/KTOYG1199",
  qrCid: "qr-booking",
  invoiceAttached: null,
};

describe("templates", () => {
  it("escapes HTML", () => {
    expect(esc(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  });
  it("booking confirmation: code, QR, details, escaped name, safe links only", () => {
    const m = bookingConfirmationMail(booking, footer);
    expect(m.subject).toBe("Buchungsbestätigung KTOYG1199 – DUS Valet");
    expect(m.html).toContain("cid:qr-booking");
    expect(m.html).toContain("Max &lt;b&gt;TEST&lt;/b&gt;");
    expect(m.html).not.toContain("<b>TEST</b>");
    expect(m.html).toContain("https://dus-valet.de/impressum");
    expect(m.html).not.toContain("javascript:");
    expect(m.text).toContain("Ihr Buchungscode: KTOYG1199");
    expect(m.text).toContain("Kostenlos stornieren bis 30.11.2026, 10:00.");
    expect(m.text).toContain("Flüge: Hin EW9580");
    expect(m.text).toContain("Preis: 89,00 € inkl. MwSt.");
  });
  it("updated confirmation and expired free window", () => {
    const m = bookingConfirmationMail({ ...booking, updated: true, freeCancelUntil: null, qrCid: null, invoiceAttached: "PG-2026-000001" }, footer);
    expect(m.subject).toMatch(/^Aktualisierte Buchungsbestätigung/);
    expect(m.text).toContain("abgelaufen");
    expect(m.text).toContain("Rechnung PG-2026-000001");
    expect(m.html).not.toContain("cid:");
  });
  it("invoice and storno", () => {
    const d = { number: "PG-2026-000002", storno: false, originalNumber: null, bookingCode: "KTOYG1199", customerName: "Max", amount: "89,00 €", paid: true };
    expect(invoiceMail(d, footer).text).toContain("Der Betrag ist bereits bezahlt.");
    const s = invoiceMail({ ...d, storno: true, originalNumber: "PG-2026-000001", amount: "-89,00 €" }, footer);
    expect(s.subject).toContain("Stornorechnung PG-2026-000002");
    expect(s.text).toContain("zur Rechnung PG-2026-000001");
  });
  it("cancellation: free with refund, late", () => {
    const d = { code: "KTOYG1199", customerName: "Max", arrival: "01.12.2026, 10:00", free: true, refund: "89,00 €", refundPending: false, stornoAttached: null };
    expect(cancellationMail(d, footer).text).toContain("89,00 € wird auf Ihr Zahlungsmittel zurückerstattet");
    expect(cancellationMail({ ...d, free: false, refund: null }, footer).text).toContain("bleibt laut unseren AGB fällig");
  });
});

describe("website form", () => {
  const defaults = { arrDate: "2026-12-06", depDate: "2026-12-13", arrTime: "06:30", depTime: "18:00" };
  it("takes valid dates from the URL", () => {
    expect(parsePrefill({ arr: "2026-12-20", arrTime: "05:15", dep: "2026-12-27", depTime: "22:00" }, defaults, "2026-12-01")).toEqual({
      arrDate: "2026-12-20", arrTime: "05:15", depDate: "2026-12-27", depTime: "22:00",
    });
  });
  it("ignores bad or past values and keeps return ≥ arrival", () => {
    expect(parsePrefill({ arr: "2026-11-01", dep: "x", arrTime: "25:00" }, defaults, "2026-12-01")).toEqual(defaults);
    expect(parsePrefill({ arr: "2026-12-20" }, defaults, "2026-12-01")).toMatchObject({ arrDate: "2026-12-20", depDate: "2026-12-20" });
    expect(parsePrefill({ arr: "2026-12-20", dep: "2026-12-10" }, defaults, "2026-12-01")).toMatchObject({ depDate: "2026-12-20" });
    expect(parsePrefill({ arr: ["2026-12-20"] }, defaults, "2026-12-01")).toEqual(defaults);
  });
  it("snippet points to the booking page with the right field names", () => {
    const s = websiteFormSnippet("https://app.example.de/book/parkflug");
    expect(s).toContain('action="https://app.example.de/book/parkflug"');
    for (const n of ["arr", "arrTime", "dep", "depTime"]) expect(s).toContain(`name="${n}"`);
    expect(s).not.toContain("<script");
  });
});

describe("app url", () => {
  it("PUBLIC_APP_URL first, then AUTH_URL, origin only", () => {
    expect(appUrlFromEnv({ PUBLIC_APP_URL: "https://app.x.de/", AUTH_URL: "https://y.de" })).toBe("https://app.x.de");
    expect(appUrlFromEnv({ AUTH_URL: "https://y.de/api/auth" })).toBe("https://y.de");
    expect(appUrlFromEnv({ PUBLIC_APP_URL: "nope" })).toBeNull();
  });
});
