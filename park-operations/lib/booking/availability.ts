// Online availability (Phase 7.2, Fawaz 2026-12-01). Pure, unit-tested in tests/availability.test.ts.
// - Blocked days: per brand, optionally per lot. No drop-off and no pickup on a blocked day; parking
//   over a blocked day is fine. Only online bookings are refused; staff may still book.
// - Lot full: when the lot has a capacity and the new car would exceed it on any stay day, the online
//   booking is refused. Staff bookings are not limited.

export type Blocked = { locationId: string | null; start: string; end: string; reason: string | null };

const de = (key: string) => key.split("-").reverse().join(".");

/** The block that covers the Berlin day for this lot (a brand-wide block covers every lot). */
export function blockOn(blocks: Blocked[], dayKey: string, locationId: string): Blocked | null {
  return blocks.find((b) => (b.locationId === null || b.locationId === locationId) && dayKey >= b.start && dayKey <= b.end) ?? null;
}

/** German error when the arrival or pickup day is blocked, else null. */
export function blockedMessage(blocks: Blocked[], arrivalKey: string, departureKey: string, locationId: string): string | null {
  for (const [key, what] of [[arrivalKey, "Anreise"], [departureKey, "Rückkehr"]] as const) {
    const b = blockOn(blocks, key, locationId);
    if (b) {
      const span = b.start === b.end ? `am ${de(b.start)}` : `vom ${de(b.start)} bis ${de(b.end)}`;
      return `${what} am ${de(key)} ist online nicht möglich: ${span} keine Annahme/Abholung${b.reason ? ` (${b.reason})` : ""}. Bitte wählen Sie einen anderen Tag oder rufen Sie uns an.`;
    }
  }
  return null;
}

/** Room for one more car on every stay day? capacity 0 = unknown → always room. */
export function lotHasRoom(carsPerDay: number[], capacity: number): boolean {
  return capacity <= 0 || carsPerDay.every((c) => c + 1 <= capacity);
}

/** From this peak occupancy (%) the public rate card says "Fast ausgebucht". */
export const ALMOST_FULL_PCT = 85;

/** "Fast ausgebucht": the lot has a capacity and is at least ALMOST_FULL_PCT full on a stay day. */
export function isAlmostFull(carsPerDay: number[], capacity: number): boolean {
  if (capacity <= 0 || carsPerDay.length === 0) return false;
  return Math.max(...carsPerDay) * 100 >= ALMOST_FULL_PCT * capacity;
}

/** Rates the public booking page may show: staff-only rates and leftover seed placeholders never. */
export function isPublicRate(r: { publicVisible: boolean; name: string }): boolean {
  return r.publicVisible && !/^\s*\[PLACEHOLDER\]/i.test(r.name);
}

export const LOT_FULL_MESSAGE =
  "Für diesen Zeitraum ist der Parkplatz leider ausgebucht. Bitte wählen Sie einen anderen Tarif oder Zeitraum oder rufen Sie uns an.";
