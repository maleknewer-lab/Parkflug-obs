"use server";

// Merge a duplicate customer into another (admin only): bookings and messages move over, the stricter
// advertising choice wins (an e-mail objection stays, an SMS opt-in is kept), then the duplicate is
// deleted. Invoices keep their own snapshot of the buyer, so nothing on an invoice changes.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";

function back(kind: "saved" | "error", msg: string): never {
  revalidatePath("/admin/customers");
  redirect(`/admin/customers?${kind}=${encodeURIComponent(msg)}`);
}

export async function mergeCustomerAction(fd: FormData) {
  const me = await requireRole("admin");
  const fromId = String(fd.get("from") ?? "");
  const intoId = String(fd.get("into") ?? "");
  if (!fromId || !intoId || fromId === intoId) back("error", "Ungültige Auswahl");
  const [from, into] = await Promise.all([db.customer.findUnique({ where: { id: fromId } }), db.customer.findUnique({ where: { id: intoId } })]);
  if (!from || !into) back("error", "Kunde nicht gefunden");
  await db.$transaction(async (tx) => {
    const moved = await tx.booking.updateMany({ where: { customerId: from.id }, data: { customerId: into.id } });
    await tx.message.updateMany({ where: { customerId: from.id }, data: { customerId: into.id } });
    await tx.customer.update({
      where: { id: into.id },
      data: {
        phone: into.phone ?? from.phone,
        company: into.company ?? from.company,
        emailOptOutAt: into.emailOptOutAt ?? from.emailOptOutAt,
        ...(!into.smsOptInAt && from.smsOptInAt && !from.smsOptOutAt ? { smsOptInAt: from.smsOptInAt, smsOptInSource: from.smsOptInSource } : {}),
        smsOptOutAt: into.smsOptOutAt ?? from.smsOptOutAt,
      },
    });
    await tx.customer.delete({ where: { id: from.id } });
    await tx.activityLog.create({
      data: {
        userId: me.id,
        entity: "Customer",
        entityId: into.id,
        action: "customer_merge",
        changes: { merged: { from: `${from.firstName} ${from.lastName} <${from.email}>`, to: `${into.firstName} ${into.lastName} <${into.email}>` }, bookings: { from: null, to: moved.count } },
      },
    });
  });
  back("saved", `${from.firstName} ${from.lastName} mit ${into.firstName} ${into.lastName} zusammengeführt`);
}
