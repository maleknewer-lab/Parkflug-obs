// Shifts & attendance (pure, unit-tested). A shift starts at login and ends with "Schicht beenden &
// abmelden" (or when the admin locks the login); "Benutzer wechseln" keeps it running. Days are Berlin
// calendar days; a shift over midnight counts on each day for the part inside that day.

export type ShiftRow = { userId: string; startedAt: Date; endedAt: Date | null };
export type Range = { start: Date; end: Date };

const HOUR = 3_600_000;

/**
 * A shift nobody ended (browser closed instead of "Schicht beenden") counts at most this long; the cron
 * then closes it in the database (lib/shifts.ts closeStaleShifts). Stops "24 h on duty" days.
 */
export const MAX_SHIFT_HOURS = 12;

/** End of a shift for counting: its end, else now — but never more than MAX_SHIFT_HOURS after the start. */
export function shiftEnd(s: ShiftRow, now: Date): Date {
  if (s.endedAt) return s.endedAt;
  return new Date(Math.min(now.getTime(), s.startedAt.getTime() + MAX_SHIFT_HOURS * HOUR));
}

/** Still on duty: not ended and not older than MAX_SHIFT_HOURS. */
export const isOpenShift = (s: ShiftRow, now: Date) => !s.endedAt && now.getTime() - s.startedAt.getTime() < MAX_SHIFT_HOURS * HOUR;

/** Hours of a shift inside a range (an open shift runs until `now`). */
export function hoursInRange(s: ShiftRow, r: Range, now: Date): number {
  const end = shiftEnd(s, now);
  const from = Math.max(s.startedAt.getTime(), r.start.getTime());
  const to = Math.min(end.getTime(), r.end.getTime(), now.getTime());
  return Math.max(0, to - from) / HOUR;
}

export type DayCell = { first: Date; last: Date | null; hours: number } | null; // last null = still on duty

/** One cell of the attendance grid: first start, last end ("jetzt" while open), hours that day. */
export function dayCell(shifts: ShiftRow[], r: Range, now: Date): DayCell {
  const touching = shifts.filter((s) => s.startedAt < r.end && shiftEnd(s, now) > r.start);
  if (touching.length === 0) return null;
  const first = new Date(Math.max(Math.min(...touching.map((s) => s.startedAt.getTime())), r.start.getTime()));
  const open = touching.some((s) => isOpenShift(s, now));
  const lastEnd = Math.min(Math.max(...touching.map((s) => shiftEnd(s, now).getTime())), r.end.getTime());
  return {
    first,
    last: open && now < r.end ? null : new Date(lastEnd),
    hours: Math.round(touching.reduce((h, s) => h + hoursInRange(s, r, now), 0) * 10) / 10,
  };
}

export type TodayStatus =
  | { kind: "on_duty"; since: Date }
  | { kind: "worked"; from: Date; to: Date }
  | { kind: "absent" };

export function todayStatus(shifts: ShiftRow[], today: Range, now: Date): TodayStatus {
  const open = shifts.filter((s) => isOpenShift(s, now)).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  if (open.length) return { kind: "on_duty", since: open[0].startedAt };
  const cell = dayCell(shifts, today, now);
  if (cell && cell.last) return { kind: "worked", from: cell.first, to: cell.last };
  return { kind: "absent" };
}

/** Totals for the staff page: who is on duty, who worked today, who did not come, hours over a range. */
export function attendanceSummary(
  users: { id: string; name: string; active: boolean }[],
  shifts: ShiftRow[],
  today: Range,
  week: Range,
  now: Date,
) {
  const by = (id: string) => shifts.filter((s) => s.userId === id);
  const active = users.filter((u) => u.active);
  const status = new Map(active.map((u) => [u.id, todayStatus(by(u.id), today, now)]));
  const names = (pred: (s: TodayStatus) => boolean) => active.filter((u) => pred(status.get(u.id)!)).map((u) => u.name);
  const weekHours = Math.round(shifts.reduce((h, s) => h + hoursInRange(s, week, now), 0) * 10) / 10;
  return {
    onDuty: names((s) => s.kind === "on_duty"),
    workedToday: names((s) => s.kind !== "absent"),
    absentToday: names((s) => s.kind === "absent"),
    weekHours,
    status,
  };
}

/** Hours per user over a range (rounded to 0.1). */
export function hoursByUser(shifts: ShiftRow[], r: Range, now: Date): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of shifts) m.set(s.userId, (m.get(s.userId) ?? 0) + hoursInRange(s, r, now));
  for (const [k, v] of m) m.set(k, Math.round(v * 10) / 10);
  return m;
}

export function greeting(now: Date): string {
  const part = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(now)
    .find((p) => p.type === "hour");
  const h = Number(part?.value ?? 12);
  return h < 11 ? "Guten Morgen" : h < 18 ? "Guten Tag" : "Guten Abend";
}
