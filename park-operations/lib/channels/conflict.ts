// Open portal conflict of a booking (Phase 8.2): the import logged `channel_conflict` (the portal cancelled
// while the car is here, or re-activated a booking we cancelled) and the office has not yet recorded its
// decision (`channel_conflict_resolved`) after it. Pure, unit-tested.

export type HistoryRow = { action: string; createdAt: Date; changes: unknown };

/** The newest unresolved conflict (reason + time), or null. */
export function openConflict(activity: HistoryRow[]): { reason: string; at: Date } | null {
  let conflict: HistoryRow | null = null;
  let resolvedAt = 0;
  for (const a of activity) {
    if (a.action === "channel_conflict" && (!conflict || a.createdAt > conflict.createdAt)) conflict = a;
    if (a.action === "channel_conflict_resolved") resolvedAt = Math.max(resolvedAt, a.createdAt.getTime());
  }
  if (!conflict || conflict.createdAt.getTime() <= resolvedAt) return null;
  const reason = (conflict.changes as { reason?: { to?: unknown } } | null)?.reason?.to;
  return { reason: typeof reason === "string" ? reason : "", at: conflict.createdAt };
}

/** Days of the stay on which the lot holds more cars than its capacity (capacity 0 = not set → none). */
export function overCapacity(counts: number[], capacity: number): { days: number; peak: number } | null {
  if (capacity <= 0) return null;
  const days = counts.filter((c) => c > capacity).length;
  return days === 0 ? null : { days, peak: Math.max(...counts) };
}
