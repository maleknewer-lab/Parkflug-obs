"use server";

// Invoice actions on the booking page (admin only, like the Rechnungen menu). Invoices are never edited or
// deleted: "Stornieren" issues a Stornorechnung, after which a new invoice can be created.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { allowedBrandIds, brandAllowed } from "@/lib/booking/auth";
import { db } from "@/lib/db";
import { createInvoiceManually, InvoiceError, stornoInvoiceManually } from "@/lib/invoices/server";
import { requireRole } from "@/lib/session";

const text = (fd: FormData, n: string) => String(fd.get(n) ?? "").trim();

function back(bookingId: string, kind: "saved" | "error", message: string): never {
  revalidatePath(`/admin/bookings/${bookingId}`);
  redirect(`/admin/bookings/${bookingId}?${kind}=${encodeURIComponent(message)}`);
}

async function checkBrand(userId: string, bookingId: string) {
  const b = await db.booking.findUnique({ where: { id: bookingId }, select: { brandId: true } });
  if (!b || !brandAllowed(await allowedBrandIds(userId), b.brandId)) redirect("/admin/bookings?error=" + encodeURIComponent("Buchung nicht gefunden"));
}

async function run<T>(bookingId: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof InvoiceError) back(bookingId, "error", e.message);
    console.error("[invoice-action]", bookingId, e);
    back(bookingId, "error", "Die Rechnung konnte gerade nicht gespeichert werden. Bitte erneut versuchen.");
  }
}

export async function createInvoiceAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  await checkBrand(me.id, id);
  const number = await run(id, () => createInvoiceManually(id, me.id));
  back(id, "saved", `Rechnung ${number} erstellt`);
}

export async function stornoInvoiceAction(fd: FormData) {
  const me = await requireRole("admin");
  const invoiceId = text(fd, "invoiceId");
  const inv = await db.invoice.findUnique({ where: { id: invoiceId }, select: { bookingId: true } });
  if (!inv) redirect("/admin/bookings?error=" + encodeURIComponent("Rechnung nicht gefunden"));
  await checkBrand(me.id, inv.bookingId);
  const reason = text(fd, "reason");
  if (reason.length < 3 || reason.length > 200) back(inv.bookingId, "error", "Bitte einen Grund für die Stornierung angeben (3–200 Zeichen)");
  const s = await run(inv.bookingId, () => stornoInvoiceManually(invoiceId, me.id, reason));
  back(inv.bookingId, "saved", `Stornorechnung ${s.number} erstellt – jetzt kann eine neue Rechnung erstellt werden`);
}
