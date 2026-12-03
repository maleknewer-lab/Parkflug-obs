// Runs the automatic intake of one channel (Phase 8.2): fetch the portal's changes through its adapter,
// decide per booking with the pure rules (lib/channels/sync.ts) and write them. Every run is a
// ChannelSyncRun row; every booking change is in the booking's history (user = system).
// The API key is read from the environment variable NAMED on the channel; it never enters the database or a log.

import { Prisma } from "@prisma/client";
import { generateUniqueBookingCode } from "@/lib/booking";
import { contactSnapshot } from "@/lib/booking/contact";
import { db } from "@/lib/db";
import { syncBookingInvoice } from "@/lib/invoices/server";
import { sendBookingConfirmation, sendCancellationEmail } from "@/lib/notifications/server";
import { lotDayCounts } from "@/lib/booking/server";
import { overCapacity } from "./conflict";
import { adapterFor, latestPerRef, syncBlocker, type ChannelAdapter } from "./adapters";
import { emptyCounts, nextCursor, planSync, runSummary, type IncomingBooking, type RunCounts, type SyncFields } from "./sync";

const PAGE_LIMIT = 200;
const MAX_DETAILS = 50;

export type SyncOutcome = { ran: boolean; ok: boolean; summary: string; error?: string };

type Detail = { ref: string | null; action: string; reason?: string };

const json = (v: unknown) => v as Prisma.InputJsonValue;

/** Price breakdown of an imported booking: the portal's price, one line, never re-priced. */
function portalBreakdown(channelName: string, priceCents: number): Prisma.InputJsonObject {
  return {
    portalChannel: channelName,
    manualPriceCents: priceCents,
    calculatedTotalCents: null,
    lines: [{ label: `Parken (${channelName})`, quantity: 1, totalCents: priceCents }],
  };
}

async function systemLog(bookingId: string, action: string, changes: Record<string, unknown>) {
  await db.activityLog.create({
    data: { userId: null, bookingId, entity: "Booking", entityId: bookingId, action, changes: json(changes) },
  });
}

/** X-Park bookings are paid at X-Park: we are the seller and issue the customer invoice at once (Fawaz 2026-12-03). */
const invoicesOnImport = (channel: { kind: string; paidToPortal: boolean }) => channel.kind === "XPARK" && channel.paidToPortal;

/**
 * Portal bookings are taken even when the lot is full (the portal already sold them, Fawaz 2026-12-03);
 * the office gets a warning in the booking history and in the run. Returns the warning or null.
 */
async function capacityWarning(bookingId: string): Promise<string | null> {
  const b = await db.booking.findUnique({ where: { id: bookingId }, select: { arrivalAt: true, departureAt: true, rate: { select: { locationId: true } } } });
  if (!b) return null;
  const { capacity, counts } = await lotDayCounts(b.rate.locationId, b.arrivalAt, b.departureAt);
  const over = overCapacity(counts, capacity);
  if (!over) return null;
  const reason = `Parkplatz überbelegt an ${over.days} Tag(en) (max. ${over.peak} von ${capacity})`;
  await systemLog(bookingId, "capacity_warning", { warning: { from: null, to: reason } });
  return reason;
}

/** The office must decide: logged once per portal change in the booking history (shown as a banner on the booking). */
async function logConflict(bookingId: string, reason: string, changedAt: Date | null, channelName: string): Promise<void> {
  const stamp = changedAt?.toISOString() ?? "unknown";
  const seen = await db.activityLog.findFirst({
    where: { bookingId, action: "channel_conflict", changes: { path: ["portalChangedAt", "to"], equals: stamp } },
    select: { id: true },
  });
  if (seen) return;
  await systemLog(bookingId, "channel_conflict", {
    reason: { from: null, to: reason },
    channel: { from: null, to: channelName },
    portalChangedAt: { from: null, to: stamp },
  });
}

type LoadedChannel = NonNullable<Awaited<ReturnType<typeof loadChannel>>>;

function loadChannel(id: string) {
  return db.channel.findUnique({ where: { id }, include: { rateMaps: true, brand: { select: { id: true, name: true } } } });
}

