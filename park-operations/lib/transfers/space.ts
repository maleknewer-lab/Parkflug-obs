// Parking-space suggestion at check-in (Phase 7.6, Fawaz 2026-12-01: "the system suggests a free space").
// Pure, unit-tested in tests/space.test.ts. Spaces of a lot are numbered 1 … capacity; spaces typed before
// with other names (e.g. "A12") are suggested too. A space is taken while a car stands on it (checked in,
// not departed). The suggestion is pre-filled; the driver can always type another one.

/** Natural order: "2" < "10", "A2" < "A10". */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, "de", { numeric: true, sensitivity: "base" });
}

export function suggestSpace(capacity: number, taken: Iterable<string>, known: Iterable<string>): string | null {
  const used = new Set([...taken].map((t) => t.trim().toUpperCase()));
  for (let n = 1; n <= capacity; n++) if (!used.has(String(n))) return String(n);
  const free = [...known].map((k) => k.trim()).filter((k) => k && !used.has(k.toUpperCase())).sort(naturalCompare);
  return free[0] ?? null;
}
