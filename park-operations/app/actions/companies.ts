"use server";

// Companies (legal entities) and which brand belongs to which company — admin only.
// Invoice numbering and the Tageskasse are per company. The invoice prefix is locked once the company
// has issued an invoice (the number series must not change).

import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { diffFields } from "@/lib/booking";
import { db } from "@/lib/db";
import { parseCompanyForm } from "@/lib/invoices/company-form";
import { requireRole } from "@/lib/session";

const LIST = "/admin/companies";
const text = (fd: FormData, n: string) => String(fd.get(n) ?? "");

function back(kind: "saved" | "error", message: string): never {
  revalidatePath(LIST);
  redirect(`${LIST}?${kind}=${encodeURIComponent(message)}`);
}

async function log(userId: string, entity: string, id: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) {
  if (Object.keys(changes).length === 0) return;
  await db.activityLog.create({ data: { userId, entity, entityId: id, action, changes: changes as unknown as Prisma.InputJsonObject } });
}

export async function createCompanyAction(fd: FormData) {
  const me = await requireRole("admin");
  const parsed = parseCompanyForm((n) => text(fd, n));
  if (!parsed.ok) back("error", parsed.error);
  const d = parsed.data;
  if (await db.company.findUnique({ where: { invoicePrefix: d.invoicePrefix }, select: { id: true } })) {
    back("error", `Das Rechnungskürzel ${d.invoicePrefix} gibt es schon`);
  }
  const c = await db.company.create({ data: d });
  const changes = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== null).map(([k, v]) => [k, { from: null, to: v }]));
  await log(me.id, "Company", c.id, "create", changes);
  back("saved", `${d.name} angelegt`);
}

export async function updateCompanyAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const old = await db.company.findUnique({ where: { id }, include: { _count: { select: { invoices: true } } } });
  if (!old) back("error", "Firma nicht gefunden");
  const parsed = parseCompanyForm((n) => text(fd, n));
  if (!parsed.ok) back("error", parsed.error);
  const d = parsed.data;
  if (old.invoicePrefix && d.invoicePrefix !== old.invoicePrefix && old._count.invoices > 0) {
    back("error", "Das Rechnungskürzel kann nicht mehr geändert werden: es gibt schon Rechnungen mit diesem Nummernkreis");
  }
  const clash = await db.company.findFirst({ where: { invoicePrefix: d.invoicePrefix, NOT: { id } }, select: { id: true } });
  if (clash) back("error", `Das Rechnungskürzel ${d.invoicePrefix} gibt es schon`);
  const next = { ...d, active: fd.get("active") === "on" };
  const changes = diffFields(old, next, Object.keys(next) as (keyof typeof next)[]);
  await db.company.update({ where: { id }, data: next });
  await log(me.id, "Company", id, "update", changes);
  back("saved", `${d.name} gespeichert`);
}

export async function assignBrandCompanyAction(fd: FormData) {
  const me = await requireRole("admin");
  const brandId = text(fd, "brandId");
  const companyId = text(fd, "companyId") || null;
  const brand = await db.brand.findUnique({ where: { id: brandId }, select: { id: true, name: true, companyId: true, company: { select: { name: true } } } });
  if (!brand) back("error", "Marke nicht gefunden");
  const company = companyId ? await db.company.findUnique({ where: { id: companyId }, select: { name: true } }) : null;
  if (companyId && !company) back("error", "Firma nicht gefunden");
  if (brand.companyId === companyId) back("saved", "Keine Änderung");
  await db.brand.update({ where: { id: brandId }, data: { companyId } });
  await log(me.id, "Brand", brandId, "company", { company: { from: brand.company?.name ?? null, to: company?.name ?? null } });
  back("saved", `${brand.name} → ${company?.name ?? "ohne Firma"}`);
}
