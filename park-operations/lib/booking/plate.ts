// Licence plate check (pure, unit-tested). Accepts German and foreign plates: letters (incl. ÄÖÜ),
// digits, groups separated by one space or hyphen, at least one letter AND one digit, 4–10 characters
// without separators. "ADMIN/BOOKINGS", "1234" or "XX" are refused.
const PLATE = /^[A-ZÄÖÜ0-9]+(?:[ -][A-ZÄÖÜ0-9]+){0,3}$/;

export function normalizePlate(input: string): string {
  return input.trim().toUpperCase().replace(/\s*-\s*/g, "-").replace(/\s+/g, " ");
}

/** Normalized plate, or null when it does not look like a licence plate. */
export function parsePlate(input: string): string | null {
  const p = normalizePlate(input);
  const compact = p.replace(/[ -]/g, "");
  if (!PLATE.test(p) || compact.length < 4 || compact.length > 10) return null;
  if (!/[A-ZÄÖÜ]/.test(compact) || !/\d/.test(compact)) return null;
  return p;
}
