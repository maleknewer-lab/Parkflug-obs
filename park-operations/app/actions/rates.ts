"use server";

// Price administration (admin only). Every action re-checks the role on the server,
// validates the input, writes an ActivityLog entry (old → new) and redirects back with a message.

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { diffFields } from "@/lib/booking";
import { parseOptionalHttpsUrl } from "@/lib/booking/legal-links";
import { parseOptionalEmail, parseSenderName, parseSmsSender } from "@/lib/brand/sender";
import { parseHexColor, parseLogoUrl } from "@/lib/brand/look";
import { checkBrandSwitches } from "@/lib/payments/methods";
import { parseStatementDescriptor } from "@/lib/payments/rules";
import { cleanTestRecipients, parseContactPhone } from "@/lib/notifications/rules";
import { SEND_RESULT_TEXT, sendTestEmail, sendTestWhatsApp } from "@/lib/notifications/server";
import { db } from "@/lib/db";
import {
  parseEuro,
  parseIntIn,
  parseOptionalEuro,
  parseOptionalInt,
  parseColor,
  parseDateInput,
  parsePastedPrices,
  parsePriceTable,
  parseTriBool,
  parseVatPercent,
} from "@/lib/rates/form";
import { adjustTable, parseTiers, readTiers } from "@/lib/pricing";
import { requireRole } from "@/lib/session";

const LIST = "/admin/rates";

function text(fd: FormData, name: string): string {
  return String(fd.get(name) ?? "").trim();
}

/** Back to the list, staying on the brand the admin was editing (hidden field `returnBrand`). */
function listFor(fd: FormData): string {
  const b = String(fd.get("returnBrand") ?? "");
  if (!/^[a-z0-9]{10,40}$/i.test(b)) return LIST;
  const season = String(fd.get("returnSeason") ?? "");
  return `${LIST}?brand=${b}${/^[a-z0-9]{10,40}$/i.test(season) ? `&season=${season}` : ""}`;
}

function back(path: string, kind: "saved" | "error", message = "1"): never {
  revalidatePath(LIST);
  revalidatePath(path.split("?")[0]);
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(message)}`);
}

async function log(
  userId: string,
  entity: string,
  entityId: string,
  action: string,
  changes: Record<string, { from: unknown; to: unknown }>,
) {
  if (Object.keys(changes).length === 0) return;
  await db.activityLog.create({
    data: { userId, entity, entityId, action, changes: changes as unknown as Prisma.InputJsonObject },
  });
}

// ───────── Brand settings ─────────
const BRAND_LABELS = {
  personsIncluded: "Inklusive Personen",
  extraPersonPriceCents: "Preis je weitere Person",
  seatPriceCents: "Preis je Kindersitz",
  oversizeSurchargePct: "Aufschlag Übergröße",
  minLeadHours: "Mindestvorlauf (Stunden)",
  freeCancelHours: "Kostenlose Stornierung (Stunden)",
  overstayFeeGarageCents: "Überziehung Parkhaus",
  overstayFeeOutdoorCents: "Überziehung Außenparkplatz",
  returningDiscountPct: "Stammkunden-Rabatt",
  vatRateBp: "MwSt.-Satz",
} as const;

export async function updateBrandSettingsAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const brand = await db.brand.findUnique({ where: { id } });
  if (!brand) back(listFor(fd), "error", "Marke nicht gefunden");

  const parsed = {
    personsIncluded: parseIntIn(text(fd, "personsIncluded"), 1, 20),
    extraPersonPriceCents: parseEuro(text(fd, "extraPersonPrice")),
    seatPriceCents: parseEuro(text(fd, "seatPrice")),
    oversizeSurchargePct: parseIntIn(text(fd, "oversizeSurchargePct"), 0, 100),
    minLeadHours: parseIntIn(text(fd, "minLeadHours"), 0, 168),
    freeCancelHours: parseIntIn(text(fd, "freeCancelHours"), 0, 720),
    overstayFeeGarageCents: parseEuro(text(fd, "overstayFeeGarage")),
    overstayFeeOutdoorCents: parseEuro(text(fd, "overstayFeeOutdoor")),
    returningDiscountPct: parseIntIn(text(fd, "returningDiscountPct"), 0, 100),
    vatRateBp: parseVatPercent(text(fd, "vatRate")),
  };
  const invalid = (Object.keys(parsed) as (keyof typeof parsed)[]).find((k) => parsed[k] === null);
  if (invalid) back(listFor(fd), "error", `${brand.name}: ungültiger Wert bei „${BRAND_LABELS[invalid]}“`);

  const next = {
    ...(parsed as Record<keyof typeof parsed, number>),
    kidsCountAsPerson: fd.get("kidsCountAsPerson") === "on",
    seatsEnabled: fd.get("seatsEnabled") === "on",
  };

  const changes = diffFields(brand, next, Object.keys(next) as (keyof typeof next)[]);
  await db.brand.update({ where: { id }, data: next });
  await log(me.id, "Brand", id, "update_settings", changes);
  back(listFor(fd), "saved", `${brand.name} gespeichert`);
}

// ───────── Brand: legal links & online booking ─────────
// AGB / Impressum / Datenschutz live on the brand's WordPress site; the public booking pages link to them.
export async function updateBrandLinksAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const brand = await db.brand.findUnique({ where: { id } });
  if (!brand) back(listFor(fd), "error", "Marke nicht gefunden");

  const urls = {
    impressumUrl: parseOptionalHttpsUrl(text(fd, "impressumUrl")),
    privacyUrl: parseOptionalHttpsUrl(text(fd, "privacyUrl")),
    termsUrl: parseOptionalHttpsUrl(text(fd, "termsUrl")),
  };
  const labels = { impressumUrl: "Impressum", privacyUrl: "Datenschutz", termsUrl: "AGB" } as const;
  const badUrl = (Object.keys(urls) as (keyof typeof urls)[]).find((k) => urls[k] === undefined);
  if (badUrl) back(listFor(fd), "error", `${brand.name}: „${labels[badUrl]}“ muss eine vollständige https://-Adresse sein`);

  const hold = parseIntIn(text(fd, "unpaidHoldMinutes"), 5, 1440);
  if (hold === null) back(listFor(fd), "error", `${brand.name}: Frist für unbezahlte Online-Buchungen: 5–1440 Minuten`);

  const next = {
    impressumUrl: urls.impressumUrl as string | null,
    privacyUrl: urls.privacyUrl as string | null,
    termsUrl: urls.termsUrl as string | null,
    unpaidHoldMinutes: hold,
  };
  const changes = diffFields(brand, next, Object.keys(next) as (keyof typeof next)[]);
  await db.brand.update({ where: { id }, data: next });
  await log(me.id, "Brand", id, "update_links", changes);
  back(listFor(fd), "saved", `${brand.name}: Links gespeichert`);
}

