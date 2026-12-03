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

// German plate: district 1–3 letters, 1–2 letters, 1–4 digits (no leading 0), optional E (electric) /
// H (historic). Separators are optional, so "DXP123" and "D-XP 123" both pass. Used on the public form
// unless the visitor ticks "Ausländisches Kennzeichen".
const GERMAN_COMPACT = /^[A-ZÄÖÜ]{2,5}[1-9]\d{0,3}[EH]?$/;

/** Does a plate (already accepted by parsePlate) have the German format? */
export function isGermanPlate(plate: string): boolean {
  const p = normalizePlate(plate);
  const groups = p.split(/[ -]/);
  if (groups.length > 3) return false;
  if (groups.length >= 2 && !/^[A-ZÄÖÜ]{1,3}$/.test(groups[0])) return false;
  return GERMAN_COMPACT.test(p.replace(/[ -]/g, ""));
}
