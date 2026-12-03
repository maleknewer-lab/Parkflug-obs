// Channel adapters (Phase 8.2): one per portal, turning the portal's answer into `IncomingBooking`.
// Everything else (cursor, duplicates, create / update / cancel, logging) is shared: lib/channels/sync*.ts.
// An adapter is `ready` only once its format is confirmed with a real answer of the portal — until then
// the cron does not call the portal at all (no guessing with live data).

import type { IncomingBooking } from "./sync";
import { isAllowedApiUrl, isChannelKeyName } from "./index";

export type FetchResult =
  | { ok: true; httpStatus: number; items: unknown[]; complete: boolean }
  | { ok: false; httpStatus: number | null; error: string };

export type PortalProduct = { id: string; name: string; operator: string | null };

export type ChannelAdapter = {
  label: string;
  ready: boolean;
  /** Shown on the Kanäle page while not ready */
  notReadyReason?: string;
  /** All changes since `since` (inclusive), following the portal's pages up to `maxPages`. */
  fetchChanges(opts: { baseUrl: string; apiKey: string; since: string | null; limit: number; maxPages?: number; fetchImpl: typeof fetch }): Promise<FetchResult>;
  /** One item of the portal's answer → our shape, or an error with the portal number if it could be read */
  parse(raw: unknown): { ok: true; booking: IncomingBooking } | { ok: false; ref: string | null; error: string };
  /** The portal's products (lots / listings) of our key, for the product → rate mapping in the admin. */
  listProducts?(opts: { baseUrl: string; apiKey: string; fetchImpl: typeof fetch }): Promise<{ ok: true; products: PortalProduct[] } | { ok: false; error: string }>;
};

const TIMEOUT_MS = 20_000;