// ───────── Brand: logo, icon & colour ─────────
// Logo files live in /public/brands/<slug>/ (or on an https:// address); the brand only stores the addresses.
// SVG for the booking pages, PNG for e-mails. Rules: lib/brand/look.ts.
export async function updateBrandLookAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const brand = await db.brand.findUnique({ where: { id } });
  if (!brand) back(listFor(fd), "error", "Marke nicht gefunden");

  const urls = {
    logoUrl: parseLogoUrl(text(fd, "logoUrl")),
    logoDarkUrl: parseLogoUrl(text(fd, "logoDarkUrl")),
    iconUrl: parseLogoUrl(text(fd, "iconUrl")),
    logoEmailUrl: parseLogoUrl(text(fd, "logoEmailUrl")),
  };
  const labels = { logoUrl: "Logo (helle Flächen)", logoDarkUrl: "Logo (dunkle Flächen)", iconUrl: "Icon", logoEmailUrl: "Logo für E-Mails" } as const;
  const bad = (Object.keys(urls) as (keyof typeof urls)[]).find((k) => urls[k] === undefined);
  if (bad) back(listFor(fd), "error", `${brand.name}: „${labels[bad]}“: Datei der App (/brands/<marke>/datei.svg) oder https://-Adresse`);
  if (urls.logoEmailUrl && /\.svg$/i.test(urls.logoEmailUrl)) {
    back(listFor(fd), "error", `${brand.name}: Logo für E-Mails muss PNG/JPG sein (E-Mail-Programme zeigen kein SVG)`);
  }
  const color = parseHexColor(text(fd, "brandColor"));
  const ink = parseHexColor(text(fd, "brandInk"));
  if (color === undefined || ink === undefined) back(listFor(fd), "error", `${brand.name}: Farbe als Hex-Code, z. B. #FF5F00`);

  const next = {
    logoUrl: urls.logoUrl as string | null,
    logoDarkUrl: urls.logoDarkUrl as string | null,
    iconUrl: urls.iconUrl as string | null,
    logoEmailUrl: urls.logoEmailUrl as string | null,
    colors: (color ? { brand: color, ...(ink ? { ink } : {}) } : null) as Prisma.InputJsonValue | null,
  };
  const changes = diffFields(brand as unknown as typeof next, next, Object.keys(next) as (keyof typeof next)[]);
  await db.brand.update({ where: { id }, data: { ...next, colors: next.colors ?? Prisma.DbNull } });
  await log(me.id, "Brand", id, "update_look", changes);
  back(listFor(fd), "saved", `${brand.name}: Logo & Farbe gespeichert`);
}

