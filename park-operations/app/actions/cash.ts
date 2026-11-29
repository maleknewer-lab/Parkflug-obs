"use server";

// Tageskasse actions. Day closing: admin (any day up to today) and Büro (today only); the expected cash is
// computed on the server from the day's cash collections, the counted amount is typed; a closing is never
// edited (GoBD) — a correction is a new closing. Cash handover to the office: every role, for its own cash.

import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { allowedBrandIds } from "@/lib/booking/auth";
import { allowedDay, closingMath, registerCompanyId } from "@/lib/cash/day";
import { loadRegisters } from "@/lib/cash/server";
import { db } from "@/lib/db";
import { cashScope } from "@/lib/permissions";
import { berlinDateKey } from "@/lib/pricing/dates";
import { formatEuro, parseEuro } from "@/lib/rates/form";
import { requirePath } from "@/lib/session";
import { berlinDayRange } from "@/lib/transfers/day";

const text = (fd: FormData, n: string) => String(fd.get(n) ?? "").trim();

function back(q: Record<string, string>, kind: "saved" | "error", message: string): never {
  revalidatePath("/admin/cash");
  const p = new URLSearchParams({ ...q, [kind]: message });
  redirect(`/admin/cash?${p}`);
}

async function context(fd: FormData) {
  const me = await requirePath("/admin/cash");
  const registers = await loadRegisters(await allowedBrandIds(me.id));
  const register = registers.find((r) => r.key === text(fd, "register")) ?? (registers.length === 1 ? registers[0] : undefined);
  const today = berlinDateKey(new Date());
  const day = allowedDay(cashScope(me.role), text(fd, "day") || null, today);
  const q: Record<string, string> = { ...(register ? { register: register.key } : {}), ...(day !== today ? { day } : {}) };
  if (!register) back(q, "error", "Kasse nicht gefunden");
  return { me, register, day, today, q };
}

export async function closeDayAction(fd: FormData) {
  const { me, register, day, q } = await context(fd);
  if (me.role === "fahrer") back(q, "error", "Nur Büro und Admin schließen die Kasse ab");
  const float = parseEuro(text(fd, "float"));
  const counted = parseEuro(text(fd, "counted"));
  if (float === null || float < 0 || float > 10_000_00) back(q, "error", "Wechselgeld: bitte einen Betrag eingeben");
  if (counted === null || counted < 0 || counted > 1_000_000_00) back(q, "error", "Gezählt: bitte den gezählten Betrag eingeben");
  const note = text(fd, "note").slice(0, 300);

  const range = berlinDayRange(day)!;
  const cash = await db.cashEntry.aggregate({
    _sum: { amountCents: true },
    where: { kind: "PAYMENT", method: "CASH", createdAt: { gte: range.start, lt: range.end }, booking: { brandId: { in: register.brandIds } } },
  });
  const cashCents = cash._sum.amountCents ?? 0;
  const m = closingMath(float, cashCents, counted);
  const [y, mo, d] = day.split("-").map(Number);

  const closing = await db.cashClosing.create({
    data: {
      date: new Date(Date.UTC(y, mo - 1, d)),
      companyId: registerCompanyId(register.key),
      openingFloatCents: float,
      cashCents,
      expectedCents: m.expectedCents,
      countedCents: counted,
      differenceCents: m.differenceCents,
      note: note || null,
      userId: me.id,
    },
  });
  await db.activityLog.create({
    data: {
      userId: me.id,
      entity: "CashClosing",
      entityId: closing.id,
      action: "cash_close",
      changes: {
        day: { from: null, to: day },
        expectedCents: { from: null, to: m.expectedCents },
        countedCents: { from: null, to: counted },
        differenceCents: { from: null, to: m.differenceCents },
      } as unknown as Prisma.InputJsonObject,
    },
  });
  back(q, "saved", `Kasse abgeschlossen · Differenz ${formatEuro(m.differenceCents)} €`);
}

export async function handoverAction(fd: FormData) {
  const { me, register, day, today, q } = await context(fd);
  if (day !== today) back(q, "error", "Übergabe nur für heute");
  const amount = parseEuro(text(fd, "amount"));
  if (amount === null || amount <= 0) back(q, "error", "Bitte den übergebenen Betrag eingeben");

  // Never more than this employee still holds today
  const range = berlinDayRange(today)!;
  const mine = await db.cashEntry.findMany({
    where: {
      userId: me.id,
      method: "CASH",
      createdAt: { gte: range.start, lt: range.end },
      OR: [{ booking: { brandId: { in: register.brandIds } } }, { bookingId: null, companyId: registerCompanyId(register.key) }],
    },
    select: { kind: true, amountCents: true },
  });
  const holding = mine.reduce((s, e) => s + (e.kind === "PAYMENT" ? e.amountCents : -e.amountCents), 0);
  if (amount > holding) back(q, "error", `Mehr als Ihr Bargeld heute (${formatEuro(Math.max(0, holding))} €)`);

  await db.cashEntry.create({
    data: { kind: "HANDOVER", method: "CASH", amountCents: amount, userId: me.id, companyId: registerCompanyId(register.key) },
  });
  back(q, "saved", `${formatEuro(amount)} € an das Büro übergeben`);
}
