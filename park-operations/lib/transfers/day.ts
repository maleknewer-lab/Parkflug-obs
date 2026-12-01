// Transfer list of one Berlin calendar day (pure, unit-tested). Which bookings are arrivals and pickups,
// which are done or late, the Shuttle/Valet × Parkhaus/Außenparkplatz tile counts and what must be
// prepared (persons, child seats). No database here: the loader passes plain rows in.
import { berlinDateKey, berlinLocalToDate } from "@/lib/pricing/dates";

export type Service = "SHUTTLE" | "VALET";
export type LotType = "GARAGE" | "OUTDOOR";
export type TransferStatus =
  | "expected" | "arrived_at_lot" | "taken_to_airport" | "waiting_for_pickup" | "back_at_lot" | "departed";

export type TransferInput = {
  status: "unconfirmed" | "confirmed" | "cancelled";
  transferStatus: TransferStatus;
  arrivalAt: Date;
  departureAt: Date;
  service: Service;
  lotType: LotType;
  adults: number;
  kids: number;
  seatBaby: number;
  seatKind: number;
  seatBoost: number;
  customerNote: string | null;
  internalNote: string | null;
  /** expected pickup from the flight status (Phase 6.4); falls back to departureAt */
  pickupAt?: Date | null;
};

export type Direction = "in" | "out";
export type TransferRow<T extends TransferInput> = {
  dir: Direction;
  at: Date;
  booking: T;
  done: boolean;
  late: boolean;
  /** pickup from an earlier day that has not left yet (overstay) */
  overdue: boolean;
};

/** Minutes after the planned time before an open row is shown as late. */
export const LATE_AFTER_MIN = 30;

/** "YYYY-MM-DD" → [start, end) of that Berlin day; null for a malformed date. */
export function berlinDayRange(dayKey: string): { start: Date; end: Date } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return null;
  const start = berlinLocalToDate(`${dayKey}T00:00`);
  if (!start) return null;
  // Next day: noon + 24 h always lands on the next calendar day, also across DST changes
  const next = berlinDateKey(new Date(start.getTime() + 36 * 3_600_000));
  const end = berlinLocalToDate(`${next}T00:00`);
  return end ? { start, end } : null;
}

export function shiftDay(dayKey: string, days: number): string {
  const r = berlinDayRange(dayKey);
  if (!r) return dayKey;
  return berlinDateKey(new Date(r.start.getTime() + days * 86_400_000 + 12 * 3_600_000));
}

const inRange = (d: Date, start: Date, end: Date) => d >= start && d < end;
const isLate = (at: Date, now: Date) => now.getTime() > at.getTime() + LATE_AFTER_MIN * 60_000;

/** Car is on our lot (checked in, not yet left). */
export const onLot = (s: TransferStatus) => s !== "expected" && s !== "departed";

/**
 * Rows of a day. Confirmed and unconfirmed bookings (unconfirmed ones are shown with a mark and cannot
 * be checked in until confirmed); cancelled ones never appear.
 * Arrivals: arrival in the day. Pickups: departure in the day, plus — when the day is today —
 * cars from earlier days that are still on the lot (overdue).
 */
export function buildTransferDay<T extends TransferInput>(
  bookings: T[],
  day: { start: Date; end: Date },
  now: Date,
): { arrivals: TransferRow<T>[]; pickups: TransferRow<T>[] } {
  const isToday = inRange(now, day.start, day.end);
  const arrivals: TransferRow<T>[] = [];
  const pickups: TransferRow<T>[] = [];
  for (const b of bookings) {
    if (b.status === "cancelled") continue;
    if (inRange(b.arrivalAt, day.start, day.end)) {
      const done = b.transferStatus !== "expected";
      arrivals.push({ dir: "in", at: b.arrivalAt, booking: b, done, late: !done && isLate(b.arrivalAt, now), overdue: false });
    }
    const pickupToday = inRange(b.departureAt, day.start, day.end);
    const overdue = isToday && b.departureAt < day.start && onLot(b.transferStatus);
    if (pickupToday || overdue) {
      const done = b.transferStatus === "departed";
      const at = b.pickupAt ?? b.departureAt; // a delayed flight moves the pickup
      pickups.push({ dir: "out", at, booking: b, done, late: overdue || (!done && isLate(at, now)), overdue });
    }
  }
  const byTime = (a: TransferRow<T>, b: TransferRow<T>) => a.at.getTime() - b.at.getTime();
  return { arrivals: arrivals.sort(byTime), pickups: pickups.sort(byTime) };
}

// ───────── Filters & tile counts ─────────

export type ServiceFilter = "alle" | Service;
export type LotFilter = "alle" | LotType;
export type ViewFilter = "alle" | "offen" | "hinweise";

export function parseServiceFilter(v: string): ServiceFilter {
  return v === "SHUTTLE" || v === "VALET" ? v : "alle";
}
export function parseLotFilter(v: string): LotFilter {
  return v === "GARAGE" || v === "OUTDOOR" ? v : "alle";
}
export function parseViewFilter(v: string): ViewFilter {
  return v === "offen" || v === "hinweise" ? v : "alle";
}

const hasNote = (b: TransferInput) => !!(b.customerNote?.trim() || b.internalNote?.trim());

export function matchesFilters(row: TransferRow<TransferInput>, f: { svc: ServiceFilter; lot: LotFilter; view: ViewFilter }) {
  const b = row.booking;
  if (f.svc !== "alle" && b.service !== f.svc) return false;
  if (f.lot !== "alle" && b.lotType !== f.lot) return false;
  if (f.view === "offen" && row.done) return false;
  if (f.view === "hinweise" && !hasNote(b)) return false;
  return true;
}

export type TileCount = { total: number; arrivals: number; pickups: number };

/**
 * Counts for the two tile rows. Each row respects the OTHER row's filter (and the view filter):
 * the Service tiles count within the chosen lot type, the lot tiles within the chosen service.
 */
export function tileCounts(
  rows: TransferRow<TransferInput>[],
  f: { svc: ServiceFilter; lot: LotFilter; view: ViewFilter },
) {
  const count = (pred: (r: TransferRow<TransferInput>) => boolean): TileCount => {
    const sel = rows.filter(pred);
    return { total: sel.length, arrivals: sel.filter((r) => r.dir === "in").length, pickups: sel.filter((r) => r.dir === "out").length };
  };
  const svcKeys: ServiceFilter[] = ["alle", "SHUTTLE", "VALET"];
  const lotKeys: LotFilter[] = ["alle", "GARAGE", "OUTDOOR"];
  return {
    service: Object.fromEntries(svcKeys.map((s) => [s, count((r) => matchesFilters(r, { ...f, svc: s }))])) as Record<ServiceFilter, TileCount>,
    lot: Object.fromEntries(lotKeys.map((l) => [l, count((r) => matchesFilters(r, { ...f, lot: l }))])) as Record<LotFilter, TileCount>,
  };
}

/** What has to be prepared for the open rows: persons in the shuttle and child seats. */
export function openSummary(rows: TransferRow<TransferInput>[]) {
  const open = rows.filter((r) => !r.done);
  const sum = (k: "adults" | "kids" | "seatBaby" | "seatKind" | "seatBoost") => open.reduce((s, r) => s + r.booking[k], 0);
  const kids = sum("kids");
  return { persons: sum("adults") + kids, kids, seatBaby: sum("seatBaby"), seatKind: sum("seatKind"), seatBoost: sum("seatBoost"), open: open.length };
}
