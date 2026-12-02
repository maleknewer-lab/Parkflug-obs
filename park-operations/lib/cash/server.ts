// Loads one day of one register (company) for the Tageskasse. Brand access of the user applies.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { NO_COMPANY, registerCompanyId, type RegisterKey } from "./day";

/** Registers the user can see: companies of the allowed brands, plus "none" for brands without one. */
export async function loadRegisters(allowed: string[] | "all") {
  const brands = await db.brand.findMany({
    where: allowed === "all" ? {} : { id: { in: allowed } },
    select: { id: true, name: true, openingFloatCents: true, company: { select: { id: true, name: true } } },
    orderBy: { name: "asc" },
  });
  const map = new Map<RegisterKey, { key: RegisterKey; name: string; brandIds: string[]; openingFloatCents: number }>();
  for (const b of brands) {
    const key = b.company?.id ?? NO_COMPANY;
    const r = map.get(key) ?? { key, name: b.company?.name ?? "Ohne Firma", brandIds: [], openingFloatCents: b.openingFloatCents };
    r.brandIds.push(b.id);
    map.set(key, r);
  }
  return [...map.values()];
}

export async function loadCashDay(
  register: { key: RegisterKey; brandIds: string[] },
  day: { start: Date; end: Date },
  onlyUserId: string | null,
) {
  const companyId = registerCompanyId(register.key);
  const inBrands: Prisma.BookingWhereInput = { brandId: { in: register.brandIds } };
  const [entries, online, partner, closings] = await Promise.all([
    db.cashEntry.findMany({
      where: {
        createdAt: { gte: day.start, lt: day.end },
        ...(onlyUserId ? { userId: onlyUserId } : {}),
        // payments belong to the booking's brand; handovers carry the register directly
        OR: [{ booking: inBrands }, { bookingId: null, companyId }],
      },
      include: {
        user: { select: { name: true } },
        booking: { select: { id: true, code: true, customer: { select: { firstName: true, lastName: true } } } },
      },
      orderBy: { createdAt: "asc" },
    }),
    onlyUserId
      ? Promise.resolve([])
      : db.payment.findMany({
          where: { method: "ONLINE", status: { in: ["PAID", "REFUNDED"] }, paidAt: { gte: day.start, lt: day.end }, booking: inBrands },
          include: { booking: { select: { id: true, code: true, customer: { select: { firstName: true, lastName: true } } } } },
          orderBy: { paidAt: "asc" },
        }),
    onlyUserId
      ? Promise.resolve([])
      : db.booking.findMany({
          where: {
            ...inBrands,
            status: "confirmed",
            arrivalAt: { gte: day.start, lt: day.end },
            OR: [{ source: { in: ["PARTNER_PORTAL", "XPARK"] } }, { paymentMethod: "PARTNER" }],
          },
          select: { id: true, code: true, arrivalAt: true, source: true, channel: { select: { name: true } }, priceCents: true, commissionCents: true, externalRef: true, customer: { select: { firstName: true, lastName: true } } },
          orderBy: { arrivalAt: "asc" },
        }),
    onlyUserId
      ? Promise.resolve([])
      : db.cashClosing.findMany({
          where: { companyId },
          include: { user: { select: { name: true } } },
          orderBy: { createdAt: "desc" },
          take: 10,
        }),
  ]);
  return { entries, online, partner, closings };
}
