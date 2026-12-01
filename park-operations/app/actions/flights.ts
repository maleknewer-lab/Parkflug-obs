"use server";

// "Flugstatus jetzt prüfen" on the booking page (Büro + Admin). Spends one API call.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { allowedBrandIds, brandAllowed, requireOffice } from "@/lib/booking/auth";
import { db } from "@/lib/db";
import { refreshReturnFlight } from "@/lib/flights/server";
import { onFlightsLanded } from "@/lib/notifications/landing";

export async function refreshFlightAction(fd: FormData) {
  const me = await requireOffice();
  const id = String(fd.get("id") ?? "");
  const b = await db.booking.findUnique({ where: { id }, select: { brandId: true } });
  if (!b || !brandAllowed(await allowedBrandIds(me.id), b.brandId)) redirect("/admin/bookings");
  const r = await refreshReturnFlight(id);
  if (r.landedNow) await onFlightsLanded([id]);
  revalidatePath(`/admin/bookings/${id}`);
  const kind = r.error ? "error" : "saved";
  redirect(`/admin/bookings/${id}?${kind}=${encodeURIComponent(r.error ? `Flugstatus: ${r.error}` : "Flugstatus aktualisiert")}`);
}
