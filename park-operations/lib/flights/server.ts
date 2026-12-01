// Flight status: refresh one booking's return flight, and the polling run of the cron job.
import { db } from "@/lib/db";
import { berlinDateKey } from "@/lib/pricing/dates";
import { fetchFlight, flightApiReady } from "./client";
import { normalizeFlightNumber, parseAeroDataBox, parseDeparture, pollConfig, pollDue, type FlightState } from "./rules";

export type RefreshResult = { state: string; landedNow: boolean; error?: string };

/** Asks the API for the booking's return flight and stores the answer. Never throws. */
export async function refreshReturnFlight(bookingId: string): Promise<RefreshResult> {
  const b = await db.booking.findUnique({
    where: { id: bookingId },
    select: { id: true, returnFlight: true, departureAt: true, flights: { where: { leg: "return" } } },
  });
  const number = normalizeFlightNumber(b?.returnFlight);
  if (!b || !number) return { state: "none", landedNow: false, error: "Keine gültige Rückflugnummer" };
  const prev = b.flights[0] ?? null;
  // Number changed by staff → start again
  const before = prev && prev.flightNumber === number ? prev : null;
  const base = { bookingId, leg: "return", flightNumber: number, checkedAt: new Date() };
  try {
    const json = await fetchFlight(number, berlinDateKey(b.departureAt));
    const info = parseAeroDataBox(json);
    const data = info
      ? {
          ...base,
          state: info.state,
          statusText: info.statusText || null,
          scheduledAt: info.scheduledAt,
          expectedAt: info.expectedAt,
          actualAt: info.actualAt,
          delayMin: info.delayMin,
          origin: info.origin,
          error: null,
        }
      : { ...base, state: "notfound", statusText: null, error: "Kein Flug mit dieser Nummer landet an diesem Tag in DUS" };
    await db.flightCheck.upsert({
      where: { bookingId_leg: { bookingId, leg: "return" } },
      create: { ...data, calls: 1 },
      update: { ...data, calls: { increment: 1 }, ...(before ? {} : { landedNotifiedAt: null }) },
    });
    return { state: data.state, landedNow: data.state === "landed" && before?.state !== "landed" };
  } catch (e) {
    const error = e instanceof Error ? e.message.slice(0, 200) : "Fehler";
    console.error("[flights]", number, error);
    await db.flightCheck
      .upsert({
        where: { bookingId_leg: { bookingId, leg: "return" } },
        create: { ...base, state: "error", error, calls: 1 },
        update: { checkedAt: base.checkedAt, error, calls: { increment: 1 } },
      })
      .catch(() => undefined);
    return { state: "error", landedNow: false, error };
  }
}

/**
 * Outbound flight (Phase 6.4 follow-up): asked ONCE within 24 h before the arrival, only for the
 * departure time shown in the transfer list ("Abflug 08:45"). Never throws.
 */
export async function refreshOutboundFlight(bookingId: string): Promise<string> {
  const b = await db.booking.findUnique({ where: { id: bookingId }, select: { outboundFlight: true, arrivalAt: true } });
  const number = normalizeFlightNumber(b?.outboundFlight);
  if (!b || !number) return "none";
  const base = { bookingId, leg: "outbound", flightNumber: number, checkedAt: new Date() };
  try {
    // the flight leaves on the day the car is parked (or the next day for late arrivals)
    let info = parseDeparture(await fetchFlight(number, berlinDateKey(b.arrivalAt), "Departure"));
    let calls = 1;
    if (!info) {
      info = parseDeparture(await fetchFlight(number, berlinDateKey(new Date(b.arrivalAt.getTime() + 86_400_000)), "Departure"));
      calls = 2;
    }
    const data = info
      ? { ...base, state: info.state, statusText: info.statusText || null, scheduledAt: info.scheduledAt, expectedAt: info.expectedAt, origin: info.destination, error: null }
      : { ...base, state: "notfound", error: "Kein Abflug mit dieser Nummer ab DUS gefunden" };
    await db.flightCheck.upsert({
      where: { bookingId_leg: { bookingId, leg: "outbound" } },
      create: { ...data, calls },
      update: { ...data, calls: { increment: calls } },
    });
    return data.state;
  } catch (e) {
    const error = e instanceof Error ? e.message.slice(0, 200) : "Fehler";
    console.error("[flights] outbound", number, error);
    await db.flightCheck
      .upsert({
        where: { bookingId_leg: { bookingId, leg: "outbound" } },
        create: { ...base, state: "error", error, calls: 1 },
        update: { checkedAt: base.checkedAt, error, calls: { increment: 1 } },
      })
      .catch(() => undefined);
    return "error";
  }
}

const KNOWN: FlightState[] = ["scheduled", "enroute", "landed", "canceled", "diverted", "unknown"];

/** Cron run: refreshes every return flight that is due (see pollDue). Returns the bookings that just landed. */
export async function pollFlights(now = new Date(), limit = 40): Promise<{ checked: number; due: number; landed: string[]; errors: number; outboundChecked?: number; skipped?: string }> {
  if (!flightApiReady()) return { checked: 0, due: 0, landed: [], errors: 0, skipped: "AERODATABOX_API_KEY fehlt" };
  const cfg = pollConfig(process.env);
  const span = (cfg.windowHours + 6) * 3_600_000;
  const rows = await db.booking.findMany({
    where: {
      status: "confirmed",
      returnFlight: { not: null },
      transferStatus: { not: "departed" },
      departureAt: { gte: new Date(now.getTime() - span), lte: new Date(now.getTime() + span) },
    },
    select: { id: true, departureAt: true, returnFlight: true, flights: { where: { leg: "return" } } },
    orderBy: { departureAt: "asc" },
    take: 500,
  });
  const due = rows.filter((b) => {
    const f = b.flights[0];
    const same = f && f.flightNumber === normalizeFlightNumber(b.returnFlight);
    const last = same && KNOWN.includes(f.state as FlightState) ? { checkedAt: f.checkedAt, state: f.state as FlightState, expectedAt: f.expectedAt, scheduledAt: f.scheduledAt } : same ? { checkedAt: f.checkedAt, state: "unknown" as const, expectedAt: null, scheduledAt: null } : null;
    // "notfound" / "error": try again at the normal pace (last = unknown state)
    return normalizeFlightNumber(b.returnFlight) && pollDue({ pickupAt: b.departureAt, last }, now, cfg);
  });
  const landed: string[] = [];
  let errors = 0;
  for (const b of due.slice(0, limit)) {
    const r = await refreshReturnFlight(b.id);
    if (r.state === "error") errors++;
    if (r.landedNow) landed.push(b.id);
  }
  // Outbound flights: one look within 24 h before the arrival (departure time for the transfer list)
  const outbound = await db.booking.findMany({
    where: {
      status: "confirmed",
      outboundFlight: { not: null },
      transferStatus: "expected",
      arrivalAt: { gte: new Date(now.getTime() - 2 * 3_600_000), lte: new Date(now.getTime() + 24 * 3_600_000) },
    },
    select: { id: true, outboundFlight: true, flights: { where: { leg: "outbound" }, select: { flightNumber: true } } },
    take: 200,
  });
  let outboundChecked = 0;
  for (const b of outbound) {
    if (outboundChecked >= 20) break;
    const n = normalizeFlightNumber(b.outboundFlight);
    if (!n || b.flights[0]?.flightNumber === n) continue;
    if ((await refreshOutboundFlight(b.id)) === "error") errors++;
    outboundChecked++;
  }
  return { checked: rows.length, due: due.length, landed, errors, outboundChecked };
}
