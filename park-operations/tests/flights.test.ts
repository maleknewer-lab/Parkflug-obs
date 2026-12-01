import { describe, expect, it } from "vitest";
import {
  DEFAULT_POLL,
  effectivePickup,
  flightLabel,
  normalizeFlightNumber,
  parseAeroDataBox,
  parseUtc,
  pollConfig,
  pollDue,
  stateOf,
} from "@/lib/flights/rules";
import { buildTransferDay, berlinDayRange } from "@/lib/transfers";

// Shape of an AeroDataBox /flights/number answer (abridged)
const sample = [
  {
    number: "EW 9581",
    status: "EnRoute",
    departure: { airport: { iata: "PMI", name: "Palma De Mallorca" }, scheduledTime: { utc: "2026-12-01 08:10Z", local: "2026-12-01 09:10+01:00" } },
    arrival: {
      airport: { iata: "DUS", name: "Düsseldorf" },
      scheduledTime: { utc: "2026-12-01 10:35Z", local: "2026-12-01 11:35+01:00" },
      revisedTime: { utc: "2026-12-01 11:02Z", local: "2026-12-01 12:02+01:00" },
    },
  },
];

describe("flight numbers and times", () => {
  it("normalizes flight numbers", () => {
    expect(normalizeFlightNumber(" ew 9581 ")).toBe("EW9581");
    expect(normalizeFlightNumber("LH-2023")).toBe("LH2023");
    expect(normalizeFlightNumber("4U123")).toBe("4U123");
    expect(normalizeFlightNumber("Mallorca")).toBeNull();
    expect(normalizeFlightNumber(null)).toBeNull();
  });
  it("parses AeroDataBox utc times and ISO", () => {
    expect(parseUtc({ utc: "2026-12-01 10:35Z" })?.toISOString()).toBe("2026-12-01T10:35:00.000Z");
    expect(parseUtc("2026-12-01T11:35+01:00")?.toISOString()).toBe("2026-12-01T10:35:00.000Z");
    expect(parseUtc({ utc: "nonsense" })).toBeNull();
    expect(parseUtc(undefined)).toBeNull();
  });
  it("maps status words", () => {
    expect(stateOf("Arrived")).toBe("landed");
    expect(stateOf("Canceled")).toBe("canceled");
    expect(stateOf("CanceledUncertain")).toBe("canceled");
    expect(stateOf("Delayed")).toBe("scheduled");
    expect(stateOf("EnRoute")).toBe("enroute");
    expect(stateOf("")).toBe("unknown");
  });
});

describe("parseAeroDataBox", () => {
  it("reads the leg landing at DUS with delay", () => {
    const f = parseAeroDataBox(sample)!;
    expect(f.number).toBe("EW9581");
    expect(f.state).toBe("enroute");
    expect(f.origin).toBe("PMI");
    expect(f.delayMin).toBe(27);
    expect(f.expectedAt?.toISOString()).toBe("2026-12-01T11:02:00.000Z");
  });
  it("a runway time means landed", () => {
    const landed = [{ ...sample[0], status: "Expected", arrival: { ...sample[0].arrival, runwayTime: { utc: "2026-12-01 10:58Z" } } }];
    const f = parseAeroDataBox(landed)!;
    expect(f.state).toBe("landed");
    expect(f.actualAt?.toISOString()).toBe("2026-12-01T10:58:00.000Z");
    expect(f.delayMin).toBe(23);
  });
  it("ignores legs that do not land at DUS; empty / odd answers → null", () => {
    expect(parseAeroDataBox([{ ...sample[0], arrival: { ...sample[0].arrival, airport: { iata: "MUC" } } }])).toBeNull();
    expect(parseAeroDataBox([])).toBeNull();
    expect(parseAeroDataBox("x")).toBeNull();
  });
});

