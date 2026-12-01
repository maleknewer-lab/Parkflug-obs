// Data for the header and menu of the staff screens: open transfers of today (badge next to
// "Transferliste", like the demo), whether flight data are live, and the product name.
import { allowedBrandIds } from "@/lib/booking/auth";
import { flightApiReady } from "@/lib/flights/client";
import { berlinDateKey } from "@/lib/pricing/dates";
import { berlinDayRange } from "@/lib/transfers/day";
import { loadTransferDay } from "@/lib/transfers/server";

export type ShellExtras = { badges: Record<string, number>; flightsLive: boolean; appName: string };

export async function shellExtras(userId: string): Promise<ShellExtras> {
  const now = new Date();
  let open = 0;
  try {
    const day = await loadTransferDay(berlinDayRange(berlinDateKey(now))!, await allowedBrandIds(userId), now);
    open = [...day.arrivals, ...day.pickups].filter((r) => !r.done && r.booking.status !== "cancelled").length;
  } catch (e) {
    console.error("[shell] transfer count failed:", e);
  }
  return {
    badges: open > 0 ? { transfers: open, fahrer: open } : {},
    flightsLive: flightApiReady(),
    appName: process.env.APP_NAME?.trim() || "Park Operations",
  };
}
