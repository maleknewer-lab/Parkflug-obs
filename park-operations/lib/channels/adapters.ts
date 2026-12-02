// Channel adapters (Phase 8.2): one per portal, turning the portal's answer into `IncomingBooking`.
// Everything else (cursor, duplicates, create / update / cancel, logging) is shared: lib/channels/sync*.ts.
// An adapter is `ready` only once its format is confirmed with a real answer of the portal — until then
// the cron does not call the portal at all (no guessing with live data).

import type { IncomingBooking } from "./sync";

export type FetchResult = { ok: true; httpStatus: number; items: unknown[] } | { ok: false; httpStatus: number | null; error: string };

export type ChannelAdapter = {
  label: string;
  ready: boolean;
  /** Shown on the Kanäle page while not ready */
  notReadyReason?: string;
  fetchChanges(opts: { baseUrl: string; apiKey: string; since: string | null; limit: number; fetchImpl: typeof fetch }): Promise<FetchResult>;
  /** One item of the portal's answer → our shape, or an error with the portal number if it could be read */
  parse(raw: unknown): { ok: true; booking: IncomingBooking } | { ok: false; ref: string | null; error: string };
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

/**
 * X-Park partner API: GET /api/partner/bookings?changed_since=&limit= with a per-provider key `xpk_…`
 * (decision log 2026-11-21). The answer's field names are NOT confirmed yet → not ready; `parse` is written
 * when a sample answer arrives (Phase 8.2, second part).
 */
export const xparkAdapter: ChannelAdapter = {
  label: "X-Park Partner-API",
  ready: false,
  notReadyReason: "Das Antwortformat der X-Park-Partner-API ist noch nicht bestätigt (Beispielantwort fehlt) – der automatische Abruf ist deshalb noch aus.",
  async fetchChanges({ baseUrl, apiKey, since, limit, fetchImpl }) {
    const q = new URLSearchParams({ limit: String(limit) });
    if (since) q.set("changed_since", since);
    const r = await getJson(`${baseUrl.replace(/\/+$/, "")}/api/partner/bookings?${q}`, apiKey, fetchImpl);
    if (!r.ok) return r;
    const items = Array.isArray(r.body) ? r.body : null;
    return items ? { ok: true, httpStatus: r.httpStatus, items } : { ok: false, httpStatus: r.httpStatus, error: "Antwort hat ein unbekanntes Format" };
  },
  parse() {
    return { ok: false, ref: null, error: "X-Park-Format noch nicht hinterlegt" };
  },
};

/** Adapter for a channel kind (portals get theirs when their integration docs arrive). */
export function adapterFor(kind: string): ChannelAdapter | null {
  return kind === "XPARK" ? xparkAdapter : null;
}

export type SyncChannelConfig = { active: boolean; intake: string; kind: string; apiBaseUrl: string | null; apiKeyEnv: string | null };

/** Why a channel cannot be pulled automatically right now (null = ready). Only names of variables are checked. */
export function syncBlocker(c: SyncChannelConfig, env: Record<string, string | undefined>, adapter: ChannelAdapter | null): string | null {
  if (!c.active) return "Kanal ist aus";
  if (c.intake !== "API_PULL") return "Eingang ist nicht „API – wir holen ab“";
  if (!adapter) return "Für dieses Portal gibt es noch keinen Anschluss (Integrationsunterlagen fehlen)";
  if (!adapter.ready) return adapter.notReadyReason ?? "Anschluss noch nicht fertig";
  if (!c.apiBaseUrl) return "API-Adresse fehlt";
  if (!c.apiKeyEnv) return "Variable für den API-Schlüssel fehlt";
  if (!env[c.apiKeyEnv]) return `Variable ${c.apiKeyEnv} ist auf dem Server nicht gesetzt`;
  return null;
}
