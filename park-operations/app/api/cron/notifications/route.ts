// Notifications cron (Phase 6.3 / 6.4). Called every ~10 minutes by the scheduler with
// `Authorization: Bearer <CRON_SECRET>` (same as expire-unpaid):
//   1. flight status of return flights that are due (lib/flights, AeroDataBox quota-friendly)
//   2. message after landing (WhatsApp, with consent)
//   3. reminders before arrival (WhatsApp with consent, else e-mail)
//   4. thank-you / review e-mails after the pickup (Phase 6.5)
//   5. campaign e-mails "Angebote senden" in batches (Phase 7.5)
import { pollFlights } from "@/lib/flights/server";
import { onFlightsLanded } from "@/lib/notifications/landing";
import { sendArrivalReminders, sendReviewRequests } from "@/lib/notifications/server";
import { sendCampaignBatches } from "@/lib/marketing-server";
import { cronAuthorized } from "@/lib/security/cron-auth";
import { closeStaleShifts } from "@/lib/shifts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function run(req: Request) {
  const auth = cronAuthorized(req);
  if (auth === "unconfigured") return new Response("CRON_SECRET not configured", { status: 503 });
  if (!auth) return new Response("unauthorized", { status: 401 });
  const flights = await pollFlights();
  const landedMessages = await onFlightsLanded(flights.landed);
  const reminders = await sendArrivalReminders();
  const reviews = await sendReviewRequests();
  const campaignMails = await sendCampaignBatches();
  const closedShifts = await closeStaleShifts();
  return Response.json({ flights, landedMessages, reminders, reviews, campaignMails, closedShifts });
}

export const GET = run;
export const POST = run;