describe("pollDue", () => {
  const pickup = new Date("2026-12-01T10:35:00Z");
  const h = (n: number) => new Date(pickup.getTime() - n * 3_600_000);
  it("not before the window, first check inside it", () => {
    expect(pollDue({ pickupAt: pickup, last: null }, h(13))).toBe(false);
    expect(pollDue({ pickupAt: pickup, last: null }, h(11))).toBe(true);
  });
  it("hourly far away, every 15 min near, never after landing", () => {
    const last = (checkedAt: Date, state: "scheduled" | "landed" = "scheduled") => ({ checkedAt, state, expectedAt: null, scheduledAt: pickup });
    expect(pollDue({ pickupAt: pickup, last: last(h(6)) }, h(5.5))).toBe(false);
    expect(pollDue({ pickupAt: pickup, last: last(h(6)) }, h(5))).toBe(true);
    expect(pollDue({ pickupAt: pickup, last: last(h(2)) }, h(1.8))).toBe(false);
    expect(pollDue({ pickupAt: pickup, last: last(h(2)) }, h(1.7))).toBe(true);
    expect(pollDue({ pickupAt: pickup, last: last(h(1), "landed") }, h(0))).toBe(false);
    expect(pollDue({ pickupAt: pickup, last: last(h(-6.5)) }, h(-7))).toBe(false);
  });
  it("follows the expected time of a delayed flight", () => {
    const late = new Date(pickup.getTime() + 5 * 3_600_000);
    const last = { checkedAt: h(1), state: "scheduled" as const, expectedAt: late, scheduledAt: pickup };
    // 30 min after the check: far from the new time → hourly
    expect(pollDue({ pickupAt: pickup, last }, h(0.5))).toBe(false);
  });
  it("config from env with bounds", () => {
    expect(pollConfig({ FLIGHT_POLL_NEAR_MIN: "10", FLIGHT_POLL_FAR_MIN: "1" })).toMatchObject({ nearMin: 10, farMin: DEFAULT_POLL.farMin });
  });
});

describe("labels and pickup time", () => {
  const scheduledAt = new Date("2026-12-01T10:35:00Z");
  const expectedAt = new Date("2026-12-01T11:02:00Z");
  it("delay moves the pickup; cancelled keeps the booking time", () => {
    const dep = new Date("2026-12-01T10:30:00Z");
    expect(effectivePickup(dep, { state: "enroute", actualAt: null, expectedAt })).toEqual(expectedAt);
    expect(effectivePickup(dep, { state: "canceled", actualAt: null, expectedAt })).toEqual(dep);
    expect(effectivePickup(dep, null)).toEqual(dep);
  });
  it("chip texts", () => {
    expect(flightLabel({ state: "enroute", delayMin: 27, scheduledAt, expectedAt, actualAt: null })).toEqual({ text: "+27 min · 12:02", tone: "amber" });
    expect(flightLabel({ state: "scheduled", delayMin: 3, scheduledAt, expectedAt: null, actualAt: null })).toEqual({ text: "pünktlich 11:35", tone: "ok" });
    expect(flightLabel({ state: "landed", delayMin: 0, scheduledAt, expectedAt: null, actualAt: scheduledAt })?.text).toBe("gelandet 11:35");
    expect(flightLabel({ state: "canceled", delayMin: null, scheduledAt, expectedAt: null, actualAt: null })?.tone).toBe("warn");
    expect(flightLabel(null)).toBeNull();
  });
  it("transfer list sorts and judges pickups by the flight's time", () => {
    const day = berlinDayRange("2026-12-01")!;
    const base = { status: "confirmed" as const, transferStatus: "waiting_for_pickup" as const, arrivalAt: new Date("2026-11-20T08:00:00Z"), service: "SHUTTLE" as const, lotType: "OUTDOOR" as const, adults: 1, kids: 0, seatBaby: 0, seatKind: 0, seatBoost: 0, customerNote: null, internalNote: null };
    const a = { ...base, departureAt: new Date("2026-12-01T10:00:00Z"), pickupAt: new Date("2026-12-01T13:00:00Z") };
    const b = { ...base, departureAt: new Date("2026-12-01T11:00:00Z") };
    const now = new Date("2026-12-01T11:45:00Z");
    const { pickups } = buildTransferDay([a, b], day, now);
    expect(pickups.map((r) => r.at.toISOString())).toEqual(["2026-12-01T11:00:00.000Z", "2026-12-01T13:00:00.000Z"]);
    expect(pickups[0].late).toBe(true); // b: 45 min after its time
    expect(pickups[1].late).toBe(false); // a: delayed flight, not late
  });
});

import { departureLabel, parseDeparture } from "@/lib/flights/rules";
describe("outbound departure", () => {
  it("reads the leg leaving DUS and shows Abflug HH:MM", () => {
    const json = [{ number: "EW 9580", status: "Expected", departure: { airport: { iata: "DUS" }, scheduledTime: { utc: "2026-12-01 07:45Z" } }, arrival: { airport: { iata: "PMI" } } }];
    const d = parseDeparture(json)!;
    expect(d.destination).toBe("PMI");
    expect(departureLabel(d)).toEqual({ text: "Abflug 08:45", tone: "muted" });
    expect(parseDeparture([{ ...json[0], departure: { airport: { iata: "CGN" } } }])).toBeNull();
    expect(departureLabel(null)).toBeNull();
  });
});
