// After a return flight has landed (Phase 6.3 + 6.4): WhatsApp message to the customer, once, and only
// while it is still useful (landing at most 90 minutes ago). Without WhatsApp consent nothing is sent.
import { withContact } from "@/lib/booking/contact";
import { db } from "@/lib/db";
import { contactOf } from "./rules";
import { deliverWhatsApp } from "./server";
import { DEFAULT_LANDING_NOTE } from "@/lib/whatsapp/rules";

export async function onFlightsLanded(bookingIds: string[], now = new Date()): Promise<number> {
  let sent = 0;
  for (const id of bookingIds) {
    const raw = await db.booking.findUnique({
      where: { id },
      include: { customer: true, brand: { include: { company: true } }, flights: { where: { leg: "return" } } },
    });
    const b = raw ? withContact(raw) : null;
    const f = b?.flights[0];
    if (!b || !f || f.landedNotifiedAt || b.status !== "confirmed" || b.transferStatus === "departed") continue;
    if (!b.whatsappOptInAt || !b.whatsappPhone || !b.brand.whatsappEnabled) continue;
    const landedAt = f.actualAt ?? f.checkedAt;
    if (now.getTime() - landedAt.getTime() > 90 * 60_000) continue;
    // claim first: two cron runs never send twice
    const won = await db.flightCheck.updateMany({ where: { id: f.id, landedNotifiedAt: null }, data: { landedNotifiedAt: now } });
    if (won.count === 0) continue;
    const r = await deliverWhatsApp({
      brand: b.brand,
      kind: "wa_landed",
      to: b.whatsappPhone,
      template: "landed",
      values: [b.customer.firstName, f.flightNumber, b.brand.whatsappLandingNote || DEFAULT_LANDING_NOTE, contactOf({ brand: b.brand, company: b.brand.company }) ?? b.brand.name],
      bookingId: b.id,
      customerId: b.customerId,
    });
    if (r.status === "sent") sent++;
  }
  return sent;
}