/** GET <baseUrl><path> with a bearer key and a timeout; the key never appears in errors or logs. */
export async function getJson(
  url: string,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; httpStatus: number; body: unknown } | { ok: false; httpStatus: number | null; error: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" }, signal: ctrl.signal });
    if (!res.ok) return { ok: false, httpStatus: res.status, error: `HTTP ${res.status}` };
    return { ok: true, httpStatus: res.status, body: await res.json() };
  } catch (e) {
    const msg = e instanceof Error && e.name === "AbortError" ? "Zeitüberschreitung" : "Verbindung fehlgeschlagen";
    return { ok: false, httpStatus: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

// ───────── X-Park partner API (format confirmed by Fawaz 2026-12-03) ─────────
// GET <base>/api/partner/bookings?changed_since=&cursor=&limit= (limit 1–500), Authorization: Bearer xpk_…
// Answer: { data: [...], next_cursor, has_more }, ordered by updated_at; changed_since is inclusive (ISO with zone);
// without changed_since: every booking arriving today or later. Times in UTC. Amounts are strings in EUR.
// Status only "confirmed" | "cancelled" (a cancellation request stays "confirmed" until approved); a change =
// same id with a newer updated_at. price.total = what the customer paid incl. X-Park's booking_fee;
// provider_share = our net after X-Park's commission (never contains the booking_fee).
// Rate limit 60 / min per key → at most XPARK_MAX_PAGES requests per run.

const XPARK_MAX_PAGES = 10;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : typeof v === "number" ? String(v) : null);

/** "64.90" → 6490 (also 64.9, "64", 64.90 as number); null when not a plain non-negative amount. */
export function eurToCents(v: unknown): number | null {
  const s = typeof v === "number" ? v.toFixed(2) : typeof v === "string" ? v.trim() : "";
  const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
}

function isoDate(v: unknown): Date | null {
  const s = str(v);
  if (!s || !/^\d{4}-\d{2}-\d{2}T/.test(s)) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** One booking of the X-Park partner API → IncomingBooking (pure, unit-tested). */
export function parseXpark(raw: unknown): { ok: true; booking: IncomingBooking } | { ok: false; ref: string | null; error: string } {
  const r = rec(raw);
  if (!r) return { ok: false, ref: null, error: "Eintrag ist kein Objekt" };
  const ref = str(r.id) ?? str(r.reference);
  if (!ref) return { ok: false, ref: null, error: "Buchungsnummer fehlt oder ungültig" };
  const fail = (error: string) => ({ ok: false as const, ref, error });

  const status = str(r.status);
  if (status !== "confirmed" && status !== "cancelled") return fail(`Unbekannter Status „${status ?? "—"}“`);
  const arrivalAt = isoDate(r.arrival_at);
  const departureAt = isoDate(r.departure_at);
  if (!arrivalAt || !departureAt) return fail("Datum ungültig");

  const price = rec(r.price) ?? {};
  const currency = str(price.currency) ?? "EUR";
  if (currency.toUpperCase() !== "EUR") return fail(`Währung ${currency} wird nicht unterstützt`);
  const total = eurToCents(price.total);
  const fee = price.booking_fee === null || price.booking_fee === undefined ? 0 : eurToCents(price.booking_fee);
  const share = price.provider_share === null || price.provider_share === undefined ? null : eurToCents(price.provider_share);
  if (total === null || fee === null) return fail("Preis fehlt");
  // Our price = what the customer paid for the parking: total minus X-Park's own booking fee
  const grossCents = total - fee;
  if (status === "confirmed") {
    if (grossCents <= 0) return fail("Preis fehlt");
    if (share !== null && share > grossCents) return fail("Provision ungültig");
  }
  const commissionCents = share === null ? null : Math.max(0, grossCents - share);

  const c = rec(r.customer) ?? {};
  const full = str(c.name) ?? "";
  let firstName = str(c.first_name) ?? "";
  let lastName = str(c.last_name) ?? "";
  if (!firstName && !lastName && full) {
    const parts = full.split(/\s+/);
    lastName = parts.pop() ?? "";
    firstName = parts.join(" ");
  }
  const travellers = typeof r.travellers === "number" && Number.isInteger(r.travellers) && r.travellers > 0 ? r.travellers : 1;
  const refund = rec(r.refund);
  const refundCents = refund ? eurToCents(refund.amount) : null;

  return {
    ok: true,
    booking: {
      externalRef: ref,
      status: status === "cancelled" ? "cancelled" : "active",
      productCode: str(r.product_id),
      arrivalAt,
      departureAt,
      grossCents,
      commissionCents,
      firstName,
      lastName,
      email: str(c.email),
      phone: str(c.phone),
      plate: str(r.vehicle_registration) ?? "",
      vehicle: null,
      adults: travellers,
      kids: 0,
      outboundFlight: null,
      returnFlight: null,
      customerNote: null,
      changedAt: isoDate(r.updated_at),
      // X-Park reports the refund separately; no refund (yet) = late cancellation, the price stays due
      refunded: status === "cancelled" ? (refundCents ?? 0) > 0 : null,
    },
  };
}

/** Products of /api/partner/operators, read tolerantly (operators with products / listings). */
export function parseXparkProducts(body: unknown): PortalProduct[] {
  const out: PortalProduct[] = [];
  const root = rec(body);
  const ops = Array.isArray(body) ? body : Array.isArray(root?.data) ? (root!.data as unknown[]) : Array.isArray(root?.operators) ? (root!.operators as unknown[]) : root ? [root] : [];
  for (const o of ops) {
    const op = rec(o);
    if (!op) continue;
    const opName = str(op.name) ?? str(op.id);
    const list = [op.products, op.listings].find(Array.isArray) as unknown[] | undefined;
    for (const p of list ?? []) {
      const pr = rec(p);
      const id = pr && (str(pr.id) ?? str(pr.product_id));
      if (!pr || !id) continue;
      const name = str(pr.name) ?? str(pr.title) ?? id;
      if (!out.some((x) => x.id === id)) out.push({ id, name, operator: opName });
    }
  }
  return out;
}

export const xparkAdapter: ChannelAdapter = {
  label: "X-Park Partner-API",
  ready: true,
  async fetchChanges({ baseUrl, apiKey, since, limit, maxPages = XPARK_MAX_PAGES, fetchImpl }) {
    const items: unknown[] = [];
    let cursor: string | null = null;
    let status = 200;
    for (let page = 0; page < maxPages; page++) {
      const q = new URLSearchParams({ limit: String(Math.min(500, Math.max(1, limit))) });
      if (since) q.set("changed_since", since);
      if (cursor) q.set("cursor", cursor);
      const r = await getJson(`${baseUrl.replace(/\/+$/, "")}/api/partner/bookings?${q}`, apiKey, fetchImpl);
      if (!r.ok) return page === 0 ? r : { ok: true, httpStatus: r.httpStatus ?? status, items, complete: false };
      status = r.httpStatus;
      const body = rec(r.body);
      if (!body || !Array.isArray(body.data)) return { ok: false, httpStatus: r.httpStatus, error: "Antwort hat ein unbekanntes Format" };
      items.push(...body.data);
      cursor = str(body.next_cursor);
      if (body.has_more !== true || !cursor) return { ok: true, httpStatus: status, items, complete: true };
    }
    return { ok: true, httpStatus: status, items, complete: false };
  },
  parse: parseXpark,
  async listProducts({ baseUrl, apiKey, fetchImpl }) {
    const r = await getJson(`${baseUrl.replace(/\/+$/, "")}/api/partner/operators`, apiKey, fetchImpl);
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, products: parseXparkProducts(r.body) };
  },
};

/** Same id more than once in one pull (pages overlap by the cursor overlap): only the newest version counts. */
export function latestPerRef<T extends { externalRef: string; changedAt: Date | null }>(list: T[]): T[] {
  const m = new Map<string, T>();
  for (const b of list) {
    const old = m.get(b.externalRef);
    if (!old || (b.changedAt?.getTime() ?? 0) >= (old.changedAt?.getTime() ?? 0)) m.set(b.externalRef, b);
  }
  return [...m.values()];
}

/** Adapter for a channel kind (portals get theirs when their integration docs arrive). */
export function adapterFor(kind: string): ChannelAdapter | null {
  return kind === "XPARK" ? xparkAdapter : null;
}

export type SyncChannelConfig = { active: boolean; intake: string; kind: string; apiBaseUrl: string | null; apiKeyEnv: string | null };

/** Why a channel cannot be pulled automatically right now (null = ready). Only names of variables are checked. */
export function syncBlocker(c: SyncChannelConfig, env: Record<string, string | undefined>, adapter: ChannelAdapter | null): string | null {
  if (!c.active) return "Kanal ist aus";
  if (c.intake !== "API_PULL") return "Eingang ist nicht „API – wir holen ab“";
  return connectionBlocker(c, env, adapter);
}

/**
 * Why the portal's API cannot be called with this channel's settings (null = it can). Checked again right
 * before every call (S3): rows saved before the stricter rules, or edited in the database, are refused too.
 */
export function connectionBlocker(
  c: Pick<SyncChannelConfig, "kind" | "apiBaseUrl" | "apiKeyEnv">,
  env: Record<string, string | undefined>,
  adapter: ChannelAdapter | null,
): string | null {
  if (!adapter) return "Für dieses Portal gibt es noch keinen Anschluss (Integrationsunterlagen fehlen)";
  if (!adapter.ready) return adapter.notReadyReason ?? "Anschluss noch nicht fertig";
  if (!c.apiBaseUrl) return "API-Adresse fehlt";
  if (!isAllowedApiUrl(c.apiBaseUrl, c.kind)) return "API-Adresse ist für dieses Portal nicht erlaubt";
  if (!c.apiKeyEnv) return "Variable für den API-Schlüssel fehlt";
  if (!isChannelKeyName(c.apiKeyEnv)) return "Variable für den API-Schlüssel ist nicht erlaubt (XPARK_API_KEY_… / CHANNEL_API_KEY_…)";
  if (!env[c.apiKeyEnv]) return `Variable ${c.apiKeyEnv} ist auf dem Server nicht gesetzt`;
  return null;
}
