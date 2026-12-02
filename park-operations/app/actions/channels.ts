"use server";

// Channels (Phase 8.1, admin only): portals and X-Park per brand, their commission, payment mode, intake
// method, service e-mail switch and the mapping of the portal's product codes to our rates.
// Every change is written to the ActivityLog.

import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { diffFields } from "@/lib/booking";
import { allowedBrandIds, brandAllowed } from "@/lib/booking/auth";
import { parseChannelForm } from "@/lib/channels";
import { syncChannel } from "@/lib/channels/sync-server";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";

const LIST = "/admin/channels";
const text = (fd: FormData, n: string) => String(fd.get(n) ?? "");

// The page shows one brand at a time (?brand=); every form sends `returnBrand` so saving stays there.
function back(kind: "saved" | "error", message: string, fd?: FormData): never {
  revalidatePath(LIST);
  const rb = fd ? text(fd, "returnBrand") : "";
  const brand = /^[a-z0-9]{1,40}$/i.test(rb) ? `brand=${rb}&` : "";
  redirect(`${LIST}?${brand}${kind}=${encodeURIComponent(message)}`);
}

async function log(userId: string, id: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) {
  if (Object.keys(changes).length === 0) return;
  await db.activityLog.create({
    data: { userId, entity: "Channel", entityId: id, action, changes: changes as unknown as Prisma.InputJsonObject },
  });
}

async function adminWithBrand(brandId: string, fd: FormData) {
  const me = await requireRole("admin");
  if (!brandAllowed(await allowedBrandIds(me.id), brandId)) back("error", "Kein Zugriff auf diese Marke", fd);
  return me;
}

export async function createChannelAction(fd: FormData) {
  const brandId = text(fd, "brandId");
  const me = await adminWithBrand(brandId, fd);
  const brand = await db.brand.findUnique({ where: { id: brandId }, select: { name: true } });
  if (!brand) back("error", "Marke nicht gefunden", fd);
  const parsed = parseChannelForm((n) => text(fd, n));
  if (!parsed.ok) back("error", parsed.error, fd);
  const d = parsed.data;
  if (await db.channel.findUnique({ where: { brandId_name: { brandId, name: d.name } }, select: { id: true } })) {
    back("error", `${brand.name}: Kanal „${d.name}“ gibt es schon`, fd);
  }
  const c = await db.channel.create({ data: { ...d, brandId } });
  await log(me.id, c.id, "create", Object.fromEntries(Object.entries(d).map(([k, v]) => [k, { from: null, to: v }])));
  back("saved", `${brand.name}: Kanal ${d.name} angelegt`, fd);
}

export async function updateChannelAction(fd: FormData) {
  const id = text(fd, "id");
  const old = await db.channel.findUnique({ where: { id } });
  if (!old) back("error", "Kanal nicht gefunden", fd);
  const me = await adminWithBrand(old.brandId, fd);
  const parsed = parseChannelForm((n) => text(fd, n));
  if (!parsed.ok) back("error", parsed.error, fd);
  const d = parsed.data;
  const clash = await db.channel.findFirst({ where: { brandId: old.brandId, name: d.name, NOT: { id } }, select: { id: true } });
  if (clash) back("error", `Kanal „${d.name}“ gibt es schon`, fd);
  const changes = diffFields(old, d, Object.keys(d) as (keyof typeof d)[]);
  await db.channel.update({ where: { id }, data: d });
  await log(me.id, id, "update", changes);
  back("saved", `Kanal ${d.name} gespeichert`, fd);
}

// Portal product / lot code → our rate (for imports). The rate must belong to the channel's brand.
export async function addRateMapAction(fd: FormData) {
  const channelId = text(fd, "channelId");
  const channel = await db.channel.findUnique({ where: { id: channelId }, select: { id: true, brandId: true, name: true } });
  if (!channel) back("error", "Kanal nicht gefunden", fd);
  const me = await adminWithBrand(channel.brandId, fd);
  const code = text(fd, "externalCode").trim();
  if (code.length < 1 || code.length > 60) back("error", "Produktcode des Portals: 1–60 Zeichen", fd);
  const rate = await db.rate.findUnique({ where: { id: text(fd, "rateId") }, select: { id: true, brandId: true, name: true } });
  if (!rate || rate.brandId !== channel.brandId) back("error", "Tarif nicht gefunden (nur Tarife der Marke des Kanals)", fd);
  const exists = await db.channelRateMap.findUnique({ where: { channelId_externalCode: { channelId, externalCode: code } } });
  if (exists) back("error", `${channel.name}: Produktcode „${code}“ ist schon zugeordnet`, fd);
  await db.channelRateMap.create({ data: { channelId, externalCode: code, rateId: rate.id } });
  await log(me.id, channelId, "rate_map_add", { [`map.${code}`]: { from: null, to: rate.name } });
  back("saved", `${channel.name}: ${code} → ${rate.name}`, fd);
}

export async function deleteRateMapAction(fd: FormData) {
  const map = await db.channelRateMap.findUnique({
    where: { id: text(fd, "id") },
    include: { channel: { select: { id: true, brandId: true, name: true } }, rate: { select: { name: true } } },
  });
  if (!map) back("error", "Zuordnung nicht gefunden", fd);
  const me = await adminWithBrand(map.channel.brandId, fd);
  await db.channelRateMap.delete({ where: { id: map.id } });
  await log(me.id, map.channel.id, "rate_map_remove", { [`map.${map.externalCode}`]: { from: map.rate.name, to: null } });
  back("saved", `${map.channel.name}: Zuordnung ${map.externalCode} entfernt`, fd);
}

// "Jetzt abrufen" (Phase 8.2): one pull of the channel now, same rules as the cron; the run is listed on the page.
export async function syncChannelNowAction(fd: FormData) {
  const channel = await db.channel.findUnique({ where: { id: text(fd, "id") }, select: { id: true, brandId: true, name: true } });
  if (!channel) back("error", "Kanal nicht gefunden", fd);
  await adminWithBrand(channel.brandId, fd);
  const r = await syncChannel(channel.id, { trigger: "manual" });
  if (!r.ran || !r.ok) back("error", `${channel.name}: ${r.error ?? "Abruf fehlgeschlagen"}${r.summary ? ` · ${r.summary}` : ""}`, fd);
  back("saved", `${channel.name}: ${r.summary}`, fd);
}
