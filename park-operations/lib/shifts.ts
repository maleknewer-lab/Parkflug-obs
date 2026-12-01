import { MAX_SHIFT_HOURS } from "@/lib/attendance";
import { db } from "@/lib/db";

/** A shift starts automatically at login. Keeps an already open shift (e.g. second device). */
export async function startShift(userId: string) {
  await closeStaleShifts(new Date(), userId); // a forgotten shift from yesterday does not continue
  const open = await db.shift.findFirst({ where: { userId, endedAt: null } });
  return open ?? db.shift.create({ data: { userId } });
}

/**
 * Closes shifts nobody ended (browser closed) once they are MAX_SHIFT_HOURS old. The end is the
 * employee's last action in the system (+15 min), at most MAX_SHIFT_HOURS after the start, at least the
 * start. Called by the crons and at login. Returns the number of closed shifts.
 */
export async function closeStaleShifts(now = new Date(), userId?: string): Promise<number> {
  const limit = new Date(now.getTime() - MAX_SHIFT_HOURS * 3_600_000);
  const stale = await db.shift.findMany({ where: { endedAt: null, startedAt: { lt: limit }, ...(userId ? { userId } : {}) }, take: 200 });
  for (const s of stale) {
    const cap = new Date(s.startedAt.getTime() + MAX_SHIFT_HOURS * 3_600_000);
    const last = await db.activityLog.findFirst({
      where: { userId: s.userId, createdAt: { gte: s.startedAt, lte: cap } },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    const end = last ? new Date(Math.min(last.createdAt.getTime() + 15 * 60_000, cap.getTime())) : new Date(s.startedAt.getTime() + 60_000);
    await db.shift.updateMany({ where: { id: s.id, endedAt: null }, data: { endedAt: end } });
  }
  return stale.length;
}

/** "End shift & log out", and when the admin deactivates a login. */
export async function endShift(userId: string) {
  await db.shift.updateMany({ where: { userId, endedAt: null }, data: { endedAt: new Date() } });
}
