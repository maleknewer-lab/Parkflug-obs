// Database loaders for channels (Phase 8). Brand access of the user applies.
import { db } from "@/lib/db";
import { monthRange } from "@/lib/invoices/list";
import { summarizeStatement } from "./index";

/** One channel's bookings by arrival month (Berlin) → statement with gross / commission / net. */
export async function loadStatement(channelId: string, month: string, allowed: string[] | "all") {
  const channel = await db.channel.findUnique({
    where: { id: channelId },
    include: { brand: { select: { id: true, name: true } } },
  });
  if (!channel || (allowed !== "all" && !allowed.includes(channel.brandId))) return null;
  const { start, end } = monthRange(month);
  const bookings = await db.booking.findMany({
    where: { channelId, arrivalAt: { gte: start, lt: end } },
    orderBy: { arrivalAt: "asc" },
    select: {
      id: true, code: true, externalRef: true, status: true, arrivalAt: true, departureAt: true, plate: true,
      priceCents: true, commissionCents: true, contactFirstName: true, contactLastName: true,
      customer: { select: { firstName: true, lastName: true } },
    },
  });
  const ids = new Map(bookings.map((b) => [b.code, b.id]));
  const statement = summarizeStatement(
    bookings.map((b) => ({
      code: b.code,
      externalRef: b.externalRef,
      status: b.status,
      arrivalAt: b.arrivalAt,
      departureAt: b.departureAt,
      plate: b.plate,
      priceCents: b.priceCents,
      commissionCents: b.commissionCents,
      customerName: `${b.contactFirstName ?? b.customer.firstName} ${b.contactLastName ?? b.customer.lastName}`,
    })),
  );
  return { channel, statement, bookingId: (code: string) => ids.get(code) ?? null };
}
