// Possible duplicate customers: the same phone number under different e-mail addresses (e.g. "TEST muster"
// and "test test muster"). Pure grouping, unit-tested; merging is an admin action.
import { normalizePhone } from "@/lib/notifications/rules";

export type DupCustomer = { id: string; firstName: string; lastName: string; email: string; phone: string | null; createdAt: Date; bookings: number };

/** Groups of ≥ 2 customers with the same normalized phone; the oldest customer first (merge target). */
export function duplicateGroups(rows: DupCustomer[]): DupCustomer[][] {
  const by = new Map<string, DupCustomer[]>();
  for (const c of rows) {
    const key = c.phone ? normalizePhone(c.phone) : "";
    if (key.replace(/\D/g, "").length < 6) continue;
    by.set(key, [...(by.get(key) ?? []), c]);
  }
  return [...by.values()]
    .filter((g) => g.length > 1)
    .map((g) => [...g].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()));
}