// ───────── Brand: payment account & sender identity ─────────
// Which Stripe account takes this brand's payments, what the customer sees on the card statement, and who
// e-mails/SMS come from. All of it is brand data in the database; secret keys stay in the environment.
export async function updateBrandPaymentSenderAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const brand = await db.brand.findUnique({ where: { id } });
  if (!brand) back(listFor(fd), "error", "Marke nicht gefunden");

  const accountId = text(fd, "paymentAccountId");
  if (accountId !== "" && !(await db.paymentAccount.findUnique({ where: { id: accountId }, select: { id: true } }))) {
    back(listFor(fd), "error", `${brand.name}: Zahlungskonto nicht gefunden`);
  }
  const descriptor = parseStatementDescriptor(text(fd, "statementDescriptor"));
  if (descriptor === undefined) back(listFor(fd), "error", `${brand.name}: Kontoauszug-Text: 2–12 Zeichen, nur Buchstaben, Ziffern, Leerzeichen, Punkt, Bindestrich (mind. ein Buchstabe)`);
  const fromName = parseSenderName(text(fd, "emailFromName"));
  if (fromName === undefined) back(listFor(fd), "error", `${brand.name}: Absendername ungültig (max. 80 Zeichen, keine Zeilenumbrüche oder < > ")`);
  const fromAddress = parseOptionalEmail(text(fd, "emailFromAddress"));
  if (fromAddress === undefined) back(listFor(fd), "error", `${brand.name}: Absender-E-Mail ungültig`);
  const replyTo = parseOptionalEmail(text(fd, "emailReplyTo"));
  if (replyTo === undefined) back(listFor(fd), "error", `${brand.name}: Antwort-E-Mail ungültig`);
  const sms = parseSmsSender(text(fd, "smsSenderName"));
  if (sms === undefined) back(listFor(fd), "error", `${brand.name}: SMS-Absender: 3–11 Buchstaben/Ziffern ohne Leerzeichen (mind. ein Buchstabe)`);
  const phone = parseContactPhone(text(fd, "contactPhone"));
  if (phone === undefined) back(listFor(fd), "error", `${brand.name}: Telefonnummer ungültig`);

  // Payment methods on the booking page (Phase 8.1): at least one stays on
  const switches = {
    payCashEnabled: fd.get("payCashEnabled") === "on",
    payCardOnSiteEnabled: fd.get("payCardOnSiteEnabled") === "on",
    payOnlineEnabled: fd.get("payOnlineEnabled") === "on",
  };
  const switchError = checkBrandSwitches(switches);
  if (switchError) back(listFor(fd), "error", `${brand.name}: ${switchError}`);

  const next = {
    ...switches,
    paymentAccountId: accountId === "" ? null : accountId,
    statementDescriptor: descriptor as string | null,
    emailFromName: fromName as string | null,
    emailFromAddress: fromAddress as string | null,
    emailReplyTo: replyTo as string | null,
    smsSenderName: sms as string | null,
    contactPhone: phone as string | null,
  };
  const changes = diffFields(brand, next, Object.keys(next) as (keyof typeof next)[]);
  await db.brand.update({ where: { id }, data: next });
  await log(me.id, "Brand", id, "update_payment_sender", changes);
  back(listFor(fd), "saved", `${brand.name}: Zahlung & Absender gespeichert`);
}