/** Our rate for a delivered product code; a channel with a single mapping uses it when the portal sends no code. */
function rateFor(channel: LoadedChannel, code: string | null): string | null {
  if (code) return channel.rateMaps.find((m) => m.externalCode === code)?.rateId ?? null;
  return channel.rateMaps.length === 1 ? channel.rateMaps[0].rateId : null;
}

async function createBooking(channel: LoadedChannel, inc: IncomingBooking, f: SyncFields): Promise<string> {
  const code = await generateUniqueBookingCode(
    async (c) => (await db.booking.findUnique({ where: { code: c }, select: { id: true } })) !== null,
  );
  const booking = await db.$transaction(async (tx) => {
    // Same e-mail = same customer; an import never overwrites an existing customer (like a website visitor)
    const email = (inc.email ?? "").trim().toLowerCase();
    let customer = email ? await tx.customer.findFirst({ where: { email: { equals: email, mode: "insensitive" } } }) : null;
    if (!customer) {
      customer = await tx.customer.create({
        data: { firstName: inc.firstName.trim() || "-", lastName: inc.lastName.trim(), email, phone: inc.phone },
      });
    }
    return tx.booking.create({
      data: {
        code,
        ...contactSnapshot(customer, { firstName: inc.firstName.trim(), lastName: inc.lastName.trim(), phone: inc.phone }),
        brandId: channel.brandId,
        customerId: customer.id,
        rateId: f.rateId,
        status: "confirmed",
        arrivalAt: f.arrivalAt,
        departureAt: f.departureAt,
        outboundFlight: f.outboundFlight,
        returnFlight: f.returnFlight,
        adults: f.adults,
        kids: f.kids,
        plate: f.plate,
        vehicle: f.vehicle,
        priceCents: f.priceCents,
        priceBreakdown: portalBreakdown(channel.name, f.priceCents),
        paid: channel.paidToPortal,
        paymentMethod: channel.paidToPortal ? "PARTNER" : null,
        customerNote: f.customerNote,
        source: channel.kind === "XPARK" ? "XPARK" : "PARTNER_PORTAL",
        channelId: channel.id,
        externalRef: inc.externalRef,
        commissionCents: f.commissionCents,
      },
    });
  });
  await systemLog(booking.id, "channel_import", {
    channel: { from: null, to: channel.name },
    externalRef: { from: null, to: inc.externalRef },
    priceCents: { from: null, to: f.priceCents },
    commissionCents: { from: null, to: f.commissionCents },
    arrivalAt: { from: null, to: f.arrivalAt.toISOString() },
    departureAt: { from: null, to: f.departureAt.toISOString() },
  });
  if (invoicesOnImport(channel)) await syncBookingInvoice(booking.id, null); // never throws; invoice_failed is logged
  if (channel.sendServiceEmail) await sendBookingConfirmation(booking.id); // never throws; test mode applies
  return booking.id;
}

async function cancelBooking(channel: LoadedChannel, bookingId: string, free: boolean): Promise<boolean> {
  const now = new Date();
  // Atomic claim: only a booking that is not cancelled and whose car is not at the lot yet.
  // Free (refunded by the portal): nothing is owed any more. Late (no refund): the price stays due and paid.
  const claimed = await db.booking.updateMany({
    where: { id: bookingId, status: { not: "cancelled" }, transferStatus: "expected" },
    data: { status: "cancelled", cancelledAt: now, cancelFree: free, ...(free && channel.paidToPortal ? { paid: false } : {}) },
  });
  if (claimed.count === 0) return false;
  await systemLog(bookingId, "channel_cancel", {
    status: { from: "confirmed", to: "cancelled" },
    channel: { from: null, to: channel.name },
    cancelFree: { from: null, to: free },
  });
  // Free: an existing invoice gets its Stornorechnung; late: the invoice stays (like a late staff cancellation)
  const inv = free ? await syncBookingInvoice(bookingId, null, { onlyStorno: true }) : { numbers: [] as string[] };
  if (channel.sendServiceEmail) await sendCancellationEmail(bookingId, { stornoNumbers: inv.numbers });
  return true;
}

