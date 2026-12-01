// Server side of "Angebote senden" (Phase 7.5): audience from the database, sending in batches.
// Rules (who may get advertising) are pure in lib/marketing.ts.
import { db } from "@/lib/db";
import { eligible, fillOffer, periodText, type Audience } from "@/lib/marketing";
import { sendOfferEmail } from "@/lib/notifications/server";
import { dateColumnKey } from "@/lib/pricing";

export type AudienceResult = {
  recipients: { id: string; email: string; firstName: string }[];
  total: number;
  optOut: number;
  noNotice: number;
  notInAudience: number;
};

/** Customers of the brand and who of them may receive this campaign's e-mail. */
export async function audienceFor(brandId: string, audience: Audience, inactiveMonths: number, now: Date): Promise<AudienceResult> {
  const rows = await db.customer.findMany({
    where: { bookings: { some: { brandId } } },
    select: {
      id: true,
      email: true,
      firstName: true,
      emailOptOutAt: true,
      bookings: { where: { brandId }, select: { status: true, source: true, termsAcceptedAt: true, createdAt: true } },
    },
    take: 50_000,
  });
  const out: AudienceResult = { recipients: [], total: rows.length, optOut: 0, noNotice: 0, notInAudience: 0 };
  for (const c of rows) {
    const live = c.bookings.filter((b) => b.status !== "cancelled");
    const e = eligible(
      {
        emailOptOutAt: c.emailOptOutAt,
        websiteConsent: c.bookings.some((b) => b.source === "WEBSITE" && b.termsAcceptedAt),
        bookings: live.length,
        lastBookingAt: c.bookings.reduce<Date | null>((m, b) => (!m || b.createdAt > m ? b.createdAt : m), null),
      },
      audience,
      inactiveMonths,
      now,
    );
    if (e.ok) out.recipients.push({ id: c.id, email: c.email, firstName: c.firstName });
    else if (e.reason === "opt_out") out.optOut++;
    else if (e.reason === "no_notice") out.noNotice++;
    else out.notInAudience++;
  }
  return out;
}

export function offerValues(
  coupon: { code: string; value: number; validUntil: Date | null; arrivalFrom: Date | null; arrivalTo: Date | null },
  brandName: string,
  firstName: string,
) {
  return {
    vorname: firstName,
    rabatt: coupon.value,
    code: coupon.code,
    gueltig: coupon.validUntil ? new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(coupon.validUntil) : "auf Weiteres",
    zeitraum: periodText(coupon.arrivalFrom ? dateColumnKey(coupon.arrivalFrom) : null, coupon.arrivalTo ? dateColumnKey(coupon.arrivalTo) : null),
    marke: brandName,
  };
}

/**
 * Called by the notifications cron: sends up to `limit` e-mails of queued/sending campaigns. The audience
 * is evaluated again at sending time (a customer who unsubscribed in between is skipped); a customer gets
 * each campaign at most once (Message.campaignId). Brand test mode applies like every customer e-mail.
 */
export async function sendCampaignBatches(now = new Date(), limit = 40): Promise<number> {
  const campaigns = await db.campaign.findMany({
    where: { status: { in: ["queued", "sending"] } },
    include: { coupon: true, brand: { include: { company: true } } },
    orderBy: { createdAt: "asc" },
    take: 5,
  });
  let sent = 0;
  for (const c of campaigns) {
    if (sent >= limit) break;
    const aud = await audienceFor(c.brandId, c.audience as Audience, c.inactiveMonths ?? 6, now);
    const done = new Set(
      (await db.message.findMany({ where: { campaignId: c.id, kind: "campaign" }, select: { customerId: true } })).map((m) => m.customerId),
    );
    const todo = aud.recipients.filter((r) => !done.has(r.id));
    if (c.status === "queued") await db.campaign.update({ where: { id: c.id }, data: { status: "sending" } });
    const batch = todo.slice(0, limit - sent);
    for (const r of batch) {
      const v = offerValues(c.coupon, c.brand.name, r.firstName);
      await sendOfferEmail({ brand: c.brand, to: r.email, subject: fillOffer(c.subject, v), body: fillOffer(c.body, v), customerId: r.id, campaignId: c.id });
      sent++;
    }
    if (batch.length === todo.length) await db.campaign.update({ where: { id: c.id }, data: { status: "done", finishedAt: new Date() } });
  }
  return sent;
}
