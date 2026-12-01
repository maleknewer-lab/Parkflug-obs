// Shuttle capacity per time window (Phase 7.2). Pure, unit-tested in tests/capacity.test.ts.
// Per brand: on/off, window length (e.g. 30 min) and max persons per window. Arrivals (drop-off at the
// lot → shuttle to the terminal) and pickups (return) are checked separately, each in the Berlin window
// that contains its time. Only shuttle bookings count. Fawaz 2026-12-01: switched OFF for now (the
// shuttle drives as needed); the setting exists so it can be switched on later.
import { toBerlinLocalInput } from "@/lib/pricing/dates";

export type ShuttleCap = { enabled: boolean; windowMinutes: number; maxPersons: number };
export type Ride = { at: Date; persons: number };

/** Berlin "YYYY-MM-DD" + minute of the day where the window starts. */
export function windowOf(at: Date, windowMinutes: number): { day: string; startMin: number } {
  const local = toBerlinLocalInput(at); // YYYY-MM-DDTHH:mm
  const min = Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
  return { day: local.slice(0, 10), startMin: Math.floor(min / windowMinutes) * windowMinutes };
}

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export type WindowCheck =
  | { ok: true }
  | { ok: false; window: string; used: number; free: number; suggestions: string[] };

/**
 * Is there room for `persons` more in the window of `at`? `rides` = the other bookings' rides on that
 * leg (arrivals or pickups). When full, up to 4 nearby windows of the same day with room are suggested
 * ("09:30–10:00").
 */
export function checkWindow(cap: ShuttleCap, at: Date, persons: number, rides: Ride[]): WindowCheck {
  if (!cap.enabled || cap.maxPersons <= 0 || cap.windowMinutes <= 0) return { ok: true };
  const w = cap.windowMinutes;
  const me = windowOf(at, w);
  const used = new Map<number, number>();
  for (const r of rides) {
    const o = windowOf(r.at, w);
    if (o.day === me.day) used.set(o.startMin, (used.get(o.startMin) ?? 0) + r.persons);
  }
  const usedHere = used.get(me.startMin) ?? 0;
  if (usedHere + persons <= cap.maxPersons) return { ok: true };
  const label = (s: number) => `${hhmm(s)}–${hhmm(Math.min(s + w, 24 * 60))}`;
  const suggestions: string[] = [];
  for (let step = 1; step <= 6 && suggestions.length < 4; step++) {
    for (const s of [me.startMin - step * w, me.startMin + step * w]) {
      if (s < 0 || s >= 24 * 60 || suggestions.length >= 4) continue;
      if ((used.get(s) ?? 0) + persons <= cap.maxPersons) suggestions.push(label(s));
    }
  }
  return { ok: false, window: label(me.startMin), used: usedHere, free: Math.max(0, cap.maxPersons - usedHere), suggestions };
}

/** German message for the booking form. */
export function windowFullMessage(leg: "arrival" | "pickup", c: Extract<WindowCheck, { ok: false }>): string {
  const what = leg === "arrival" ? "Anreise" : "Rückkehr";
  const alt = c.suggestions.length ? ` Freie Zeiten am selben Tag: ${c.suggestions.join(", ")} Uhr.` : " Bitte wählen Sie eine andere Uhrzeit oder rufen Sie uns an.";
  return `Der Shuttle ist zur ${what} zwischen ${c.window} Uhr bereits ausgebucht (noch ${c.free} ${c.free === 1 ? "Platz" : "Plätze"} frei).${alt}`;
}