// ───────── Brand: messages (Phase 6) ─────────
// Who receives the brand's messages: OFF / TEST (only the test recipients) / LIVE (every customer; the
// server must also allow it with MESSAGES_ALLOW_LIVE=1).
export async function updateBrandMessagingAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const brand = await db.brand.findUnique({ where: { id } });
  if (!brand) back(listFor(fd), "error", "Marke nicht gefunden");
  const mode = text(fd, "messageMode");
  if (mode !== "OFF" && mode !== "TEST" && mode !== "LIVE") back(listFor(fd), "error", `${brand.name}: Versandmodus ungültig`);
  const list = cleanTestRecipients(String(fd.get("testRecipients") ?? ""));
  if (!list.ok) back(listFor(fd), "error", `${brand.name}: ${list.error}`);
  const next = { messageMode: mode as "OFF" | "TEST" | "LIVE", testRecipients: list.value };
  const changes = diffFields(brand, next, Object.keys(next) as (keyof typeof next)[]);
  await db.brand.update({ where: { id }, data: next });
  await log(me.id, "Brand", id, "update_messaging", changes);
  back(listFor(fd), "saved", `${brand.name}: Nachrichten gespeichert`);
}

export async function sendTestEmailAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const to = parseOptionalEmail(text(fd, "to"));
  if (!to) back(listFor(fd), "error", "Bitte eine gültige E-Mail-Adresse für die Test-E-Mail eingeben");
  const r = await sendTestEmail(id, to, me.id);
  back(listFor(fd), r.status === "sent" ? "saved" : "error", SEND_RESULT_TEXT(r, `Test-E-Mail an ${to}`));
}

// WhatsApp (Phase 6.3): on/off, Meta phone number ID, sentence of the "landed" message
export async function updateBrandWhatsappAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const brand = await db.brand.findUnique({ where: { id } });
  if (!brand) back(listFor(fd), "error", "Marke nicht gefunden");
  const phoneId = text(fd, "whatsappPhoneNumberId");
  if (phoneId && !/^\d{5,30}$/.test(phoneId)) back(listFor(fd), "error", `${brand.name}: Phone-Number-ID: nur Ziffern (aus Meta → WhatsApp → API-Setup)`);
  const note = text(fd, "whatsappLandingNote").replace(/\s+/g, " ");
  if (note.length > 200) back(listFor(fd), "error", `${brand.name}: Hinweis nach der Landung: höchstens 200 Zeichen`);
  const enabled = fd.get("whatsappEnabled") === "on";
  if (enabled && !phoneId) back(listFor(fd), "error", `${brand.name}: Für WhatsApp zuerst die Phone-Number-ID eintragen`);
  const next = { whatsappEnabled: enabled, whatsappPhoneNumberId: phoneId || null, whatsappLandingNote: note || null };
  const changes = diffFields(brand, next, Object.keys(next) as (keyof typeof next)[]);
  await db.brand.update({ where: { id }, data: next });
  await log(me.id, "Brand", id, "update_whatsapp", changes);
  back(listFor(fd), "saved", `${brand.name}: WhatsApp gespeichert`);
}

// Thank-you / review e-mail (Phase 6.5): on/off, review link (Trustpilot, Google …), delay after check-out
export async function updateBrandReviewAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const brand = await db.brand.findUnique({ where: { id } });
  if (!brand) back(listFor(fd), "error", "Marke nicht gefunden");
  const url = parseOptionalHttpsUrl(text(fd, "reviewUrl"));
  if (url === undefined) back(listFor(fd), "error", `${brand.name}: Bewertungslink muss eine vollständige https://-Adresse sein`);
  const hours = parseIntIn(text(fd, "reviewDelayHours"), 1, 168);
  if (hours === null) back(listFor(fd), "error", `${brand.name}: Wartezeit: 1–168 Stunden`);
  const enabled = fd.get("reviewEnabled") === "on";
  if (enabled && !url) back(listFor(fd), "error", `${brand.name}: Für die Bewertungs-E-Mail zuerst den Bewertungslink eintragen`);
  const next = { reviewEnabled: enabled, reviewUrl: url as string | null, reviewDelayHours: hours };
  const changes = diffFields(brand, next, Object.keys(next) as (keyof typeof next)[]);
  await db.brand.update({ where: { id }, data: next });
  await log(me.id, "Brand", id, "update_review", changes);
  back(listFor(fd), "saved", `${brand.name}: Bewertung gespeichert`);
}

export async function sendTestWhatsappAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const to = text(fd, "to");
  if (!parseContactPhone(to)) back(listFor(fd), "error", "Bitte eine Telefonnummer mit Ländervorwahl eingeben, z. B. +49 170 1234567");
  const r = await sendTestWhatsApp(id, to, me.id);
  back(listFor(fd), r.status === "sent" ? "saved" : "error", SEND_RESULT_TEXT(r, `WhatsApp-Test an ${to}`));
}

