// Flight number check (pure, unit-tested): IATA airline code (2 letters, or a letter + a digit, or
// 3 letters ICAO) followed by 1–4 digits and an optional suffix letter, e.g. "EW9421", "LH 2021", "4U812",
// "U22034". Spaces are removed and letters upper-cased.

const FLIGHT = /^(?:[A-Z]{2,3}|[A-Z]\d|\d[A-Z])\d{1,4}[A-Z]?$/;

export function normalizeFlightNumber(input: string): string {
  return input.toUpperCase().replace(/[\s-]+/g, "");
}

/** Normalized flight number, or null when it does not look like one. */
export function parseFlightNumber(input: string): string | null {
  const v = normalizeFlightNumber(input);
  return FLIGHT.test(v) ? v : null;
}
