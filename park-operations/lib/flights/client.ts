// AeroDataBox client (server only). Key only in the environment:
//   AERODATABOX_API_KEY        the key
//   AERODATABOX_PROVIDER       "rapidapi" (default, aerodatabox.p.rapidapi.com) or "apimarket" (api.market)
// One call = flights with this number landing on this local date.

export class FlightApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export const flightApiReady = (env: Record<string, string | undefined> = process.env) => !!env.AERODATABOX_API_KEY?.trim();

/** `dateLocal` = YYYY-MM-DD at the arrival airport (DUS = Berlin). Returns the raw JSON, or [] for "no data". */
export async function fetchFlight(number: string, dateLocal: string, role: "Arrival" | "Departure" = "Arrival"): Promise<unknown> {
  const key = process.env.AERODATABOX_API_KEY?.trim();
  if (!key) throw new FlightApiError("AERODATABOX_API_KEY fehlt", 0);
  const path = `/flights/number/${encodeURIComponent(number)}/${dateLocal}?dateLocalRole=${role}&withAircraftImage=false&withLocation=false`;
  const apimarket = process.env.AERODATABOX_PROVIDER?.trim().toLowerCase() === "apimarket";
  const host = "aerodatabox.p.rapidapi.com";
  const url = apimarket ? `https://prod.api.market/api/v1/aedbx/aerodatabox${path}` : `https://${host}${path}`;
  const headers: Record<string, string> = apimarket
    ? { "x-magicapi-key": key, accept: "application/json" }
    : { "X-RapidAPI-Key": key, "X-RapidAPI-Host": host, accept: "application/json" };
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000), cache: "no-store" });
  if (res.status === 204 || res.status === 404) return [];
  if (!res.ok) throw new FlightApiError(`Flugdaten-API antwortet ${res.status}`, res.status);
  return res.json();
}
