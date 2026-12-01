"use server";

// Capacity (number of places) per lot — admin only; used by Belegung and the dashboard.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { parseDateInput, parseIntIn } from "@/lib/rates/form";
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

// ───────── Blocked days (Phase 7.2): no online drop-off / pickup; staff may still book ─────────
const BACK = "/admin/occupancy";
function go(kind: "saved" | "error", msg: string): never {
  revalidatePath(BACK);
  redirect(`${BACK}?${kind}=${encodeURIComponent(msg)}`);
}

export async function createBlockedPeriodAction(fd: FormData) {
  const me = await requireRole("admin");
  const brandId = String(fd.get("brandId") ?? "");
  const locationId = String(fd.get("locationId") ?? "") || null;
  const startDate = parseDateInput(String(fd.get("from") ?? ""));
  const endDate = parseDateInput(String(fd.get("to") ?? "")) ?? startDate;
  const reason = String(fd.get("reason") ?? "").trim().slice(0, 80) || null;
  if (!(await db.brand.findUnique({ where: { id: brandId } }))) go("error", "Marke wählen");
  if (locationId && !(await db.location.findFirst({ where: { id: locationId, brandId } }))) go("error", "Parkplatz gehört nicht zur Marke");
  if (!startDate || !endDate) go("error", "Gesperrte Tage: Datum „von“ angeben");
  if (endDate < startDate) go("error", "Gesperrte Tage: „bis“ liegt vor „von“");
  const row = await db.blockedPeriod.create({ data: { brandId, locationId, startDate, endDate, reason } });
  await db.activityLog.create({
    data: { userId: me.id, entity: "BlockedPeriod", entityId: row.id, action: "create", changes: { period: { from: null, to: `${startDate.toISOString().slice(0, 10)}–${endDate.toISOString().slice(0, 10)}` }, reason: { from: null, to: reason } } },
  });
  go("saved", "Gesperrte Tage gespeichert");
}

export async function deleteBlockedPeriodAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = String(fd.get("id") ?? "");
  const row = await db.blockedPeriod.findUnique({ where: { id } });
  if (!row) go("error", "Eintrag nicht gefunden");
  await db.blockedPeriod.delete({ where: { id } });
  await db.activityLog.create({
    data: { userId: me.id, entity: "BlockedPeriod", entityId: id, action: "delete", changes: { period: { from: `${row.startDate.toISOString().slice(0, 10)}–${row.endDate.toISOString().slice(0, 10)}`, to: null } } },
  });
  go("saved", "Sperre aufgehoben");
}