// ───────── Rates ─────────
export async function createRateAction(fd: FormData) {
  const me = await requireRole("admin");
  const brandId = text(fd, "brandId");
  const locationId = text(fd, "locationId");
  const name = text(fd, "name");
  const service = text(fd, "service");

  if (name.length < 2 || name.length > 80) back(listFor(fd), "error", "Name des Tarifs: 2–80 Zeichen");
  const serviceValue = service === "SHUTTLE" ? "SHUTTLE" : service === "VALET" ? "VALET" : null;
  if (!serviceValue) back(listFor(fd), "error", "Service ungültig");
  const location = await db.location.findFirst({ where: { id: locationId, brandId } });
  if (!location) back(listFor(fd), "error", "Standort gehört nicht zu dieser Marke");

  const count = await db.rate.count({ where: { brandId } });
  // New rates start INACTIVE and without prices: they cannot be sold until prices are saved.
  const rate = await db.rate.create({
    data: { brandId, locationId, name, service: serviceValue, lotType: location.type, active: false, sort: count + 1 },
  });
  await log(me.id, "Rate", rate.id, "create", { name: { from: null, to: name } });
  back(`${LIST}/${rate.id}`, "saved", "Tarif angelegt – jetzt Preise eintragen");
}

export async function updateRateAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const rate = await db.rate.findUnique({
    where: { id },
    include: { priceTables: { where: { seasonId: null } } },
  });
  // Saved from the list page (price grid under the rate) → back to the list, else to the rate's own page
  const path = text(fd, "from") === "list" ? listFor(fd) : `${LIST}/${id}`;
  if (!rate) back(listFor(fd), "error", "Tarif nicht gefunden");

  const name = text(fd, "name");
  const sort = parseIntIn(text(fd, "sort"), 0, 999);
  const overrides = {
    personsIncluded: parseOptionalInt(text(fd, "personsIncluded"), 1, 20),
    extraPersonPriceCents: parseOptionalEuro(text(fd, "extraPersonPrice")),
    seatPriceCents: parseOptionalEuro(text(fd, "seatPrice")),
    oversizeSurchargePct: parseOptionalInt(text(fd, "oversizeSurchargePct"), 0, 100),
    kidsCountAsPerson: parseTriBool(text(fd, "kidsCountAsPerson")),
    seatsEnabled: parseTriBool(text(fd, "seatsEnabled")),
  };
  if (name.length < 2 || name.length > 80) back(path, "error", "Name: 2–80 Zeichen");
  if (sort === null) back(path, "error", "Sortierung: Zahl 0–999");
  const { personsIncluded, extraPersonPriceCents, seatPriceCents, oversizeSurchargePct, kidsCountAsPerson, seatsEnabled } = overrides;
  if (
    personsIncluded === undefined ||
    extraPersonPriceCents === undefined ||
    seatPriceCents === undefined ||
    oversizeSurchargePct === undefined ||
    kidsCountAsPerson === undefined ||
    seatsEnabled === undefined
  ) {
    back(path, "error", "Ungültiger Wert bei den Abweichungen");
  }

  const active = fd.get("active") === "on";
  if (active && rate.priceTables.length === 0) {
    back(path, "error", "Zuerst Preise speichern, dann aktivieren");
  }

  const publicVisible = fd.get("publicVisible") === "on";

  const next = {
    name,
    sort,
    active,
    publicVisible,
    personsIncluded,
    extraPersonPriceCents,
    seatPriceCents,
    oversizeSurchargePct,
    kidsCountAsPerson,
    seatsEnabled,
  };
  const changes = diffFields(rate, next, Object.keys(next) as (keyof typeof next)[]);
  await db.rate.update({ where: { id }, data: next });
  await log(me.id, "Rate", id, "update", changes);
  back(path, "saved", "Tarif gespeichert");
}

/**
 * Saves one price table of a rate: the base list (seasonId "") or a season list (Phase 7.1).
 * Input: the 30-field grid, or `paste` = 30 values pasted from a spreadsheet column.
 */
