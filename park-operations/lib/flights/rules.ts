// Flight status (Phase 6.4): pure rules — reading the AeroDataBox answer, when to ask again, what the
// transfer list shows. Unit-tested in tests/flights.test.ts. Only the RETURN flight (landing at DUS) is
// followed: it decides the pickup. The API key stays in the environment (AERODATABOX_API_KEY).

export const HOME_AIRPORT = "DUS";

export type FlightState = "scheduled" | "enroute" | "landed" | "canceled" | "diverted" | "unknown";

export type FlightInfo = {
  number: string;
  state: FlightState;
  statusText: string; // the provider's own status word
  scheduledAt: Date | null; // planned landing
  expectedAt: Date | null; // revised / predicted landing
  actualAt: Date | null; // runway time when landed
  delayMin: number | null;
  origin: string | null; // IATA of the departure airport
};

/** "ew 9581" → "EW9581"; null when it is not a flight number. */
export function normalizeFlightNumber(v: string | null | undefined): string | null {
  const s = (v ?? "").replace(/[\s-]/g, "").toUpperCase();
  return /^[A-Z0-9]{2}[A-Z]?\d{1,4}[A-Z]?$/.test(s) ? s : null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** AeroDataBox times look like "2026-12-01 10:35Z" (utc) — also accepts ISO. */
export function parseUtc(v: unknown): Date | null {
  const s = str(typeof v === "object" ? obj(v)?.utc : v);
  if (!s) return null;
  const iso = s.replace(" ", "T").replace(/Z?$/, "Z").replace(/([+-]\d{2}:?\d{2})Z$/, "$1");
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function stateOf(status: string | null): FlightState {
  const s = (status ?? "").toLowerCase();
  if (!s) return "unknown";
  if (/cancel/.test(s)) return "canceled";
  if (/divert/.test(s)) return "diverted";
  if (/arrived|landed/.test(s)) return "landed";
  if (/enroute|en route|departed|approaching|airborne/.test(s)) return "enroute";
  if (/expected|scheduled|delayed|checkin|boarding|gateclosed|unknown/.test(s)) return "scheduled";
  return "unknown";
}

/**
 * Picks the leg that lands at our airport from the AeroDataBox answer (an array of flights; a flight
 * number can have several legs) and reads its times. null when no leg lands at `home`.
 */
export function parseAeroDataBox(json: unknown, home = HOME_AIRPORT): FlightInfo | null {
  const list = Array.isArray(json) ? json : obj(json) ? [json] : [];
  for (const raw of list) {
    const f = obj(raw);
    const arr = obj(f?.arrival);
    if (!f || !arr) continue;
    if (str(obj(arr.airport)?.iata)?.toUpperCase() !== home) continue;
    const dep = obj(f.departure);
    const scheduledAt = parseUtc(arr.scheduledTime);
    const actualAt = parseUtc(arr.runwayTime) ?? parseUtc(arr.actualTime);
    const expectedAt = parseUtc(arr.revisedTime) ?? parseUtc(arr.predictedTime);
    const statusText = str(f.status) ?? "";
    let state = stateOf(statusText);
    if (actualAt && state !== "canceled" && state !== "diverted") state = "landed";
    const best = actualAt ?? expectedAt;
    return {
      number: normalizeFlightNumber(str(f.number)) ?? str(f.number) ?? "",
      state,
      statusText,
      scheduledAt,
      expectedAt,
      actualAt,
      delayMin: best && scheduledAt ? Math.round((best.getTime() - scheduledAt.getTime()) / 60_000) : null,
      origin: str(obj(dep?.airport)?.iata),
    };
  }
  return null;
}

export type DepartureInfo = { number: string; state: FlightState; statusText: string; scheduledAt: Date | null; expectedAt: Date | null; destination: string | null };

/** The leg that departs from our airport (outbound flight): planned / expected departure time. */
export function parseDeparture(json: unknown, home = HOME_AIRPORT): DepartureInfo | null {
  const list = Array.isArray(json) ? json : obj(json) ? [json] : [];
  for (const raw of list) {
    const f = obj(raw);
    const dep = obj(f?.departure);
    if (!f || !dep || str(obj(dep.airport)?.iata)?.toUpperCase() !== home) continue;
    const statusText = str(f.status) ?? "";
    return {
      number: normalizeFlightNumber(str(f.number)) ?? str(f.number) ?? "",
      state: stateOf(statusText),
      statusText,
      scheduledAt: parseUtc(dep.scheduledTime),
      expectedAt: parseUtc(dep.revisedTime) ?? parseUtc(dep.predictedTime),
      destination: str(obj(obj(f.arrival)?.airport)?.iata),
    };
  }
  return null;
}

/** Chip for an arrival row: "Abflug 08:45" (expected time if known). */
export function departureLabel(f: { state: FlightState; scheduledAt: Date | null; expectedAt: Date | null } | null): FlightLabel | null {
  if (!f) return null;
  if (f.state === "canceled") return { text: "Abflug annulliert", tone: "warn" };
  const at = f.expectedAt ?? f.scheduledAt;
  return at ? { text: `Abflug ${hm(at)}`, tone: "muted" } : null;
}

export type PollConfig = { windowHours: number; farMin: number; nearMin: number; nearHours: number; afterHours: number };

export const DEFAULT_POLL: PollConfig = { windowHours: 12, farMin: 60, nearMin: 15, nearHours: 3, afterHours: 6 };

export function pollConfig(env: Record<string, string | undefined>): PollConfig {
  const n = (k: string, d: number, min: number, max: number) => {
    const v = Number(env[k]);
    return Number.isFinite(v) && v >= min && v <= max ? v : d;
  };
  return {
    windowHours: n("FLIGHT_POLL_WINDOW_HOURS", DEFAULT_POLL.windowHours, 1, 48),
    farMin: n("FLIGHT_POLL_FAR_MIN", DEFAULT_POLL.farMin, 10, 720),
    nearMin: n("FLIGHT_POLL_NEAR_MIN", DEFAULT_POLL.nearMin, 5, 120),
    nearHours: DEFAULT_POLL.nearHours,
    afterHours: DEFAULT_POLL.afterHours,
  };
}

/**
 * Should the flight of this pickup be asked again now? From `windowHours` before the planned landing
 * (the booking's pickup time, or the flight's own time once known) until it landed / was cancelled or
 * `afterHours` after. Far away: every `farMin` minutes, within `nearHours`: every `nearMin`.
 */
export function pollDue(
  args: { pickupAt: Date; last: { checkedAt: Date; state: FlightState; expectedAt: Date | null; scheduledAt: Date | null } | null },
  now: Date,
  cfg: PollConfig = DEFAULT_POLL,
): boolean {
  const last = args.last;
  if (last && (last.state === "landed" || last.state === "canceled" || last.state === "diverted")) return false;
  const target = last?.expectedAt ?? last?.scheduledAt ?? args.pickupAt;
  const until = target.getTime() - now.getTime();
  if (until > cfg.windowHours * 3_600_000) return false;
  if (until < -cfg.afterHours * 3_600_000) return false;
  if (!last) return true;
  const every = until <= cfg.nearHours * 3_600_000 ? cfg.nearMin : cfg.farMin;
  return now.getTime() - last.checkedAt.getTime() >= every * 60_000;
}

/** The pickup time the transfer list uses: the expected landing once the flight is known. */
export function effectivePickup(departureAt: Date, f: { state: FlightState; actualAt: Date | null; expectedAt: Date | null } | null): Date {
  if (!f || f.state === "canceled" || f.state === "diverted") return departureAt;
  return f.actualAt ?? f.expectedAt ?? departureAt;
}

export type FlightLabel = { text: string; tone: "ok" | "amber" | "warn" | "muted" };

const hm = (d: Date) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(d);

/** Short chip text: "gelandet 10:42", "+25 min · 11:00", "pünktlich 10:35", "annulliert". */
export function flightLabel(f: { state: FlightState; delayMin: number | null; scheduledAt: Date | null; expectedAt: Date | null; actualAt: Date | null } | null): FlightLabel | null {
  if (!f) return null;
  if (f.state === "canceled") return { text: "annulliert", tone: "warn" };
  if (f.state === "diverted") return { text: "umgeleitet", tone: "warn" };
  if (f.state === "landed") return { text: `gelandet ${f.actualAt ? hm(f.actualAt) : ""}`.trim(), tone: "ok" };
  const at = f.expectedAt ?? f.scheduledAt;
  if (!at) return { text: "Status unbekannt", tone: "muted" };
  if (f.delayMin !== null && f.delayMin >= 15) return { text: `+${f.delayMin} min · ${hm(at)}`, tone: "amber" };
  if (f.delayMin !== null && f.delayMin <= -10) return { text: `früher · ${hm(at)}`, tone: "amber" };
  return { text: `pünktlich ${hm(at)}`, tone: "ok" };
}
