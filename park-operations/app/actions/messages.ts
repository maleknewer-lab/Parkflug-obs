"use server";

// Sending e-mails by hand from the booking page: booking confirmation (Büro + Admin) and invoices (Admin,
// like the Rechnungen menu). The brand's test mode applies (lib/notifications/rules.ts).

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { allowedBrandIds, brandAllowed, requireOffice } from "@/lib/booking/auth";
import { db } from "@/lib/db";
import { SEND_RESULT_TEXT, sendBookingConfirmation, sendHandoverProtocol, sendInvoiceEmail } from "@/lib/notifications/server";
import { requireRole } from "@/lib/session";

const text = (fd: FormData, n: string) => String(fd.get(n) ?? "").trim();

function back(path: string, kind: "saved" | "error", message: string): never {
  revalidatePath(path.split("?")[0]);
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(message)}`);
}

async function checkBrand(userId: string, brandId: string | undefined) {
  if (!brandId || !brandAllowed(await allowedBrandIds(userId), brandId)) {
    redirect("/admin/bookings?error=" + encodeURIComponent("Buchung nicht gefunden"));
  }
}

export async function sendConfirmationAction(fd: FormData) {
  const me = await requireOffice();
  const id = text(fd, "id");
  const b = await db.booking.findUnique({ where: { id }, select: { brandId: true } });
  await checkBrand(me.id, b?.brandId);
  const r = await sendBookingConfirmation(id, { userId: me.id });
  back(`/admin/bookings/${id}`, r.status === "sent" ? "saved" : "error", SEND_RESULT_TEXT(r, "Buchungsbestätigung"));
}

/** `returnTo`: "invoices" → back to the Rechnungen page (keeps its filters), else the booking page. */
export async function sendInvoiceAction(fd: FormData) {
  const me = await requireRole("admin");
  const invoiceId = text(fd, "invoiceId");
  const inv = await db.invoice.findUnique({ where: { id: invoiceId }, select: { bookingId: true, brandId: true, number: true } });
  await checkBrand(me.id, inv?.brandId);
  const r = await sendInvoiceEmail(invoiceId, { userId: me.id });
  const ret = text(fd, "returnTo");
  const path = ret.startsWith("/admin/invoices") ? ret : `/admin/bookings/${inv!.bookingId}`;
  back(path, r.status === "sent" ? "saved" : "error", SEND_RESULT_TEXT(r, `Rechnung ${inv!.number}`));
}

export async function sendHandoverAction(fd: FormData) {
  const me = await requireOffice();
  const id = text(fd, "id");
  const b = await db.booking.findUnique({ where: { id }, select: { brandId: true } });
  await checkBrand(me.id, b?.brandId);
  const r = await sendHandoverProtocol(id, { userId: me.id });
  back(`/admin/bookings/${id}`, r.status === "sent" ? "saved" : "error", SEND_RESULT_TEXT(r, "Übergabeprotokoll"));
}