export async function savePriceTableAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const seasonId = text(fd, "seasonId") || null;
  const path = text(fd, "from") === "list" ? listFor(fd) : `${LIST}/${id}${seasonId ? `?season=${seasonId}` : ""}`;
  const rate = await db.rate.findUnique({ where: { id }, include: { priceTables: true } });
  if (!rate) back(listFor(fd), "error", "Tarif nicht gefunden");
  if (seasonId && !(await db.season.findFirst({ where: { id: seasonId, brandId: rate.brandId } }))) back(path, "error", "Saison nicht gefunden");

  let data: { dayPriceCents: number[]; extraDayCents: number };
  const existing = rate.priceTables.find((t) => t.seasonId === seasonId);
  if (fd.has("paste")) {
    const p = parsePastedPrices(text(fd, "paste"));
    if (!p.ok) back(path, "error", p.error);
    const extra = p.extraDayCents ?? existing?.extraDayCents ?? rate.priceTables.find((t) => t.seasonId === null)?.extraDayCents;
    if (!extra) back(path, "error", "Bitte 31 Werte einfügen (der 31. = Preis je weiterer Tag)");
    data = { dayPriceCents: p.dayPriceCents, extraDayCents: extra };
  } else {
    const parsed = parsePriceTable((n) => text(fd, n));
    if (!parsed.ok) back(path, "error", parsed.error);
    data = { dayPriceCents: parsed.dayPriceCents, extraDayCents: parsed.extraDayCents };
  }
  await writeTable(me.id, rate.id, seasonId, existing ?? null, data);
  back(path, "saved", "Preise gespeichert");
}

async function writeTable(
  userId: string,
  rateId: string,
  seasonId: string | null,
  existing: { id: string; dayPriceCents: number[]; extraDayCents: number } | null,
  data: { dayPriceCents: number[]; extraDayCents: number },
) {
  if (existing) {
    const changes = diffFields(existing, data, ["dayPriceCents", "extraDayCents"]);
    await db.priceTable.update({ where: { id: existing.id }, data });
    await log(userId, "Rate", rateId, "update_prices", { ...changes, ...(seasonId ? { seasonId: { from: seasonId, to: seasonId } } : {}) });
  } else {
    await db.priceTable.create({ data: { rateId, seasonId, ...data } });
    await log(userId, "Rate", rateId, "create_prices", { seasonId: { from: null, to: seasonId }, dayPriceCents: { from: null, to: data.dayPriceCents } });
  }
}

/**
 * "Aus Grundpreis + X %" (source base) or "Alle ± X %" (source self) for one table of a rate.
 * Rounded to whole euros unless the box is unticked.
 */
export async function adjustPriceTableAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const seasonId = text(fd, "seasonId") || null;
  const path = listFor(fd);
  const rate = await db.rate.findUnique({ where: { id }, include: { priceTables: true } });
  if (!rate) back(path, "error", "Tarif nicht gefunden");
  const pctText = text(fd, "pct").replace(",", ".").replace("%", "").trim();
  const pct = /^[+-]?\d{1,3}(\.\d)?$/.test(pctText) ? Number(pctText) : NaN;
  if (!(pct >= -90 && pct <= 300)) back(path, "error", "Prozent: Zahl zwischen -90 und 300");
  const target = rate.priceTables.find((t) => t.seasonId === seasonId) ?? null;
  const source = text(fd, "source") === "self" ? target : rate.priceTables.find((t) => t.seasonId === null);
  if (!source) back(path, "error", "Zuerst die Grundpreise speichern");
  if (seasonId && !(await db.season.findFirst({ where: { id: seasonId, brandId: rate.brandId } }))) back(path, "error", "Saison nicht gefunden");
  await writeTable(me.id, rate.id, seasonId, target, adjustTable(source, pct, fd.get("roundEuro") === "on"));
  back(path, "saved", `${rate.name}: Preise ${pct >= 0 ? "+" : ""}${String(pct).replace(".", ",")} % übernommen`);
}

/** Removes a season list of a rate: in that season the base list applies again. */
export async function deleteSeasonTableAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const seasonId = text(fd, "seasonId");
  const path = listFor(fd);
  const t = await db.priceTable.findFirst({ where: { rateId: id, seasonId } });
  if (!seasonId || !t) back(path, "error", "Saisonpreisliste nicht gefunden");
  await db.priceTable.delete({ where: { id: t.id } });
  await log(me.id, "Rate", id, "delete_prices", { seasonId: { from: seasonId, to: null }, dayPriceCents: { from: t.dayPriceCents, to: null } });
  back(path, "saved", "Saisonpreisliste entfernt – in dieser Saison gilt der Grundpreis");
}

// ───────── Seasons (Phase 7.1) ─────────
const MAX_RANGES = 6;

