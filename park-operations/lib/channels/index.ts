// Channels (Phase 8): portals (Parkos …) and X-Park as sources of bookings. Pure rules, no database.
// - A channel belongs to one brand and has a commission %, a payment mode, an intake method and a switch for
//   our own service e-mail.
// - Portal prices are set in the portal's own extranet: a channel booking keeps the portal's gross price,
//   our price tables never recalculate it. Commission = gross × channel %, unless typed per booking.
// - The monthly statement lists a channel's bookings by arrival day (Berlin) with gross, commission and net.

import type { BookingFormData } from "../booking/form";
import { csvAmount, csvText } from "../invoices/export";
import { formatBerlin } from "../pricing/dates";

export const CHANNEL_KINDS = ["PORTAL", "XPARK"] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];
export const KIND_LABEL: Record<ChannelKind, string> = { PORTAL: "Partner-Portal", XPARK: "X-Park" };

export const INTAKES = ["MANUAL", "API_PULL", "WEBHOOK", "EMAIL"] as const;
export type Intake = (typeof INTAKES)[number];
export const INTAKE_LABEL: Record<Intake, string> = {
  MANUAL: "Manuell (Büro trägt ein)",
  API_PULL: "API – wir holen ab (Pull)",
  WEBHOOK: "Webhook – Portal sendet (Push)",
  EMAIL: "E-Mail-Import",
};

export type ChannelInput = {
  name: string;
  kind: ChannelKind;
  intake: Intake;
  commissionBp: number;
  paidToPortal: boolean;
  sendServiceEmail: boolean;
  apiBaseUrl: string | null;
  apiKeyEnv: string | null;
  note: string | null;
  active: boolean;
};

/** Commission typed in percent ("20", "12,5") → basis points (2000, 1250). 0–100 %. null = invalid. */
export function parsePercentBp(input: string): number | null {
  const s = input.replace(/%/g, "").trim();
  if (s === "") return 0;
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(s)) return null;
  const bp = Math.round(Number(s.replace(",", ".")) * 100);
  return bp <= 10_000 ? bp : null;
}

/** 2000 → "20", 1250 → "12,5" */
export function formatPercentBp(bp: number): string {
  return String(bp / 100).replace(".", ",");
}

/**
 * Environment variable NAME for a channel's API key (the key itself never enters the database).
 * S3 (docs/test-plan.md): only names with a channel prefix are allowed, so a channel can never be pointed
 * at another server secret (AUTH_SECRET, STRIPE_SECRET_KEY, DATABASE_URL …) and send it to a portal.
 */
const CHANNEL_KEY_NAME = /^(XPARK_API_KEY|CHANNEL_API_KEY)_[A-Z0-9][A-Z0-9_]{0,47}$/;

export const isChannelKeyName = (name: string) => CHANNEL_KEY_NAME.test(name);

export function parseEnvName(input: string): string | null | undefined {
  const s = input.trim();
  if (s === "") return null;
  return isChannelKeyName(s) ? s : undefined;
}

/**
 * API servers a channel may call, per kind (S3): the key is only ever sent to the portal's own host.
 * A new portal gets its hosts here together with its adapter.
 */
export const CHANNEL_API_HOSTS: Record<ChannelKind, readonly string[]> = {
  XPARK: ["x-parkairport.de", "www.x-parkairport.de"],
  PORTAL: [],
};

/** True when `url` is https on one of the kind's hosts (default port, no user/password in the address). */
export function isAllowedApiUrl(url: string, kind: string): boolean {
  const hosts = CHANNEL_API_HOSTS[kind as ChannelKind];
  if (!hosts) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return u.protocol === "https:" && u.port === "" && u.username === "" && u.password === "" && hosts.includes(u.hostname);
}

export type ParseResult<T> = { ok: true; data: T } | { ok: false; error: string };

export function parseChannelForm(get: (name: string) => string): ParseResult<ChannelInput> {
  const val = (n: string) => get(n).trim();
  const name = val("name");
  if (name.length < 2 || name.length > 40) return { ok: false, error: "Name: 2–40 Zeichen" };
  const kind = val("kind") as ChannelKind;
  if (!CHANNEL_KINDS.includes(kind)) return { ok: false, error: "Art ungültig" };
  const intake = val("intake") as Intake;
  if (!INTAKES.includes(intake)) return { ok: false, error: "Eingangsweg ungültig" };
  const commissionBp = parsePercentBp(val("commission"));
  if (commissionBp === null) return { ok: false, error: "Provision: Prozent zwischen 0 und 100 (z. B. 20 oder 12,5)" };
  const url = val("apiBaseUrl");
  if (url !== "" && (!/^https:\/\/[^\s]+$/.test(url) || url.length > 200)) {
    return { ok: false, error: "API-Adresse: nur https://…" };
  }
  if (url !== "" && !isAllowedApiUrl(url, kind)) {
    return { ok: false, error: "API-Adresse: für diese Art ist nur der Server des Portals erlaubt (X-Park: https://x-parkairport.de)" };
  }
  const env = parseEnvName(val("apiKeyEnv"));
  if (env === undefined) {
    return { ok: false, error: "Variable für den API-Schlüssel: muss mit XPARK_API_KEY_ oder CHANNEL_API_KEY_ beginnen (z. B. XPARK_API_KEY_DUS)" };
  }
  const note = val("note");
  if (note.length > 500) return { ok: false, error: "Notiz: höchstens 500 Zeichen" };
  return {
    ok: true,
    data: {
      name,
      kind,
      intake,
      commissionBp,
      paidToPortal: get("paidToPortal") === "on",
      sendServiceEmail: get("sendServiceEmail") === "on",
      apiBaseUrl: url === "" ? null : url,
      apiKeyEnv: env,
      note: note === "" ? null : note,
      active: get("active") === "on",
    },
  };
}

