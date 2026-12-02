// Monthly statement of one channel as CSV (admin only): GET /api/channels/<id>/statement?month=YYYY-MM
// Bookings by arrival day with gross, commission and net — to check the portal's invoice. Logged.
import { allowedBrandIds } from "@/lib/booking/auth";
import { statementCsv } from "@/lib/channels";
import { loadStatement } from "@/lib/channels/server";
import { db } from "@/lib/db";
import { monthLabel } from "@/lib/invoices/list";
import { requireApiRole } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await requireApiRole("admin");
  if (me instanceof Response) return me;
  const { id } = await params;
  const month = new URL(req.url).searchParams.get("month") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return new Response("Bitte einen Monat wählen (month=YYYY-MM)", { status: 400 });
  const data = await loadStatement(id, month, await allowedBrandIds(me.id));
  if (!data) return new Response("Kanal nicht gefunden", { status: 404 });

  await db.activityLog.create({
    data: { userId: me.id, entity: "ChannelStatement", entityId: id, action: "export", changes: { month: { from: null, to: month } } },
  });
  const safe = data.channel.name.replace(/[^A-Za-z0-9-]+/g, "_");
  return new Response(statementCsv(data.channel.name, monthLabel(month), data.statement), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="Abrechnung_${safe}_${month}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