export async function createSeasonAction(fd: FormData) {
  const me = await requireRole("admin");
  const brandId = text(fd, "brandId");
  const name = text(fd, "name");
  const path = listFor(fd);
  if (!(await db.brand.findUnique({ where: { id: brandId } }))) back(path, "error", "Marke nicht gefunden");
  if (name.length < 2 || name.length > 40) back(path, "error", "Saison: Name 2–40 Zeichen");
  const lowest = await db.season.findFirst({ where: { brandId }, orderBy: { priority: "asc" } });
  // New seasons go to the bottom of the list (lowest priority)
  const season = await db.season.create({
    data: { brandId, name, color: parseColor(text(fd, "color")) ?? "#4f7fb8", priority: lowest ? lowest.priority - 1 : 0 },
  });
  await log(me.id, "Season", season.id, "create", { name: { from: null, to: name } });
  back(path, "saved", `Saison „${name}“ angelegt – jetzt Zeitraum eintragen`);
}

export async function saveSeasonAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const path = listFor(fd);
  const season = await db.season.findUnique({ where: { id }, include: { ranges: true } });
  if (!season) back(path, "error", "Saison nicht gefunden");
  const name = text(fd, "name");
  if (name.length < 2 || name.length > 40) back(path, "error", "Saison: Name 2–40 Zeichen");
  const ranges: { startDate: Date; endDate: Date; yearly: boolean }[] = [];
  for (let i = 0; i < MAX_RANGES; i++) {
    const a = text(fd, `from_${i}`);
    const b = text(fd, `to_${i}`);
    if (a === "" && b === "") continue;
    const startDate = parseDateInput(a);
    const endDate = parseDateInput(b);
    if (!startDate || !endDate) back(path, "error", `${name}: Zeitraum ${i + 1} braucht „von“ und „bis“`);
    const yearly = fd.get(`yearly_${i}`) === "on";
    // A one-off range must not end before it starts; a yearly one may wrap over New Year (01.11 – 31.03)
    if (!yearly && endDate < startDate) back(path, "error", `${name}: Zeitraum ${i + 1} endet vor dem Beginn`);
    ranges.push({ startDate, endDate, yearly });
  }
  const next = { name, color: parseColor(text(fd, "color")) ?? season.color, active: fd.get("active") === "on" };
  const changes: Record<string, { from: unknown; to: unknown }> = diffFields(season, next, ["name", "color", "active"]);
  const fmt = (r: { startDate: Date; endDate: Date; yearly: boolean }) =>
    `${r.startDate.toISOString().slice(0, 10)}–${r.endDate.toISOString().slice(0, 10)}${r.yearly ? " jährlich" : ""}`;
  const before = season.ranges.map(fmt).sort();
  const after = ranges.map(fmt).sort();
  if (JSON.stringify(before) !== JSON.stringify(after)) changes.ranges = { from: before, to: after };
  await db.$transaction([
    db.season.update({ where: { id }, data: next }),
    db.seasonRange.deleteMany({ where: { seasonId: id } }),
    ...(ranges.length ? [db.seasonRange.createMany({ data: ranges.map((r) => ({ ...r, seasonId: id })) })] : []),
  ]);
  await log(me.id, "Season", id, "update", changes);
  back(path, "saved", `Saison „${name}“ gespeichert`);
}

/** "↑": swaps the priority with the season above (the upper one wins on overlap). */
export async function moveSeasonUpAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const path = listFor(fd);
  const season = await db.season.findUnique({ where: { id } });
  if (!season) back(path, "error", "Saison nicht gefunden");
  const list = await db.season.findMany({ where: { brandId: season.brandId }, orderBy: [{ priority: "desc" }, { name: "asc" }] });
  const i = list.findIndex((x) => x.id === id);
  if (i <= 0) back(path, "saved", "Saison steht schon oben");
  // Renumber the whole list so equal priorities can never tie
  const order = [...list];
  [order[i - 1], order[i]] = [order[i], order[i - 1]];
  await db.$transaction(order.map((x, n) => db.season.update({ where: { id: x.id }, data: { priority: order.length - n } })));
  await log(me.id, "Season", id, "priority", { priority: { from: i + 1, to: i } });
  back(path, "saved", `„${season.name}“ nach oben verschoben`);
}

export async function deleteSeasonAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const path = `${LIST}?brand=${String(fd.get("returnBrand") ?? "")}`;
  const season = await db.season.findUnique({ where: { id }, include: { priceTables: { select: { id: true } } } });
  if (!season) back(listFor(fd), "error", "Saison nicht gefunden");
  await db.$transaction([db.priceTable.deleteMany({ where: { seasonId: id } }), db.season.delete({ where: { id } })]);
  await log(me.id, "Season", id, "delete", { name: { from: season.name, to: null }, priceTables: { from: season.priceTables.length, to: 0 } });
  back(path, "saved", `Saison „${season.name}“ gelöscht`);
}