/** Commission of one booking: gross × percentage, rounded to the cent. */
export function commissionFor(grossCents: number, commissionBp: number): number {
  return Math.round((grossCents * commissionBp) / 10_000);
}

export type ChannelForBooking = { kind: string; commissionBp: number; paidToPortal: boolean; name: string };

/**
 * A booking entered for a channel (manual entry today, imports later): the portal's gross price stays as it
 * is (stored as the manual price, our price tables are not used), the booking number of the portal is
 * required, the commission comes from the channel unless typed, source follows the channel's kind. Paid to the
 * portal → "bezahlt – Partner" (the driver collects nothing); else the customer pays on site.
 */
export function applyChannel(
  d: BookingFormData,
  channel: ChannelForBooking,
  portalPriceCents: number | null,
): ParseResult<BookingFormData> {
  if (!d.externalRef) return { ok: false, error: `Buchungsnummer von ${channel.name}: bitte ausfüllen` };
  if (portalPriceCents === null || portalPriceCents <= 0) {
    return { ok: false, error: `Preis laut ${channel.name} (brutto): bitte ausfüllen` };
  }
  return {
    ok: true,
    data: {
      ...d,
      source: channel.kind === "XPARK" ? "XPARK" : "PARTNER_PORTAL",
      manualPriceCents: portalPriceCents,
      couponCode: null, // portal bookings never get our coupons
      commissionCents: d.commissionCents ?? commissionFor(portalPriceCents, channel.commissionBp),
      status: "confirmed",
      paid: channel.paidToPortal || d.paid,
      paymentMethod: channel.paidToPortal ? "PARTNER" : d.paymentMethod === "PARTNER" ? null : d.paymentMethod,
    },
  };
}

// ───────── Monthly statement per channel ─────────

export type StatementRow = {
  code: string;
  externalRef: string | null;
  status: string;
  arrivalAt: Date;
  departureAt: Date;
  customerName: string;
  plate: string;
  priceCents: number;
  commissionCents: number | null;
};

export type Statement = {
  rows: (StatementRow & { netCents: number; counted: boolean })[];
  bookings: number;
  grossCents: number;
  commissionCents: number;
  netCents: number;
  cancelled: number;
};

/** Cancelled bookings are listed (to check the portal's invoice) but not counted. */
export function summarizeStatement(rows: StatementRow[]): Statement {
  const out: Statement = { rows: [], bookings: 0, grossCents: 0, commissionCents: 0, netCents: 0, cancelled: 0 };
  for (const r of [...rows].sort((a, b) => a.arrivalAt.getTime() - b.arrivalAt.getTime())) {
    const commission = r.commissionCents ?? 0;
    const counted = r.status !== "cancelled";
    out.rows.push({ ...r, netCents: r.priceCents - commission, counted });
    if (!counted) {
      out.cancelled += 1;
      continue;
    }
    out.bookings += 1;
    out.grossCents += r.priceCents;
    out.commissionCents += commission;
  }
  out.netCents = out.grossCents - out.commissionCents;
  return out;
}

const STATUS_LABEL: Record<string, string> = { confirmed: "bestätigt", unconfirmed: "unbestätigt", cancelled: "storniert" };

/** CSV for German Excel: semicolon, decimal comma, UTF-8 with BOM, CRLF, formula-safe text cells. */
export function statementCsv(channelName: string, monthLabel: string, s: Statement): string {
  const lines = [
    ["Kanal", "Monat", "Buchung", "Portal-Nr.", "Status", "Anreise", "Abreise", "Kunde", "Kennzeichen", "Brutto", "Provision", "Netto", "Gezählt"].join(";"),
    ...s.rows.map((r) =>
      [
        csvText(channelName),
        csvText(monthLabel),
        csvText(r.code),
        csvText(r.externalRef),
        csvText(STATUS_LABEL[r.status] ?? r.status),
        csvText(formatBerlin(r.arrivalAt)),
        csvText(formatBerlin(r.departureAt)),
        csvText(r.customerName),
        csvText(r.plate),
        csvAmount(r.priceCents),
        csvAmount(r.commissionCents ?? 0),
        csvAmount(r.netCents),
        r.counted ? "ja" : "nein",
      ].join(";"),
    ),
    ["", "", csvText(`Summe (${s.bookings} ${s.bookings === 1 ? "Buchung" : "Buchungen"})`), "", "", "", "", "", "", csvAmount(s.grossCents), csvAmount(s.commissionCents), csvAmount(s.netCents), ""].join(";"),
  ];
  return "﻿" + lines.join("\r\n") + "\r\n";
}
