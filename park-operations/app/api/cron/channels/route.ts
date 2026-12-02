// Channels cron (Phase 8.2). Called every ~5 minutes by the scheduler with `Authorization: Bearer <CRON_SECRET>`
// (same as the other crons): pulls new / changed / cancelled bookings of every active channel with intake
// "API – wir holen ab". Channels whose connection is not ready are skipped without calling the portal.
import { syncAllChannels } from "@/lib/channels/sync-server";
import { cronAuthorized } from "@/lib/security/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

async function run(req: Request) {
  const auth = cronAuthorized(req);
  if (auth === "unconfigured") return new Response("CRON_SECRET not configured", { status: 503 });
  if (!auth) return new Response("unauthorized", { status: 401 });
  return Response.json(await syncAllChannels());
}

export const GET = run;
export const POST = run;