// ───────── Occupancy pricing (Phase 7.3) + shuttle capacity (Phase 7.2) ─────────
export async function updateBrandDynamicAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const path = listFor(fd);
  const brand = await db.brand.findUnique({ where: { id } });
  if (!brand) back(path, "error", "Marke nicht gefunden");
  const parsed = parseTiers((n) => text(fd, n));
  if (!parsed.ok) back(path, "error", parsed.error);
  const enabled = fd.get("enabled") === "on";
  if (enabled && parsed.tiers.length === 0) back(path, "error", "Mindestens eine Stufe eintragen");
  const before = { dynamicPricingEnabled: brand.dynamicPricingEnabled, dynamicPricingTiers: readTiers(brand.dynamicPricingTiers) };
  const next = { dynamicPricingEnabled: enabled, dynamicPricingTiers: parsed.tiers };
  await db.brand.update({ where: { id }, data: { dynamicPricingEnabled: enabled, dynamicPricingTiers: parsed.tiers as unknown as Prisma.InputJsonArray } });
  await log(me.id, "Brand", id, "update_dynamic_pricing", diffFields(before, next, ["dynamicPricingEnabled", "dynamicPricingTiers"]));
  back(path, "saved", "Preisautomatik gespeichert");
}

export async function updateBrandShuttleCapAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const path = listFor(fd);
  const brand = await db.brand.findUnique({ where: { id } });
  if (!brand) back(path, "error", "Marke nicht gefunden");
  const windowMinutes = parseIntIn(text(fd, "windowMinutes"), 10, 240);
  const maxPersons = parseIntIn(text(fd, "maxPersons"), 0, 999);
  if (windowMinutes === null || 1440 % windowMinutes !== 0) back(path, "error", "Zeitfenster: 10–240 Minuten, z. B. 15, 30 oder 60");
  if (maxPersons === null) back(path, "error", "Personen je Zeitfenster: 0–999");
  const enabled = fd.get("enabled") === "on";
  if (enabled && maxPersons === 0) back(path, "error", "Zum Einschalten die Personen je Zeitfenster eintragen");
  const next = { shuttleCapEnabled: enabled, shuttleCapWindowMinutes: windowMinutes, shuttleCapMaxPersons: maxPersons };
  await db.brand.update({ where: { id }, data: next });
  await log(me.id, "Brand", id, "update_shuttle_capacity", diffFields(brand, next, ["shuttleCapEnabled", "shuttleCapWindowMinutes", "shuttleCapMaxPersons"]));
  back(path, "saved", "Shuttle-Kapazität gespeichert");
}

// ───────── Extras ─────────
export async function createExtraAction(fd: FormData) {
  const me = await requireRole("admin");
  const brandId = text(fd, "brandId");
  const name = text(fd, "name");
  const price = parseEuro(text(fd, "price"));
  if (!(await db.brand.findUnique({ where: { id: brandId } }))) back(listFor(fd), "error", "Marke nicht gefunden");
  if (name.length < 2 || name.length > 80) back(listFor(fd), "error", "Extra: Name 2–80 Zeichen");
  if (price === null) back(listFor(fd), "error", "Extra: ungültiger Preis");

  const extra = await db.extra.create({ data: { brandId, name, priceCents: price } });
  await log(me.id, "Extra", extra.id, "create", { name: { from: null, to: name }, priceCents: { from: null, to: price } });
  back(listFor(fd), "saved", `Extra „${name}“ angelegt`);
}

export async function saveExtraAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const extra = await db.extra.findUnique({ where: { id } });
  if (!extra) back(listFor(fd), "error", "Extra nicht gefunden");

  const name = text(fd, "name");
  const price = parseEuro(text(fd, "price"));
  if (name.length < 2 || name.length > 80) back(listFor(fd), "error", "Extra: Name 2–80 Zeichen");
  if (price === null) back(listFor(fd), "error", "Extra: ungültiger Preis");

  // Extras used by bookings are never deleted, only deactivated.
  const next = { name, priceCents: price, active: fd.get("active") === "on" };
  const changes = diffFields(extra, next, ["name", "priceCents", "active"]);
  await db.extra.update({ where: { id }, data: next });
  await log(me.id, "Extra", id, "update", changes);
  back(listFor(fd), "saved", `Extra „${name}“ gespeichert`);
}
