"use server";

// Capacity (number of places) per lot — admin only; used by Belegung and the dashboard.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { parseIntIn } from "@/lib/rates/form";
import { requireRole } from "@/lib/session";

export async function updateCapacityAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = String(fd.get("id") ?? "");
  const cap = parseIntIn(String(fd.get("capacity") ?? ""), 0, 100_000);
  const loc = await db.location.findUnique({ where: { id }, select: { capacity: true, name: true } });
  if (!loc || cap === null) redirect("/admin/occupancy?error=" + encodeURIComponent("Kapazität: ganze Zahl 0–100000"));
  await db.location.update({ where: { id }, data: { capacity: cap } });
  await db.activityLog.create({ data: { userId: me.id, entity: "Location", entityId: id, action: "update_capacity", changes: { capacity: { from: loc.capacity, to: cap } } } });
  revalidatePath("/admin/occupancy");
  redirect("/admin/occupancy?saved=" + encodeURIComponent(`${loc.name}: ${cap} Stellplätze gespeichert`));
}