/** A late cancellation that the portal refunds afterwards becomes free: unpaid + Stornorechnung. */
async function refundLater(channel: LoadedChannel, bookingId: string): Promise<boolean> {
  const claimed = await db.booking.updateMany({
    where: { id: bookingId, status: "cancelled", cancelFree: false },
    data: { cancelFree: true, ...(channel.paidToPortal ? { paid: false } : {}) },
  });
  if (claimed.count === 0) return false;
  await systemLog(bookingId, "channel_refund", { cancelFree: { from: false, to: true }, channel: { from: null, to: channel.name } });
  await syncBookingInvoice(bookingId, null, { onlyStorno: true });
  return true;
}

/**
 * One pull of one channel. `adapter` / `fetchImpl` can be replaced (tests, local checks).
 * Returns ran=false without a run row when the channel cannot be pulled (blocked) and trigger is "cron".
 */
export async function syncChannel(
  channelId: string,
  opts: { trigger: "cron" | "manual"; adapter?: ChannelAdapter | null; fetchImpl?: typeof fetch; env?: Record<string, string | undefined> } = { trigger: "cron" },
): Promise<SyncOutcome> {
  const channel = await loadChannel(channelId);
  if (!channel) return { ran: false, ok: false, summary: "", error: "Kanal nicht gefunden" };
  const adapter = opts.adapter === undefined ? adapterFor(channel.kind) : opts.adapter;
  const env = opts.env ?? process.env;
  const blocked = syncBlocker(channel, env, adapter);
  if (blocked) {
    if (opts.trigger === "manual") {
      await db.channelSyncRun.create({ data: { channelId, trigger: "manual", finishedAt: new Date(), ok: false, error: blocked } });
    }
    return { ran: false, ok: false, summary: "", error: blocked };
  }

  const run = await db.channelSyncRun.create({ data: { channelId, trigger: opts.trigger } });
  const counts: RunCounts = emptyCounts();
  const details: Detail[] = [];
  const note = (d: Detail) => {
    if (details.length < MAX_DETAILS) details.push(d);
  };

  const fetched = await adapter!.fetchChanges({
    baseUrl: channel.apiBaseUrl!,
    apiKey: env[channel.apiKeyEnv!]!,
    since: channel.syncCursor,
    limit: PAGE_LIMIT,
    fetchImpl: opts.fetchImpl ?? fetch,
  });

  if (!fetched.ok) {
    const now = new Date();
    await db.channelSyncRun.update({ where: { id: run.id }, data: { finishedAt: now, ok: false, httpStatus: fetched.httpStatus, error: fetched.error } });
    await db.channel.update({ where: { id: channelId }, data: { lastSyncAt: now, lastSyncOk: false, lastSyncError: fetched.error } });
    console.warn(`[channel-sync] ${channel.name}: ${fetched.error}`);
    return { ran: true, ok: false, summary: "", error: fetched.error };
  }

  counts.fetched = fetched.items.length;
  const parsed: IncomingBooking[] = [];
  for (const raw of fetched.items) {
    const p = adapter!.parse(raw);
    if (p.ok) parsed.push(p.booking);
    else {
      counts.failed++;
      note({ ref: p.ref, action: "error", reason: p.error });
    }
  }
  const parsedOk = latestPerRef(parsed);
  counts.skipped += parsed.length - parsedOk.length; // older copies of the same booking in this pull

  for (const inc of parsedOk) {
    try {
      const existing = await db.booking.findFirst({
        where: { channelId, externalRef: inc.externalRef },
        select: {
          id: true, status: true, cancelFree: true, transferStatus: true, rateId: true, arrivalAt: true, departureAt: true, priceCents: true,
          commissionCents: true, plate: true, vehicle: true, adults: true, kids: true, outboundFlight: true, returnFlight: true, customerNote: true,
        },
      });
      const plan = planSync(inc, existing, rateFor(channel, inc.productCode), channel.commissionBp);
      if (plan.action === "create") {
        const id = await createBooking(channel, inc, plan.fields);
        counts.created++;
        note({ ref: inc.externalRef, action: "create" });
        const warn = await capacityWarning(id);
        if (warn) note({ ref: inc.externalRef, action: "warning", reason: warn });
      } else if (plan.action === "update" && existing) {
        await db.booking.update({
          where: { id: existing.id },
          data: { ...plan.fields, ...(plan.changes.priceCents ? { priceBreakdown: portalBreakdown(channel.name, plan.fields.priceCents) } : {}) },
        });
        await systemLog(existing.id, "channel_update", plan.changes);
        // A new price → Stornorechnung + new invoice (only where we invoice at import)
        if (plan.changes.priceCents && invoicesOnImport(channel)) await syncBookingInvoice(existing.id, null);
        counts.updated++;
        note({ ref: inc.externalRef, action: "update", reason: Object.keys(plan.changes).join(", ") });
        if (plan.changes.arrivalAt || plan.changes.departureAt || plan.changes.rateId) {
          const warn = await capacityWarning(existing.id);
          if (warn) note({ ref: inc.externalRef, action: "warning", reason: warn });
        }
      } else if (plan.action === "cancel" && existing) {
        if (await cancelBooking(channel, existing.id, plan.free)) {
          counts.cancelled++;
          note({ ref: inc.externalRef, action: "cancel", reason: plan.free ? undefined : "ohne Erstattung" });
        } else counts.skipped++;
      } else if (plan.action === "refund" && existing) {
        if (await refundLater(channel, existing.id)) {
          counts.updated++;
          note({ ref: inc.externalRef, action: "update", reason: "Erstattung" });
        } else counts.skipped++;
      } else if (plan.action === "conflict" && existing) {
        // The office decides (Fawaz 2026-12-03); the run goes on and the cursor moves
        await logConflict(existing.id, plan.reason, inc.changedAt, channel.name);
        counts.skipped++;
        note({ ref: inc.externalRef, action: "conflict", reason: plan.reason });
      } else if (plan.action === "skip") {
        counts.skipped++;
      } else if (plan.action === "error") {
        counts.failed++;
        note({ ref: inc.externalRef, action: "error", reason: plan.reason });
      }
    } catch (e) {
      // A parallel run created the same portal number (unique index): the next run sees it as "unverändert"
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        counts.skipped++;
        continue;
      }
      counts.failed++;
      note({ ref: inc.externalRef, action: "error", reason: "Interner Fehler beim Speichern" });
      console.error(`[channel-sync] ${channel.name} ${inc.externalRef}:`, e);
    }
  }

  const now = new Date();
  const ok = counts.failed === 0;
  const summary = runSummary(counts);
  const cursor = nextCursor(channel.syncCursor, parsedOk, counts.failed > 0);
  await db.channelSyncRun.update({
    where: { id: run.id },
    data: { finishedAt: now, ok, httpStatus: fetched.httpStatus, ...counts, details: json(details), error: ok ? null : `${counts.failed} Fehler` },
  });
  await db.channel.update({
    where: { id: channelId },
    data: { lastSyncAt: now, lastSyncOk: ok, lastSyncError: ok ? null : `${counts.failed} Buchung(en) nicht übernommen`, syncCursor: cursor },
  });
  return { ran: true, ok, summary };
}

/** Cron: pull every active API_PULL channel; old run rows are deleted after 30 days. */
export async function syncAllChannels(now = new Date()) {
  const channels = await db.channel.findMany({ where: { active: true, intake: "API_PULL" }, select: { id: true, name: true } });
  const results: { channel: string; ran: boolean; ok: boolean; summary: string; error?: string }[] = [];
  for (const c of channels) {
    try {
      results.push({ channel: c.name, ...(await syncChannel(c.id, { trigger: "cron" })) });
    } catch (e) {
      console.error(`[channel-sync] ${c.name} failed:`, e);
      results.push({ channel: c.name, ran: true, ok: false, summary: "", error: "Interner Fehler" });
    }
  }
  const purged = await db.channelSyncRun.deleteMany({ where: { startedAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } });
  return { channels: results, purgedRuns: purged.count };
}
