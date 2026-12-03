"use server";

// "Angebote senden" (admin only): coupons (Phase 7.4) and period offers / campaigns (Phase 7.5).
// Fawaz 2026-12-01: coupons are a percentage; the number of uses is an optional, editable limit;
// every period gets its own offer (travel period = arrival dates the code is valid for).
import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { cleanCouponCode, couponCode, fillOffer, type Audience } from "@/lib/marketing";
import { audienceFor, offerValues } from "@/lib/marketing-server";
import { SEND_RESULT_TEXT, sendOfferEmail } from "@/lib/notifications/server";
import { berlinDayEnd, berlinLocalToDate } from "@/lib/pricing";
import { parseDateInput, parseIntIn } from "@/lib/rates/form";
import { requireRole } from "@/lib/session";

const PAGE = "/admin/marketing";
const text = (fd: FormData, n: string) => String(fd.get(n) ?? "").trim();

function back(fd: FormData, kind: "saved" | "error", msg: string): never {
  revalidatePath(PAGE);
  const b = text(fd, "returnBrand");
  redirect(`${PAGE}?${/^[a-z0-9]{10,40}$/i.test(b) ? `brand=${b}&` : ""}${kind}=${encodeURIComponent(msg)}`);
}

async function log(userId: string, entity: string, entityId: string, action: string, changes: Record<string, unknown>) {
  await db.activityLog.create({ data: { userId, entity, entityId, action, changes: changes as Prisma.InputJsonObject } });
}

/** "YYYY-MM-DD" → the end of that day in Berlin (a code "valid until 31.08." works the whole 31st, up to 23:59:59.999). */
const endOfDay = (key: string) => (parseDateInput(key) ? berlinDayEnd(key) : null);
const startOfDay = (key: string) => (parseDateInput(key) ? berlinLocalToDate(`${key}T00:00`) : null);

type CouponFields = {
  value: number;
  validFrom: Date | null;
  validUntil: Date | null;
  arrivalFrom: Date | null;
  arrivalTo: Date | null;
  maxUses: number | null;
};

/** Shared fields of the coupon and campaign forms, or a German error. */
function couponFields(fd: FormData): CouponFields | string {
  const value = parseIntIn(text(fd, "pct").replace("%", ""), 1, 100);
  if (value === null) return "Rabatt: ganze Zahl 1–100 %";
  const opt = (name: string, f: (k: string) => Date | null, label: string): Date | null | string => {
    const v = text(fd, name);
    if (v === "") return null;
    return f(v) ?? `${label}: ungültiges Datum`;
  };
  const validFrom = opt("validFrom", startOfDay, "Gültig ab");
  const validUntil = opt("validUntil", endOfDay, "Buchbar bis");
  const arrivalFrom = opt("arrivalFrom", parseDateInput, "Reisezeitraum von");
  const arrivalTo = opt("arrivalTo", parseDateInput, "Reisezeitraum bis");
  for (const v of [validFrom, validUntil, arrivalFrom, arrivalTo]) if (typeof v === "string") return v;
  const maxText = text(fd, "maxUses");
  const maxUses = maxText === "" ? null : parseIntIn(maxText, 1, 100_000);
  if (maxUses === null && maxText !== "") return "Max. Einlösungen: Zahl ab 1 oder leer (unbegrenzt)";
  const f = { value, validFrom, validUntil, arrivalFrom, arrivalTo, maxUses } as CouponFields;
  if (f.validFrom && f.validUntil && f.validUntil < f.validFrom) return "„Buchbar bis“ liegt vor „Gültig ab“";
  if (f.arrivalFrom && f.arrivalTo && f.arrivalTo < f.arrivalFrom) return "Reisezeitraum: „bis“ liegt vor „von“";
  return f;
}

async function brandOrNull(id: string) {
  return id ? db.brand.findUnique({ where: { id }, include: { company: true } }) : null;
}

// ───────── Coupons (7.4) ─────────
export async function saveCouponAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const f = couponFields(fd);
  if (typeof f === "string") back(fd, "error", f);
  const brandId = text(fd, "brandId") || null;
  if (brandId && !(await brandOrNull(brandId))) back(fd, "error", "Marke nicht gefunden");
  const active = fd.get("active") === "on";

  if (id) {
    const old = await db.coupon.findUnique({ where: { id } });
    if (!old) back(fd, "error", "Gutschein nicht gefunden");
    const next = { ...f, brandId, active, kind: "PERCENT" as const };
    await db.coupon.update({ where: { id }, data: next });
    await log(me.id, "Coupon", id, "update", { before: JSON.parse(JSON.stringify(old)), after: JSON.parse(JSON.stringify(next)) });
    back(fd, "saved", `Gutschein ${old.code} gespeichert`);
  }
  const code = cleanCouponCode(text(fd, "code"));
  if (!code) back(fd, "error", "Code: 3–30 Zeichen, Buchstaben, Ziffern oder „-“");
  if (await db.coupon.findUnique({ where: { code } })) back(fd, "error", `Code ${code} gibt es schon`);
  const c = await db.coupon.create({ data: { ...f, code, brandId, active: true, kind: "PERCENT" } });
  await log(me.id, "Coupon", c.id, "create", { code, value: f.value, maxUses: f.maxUses });
  back(fd, "saved", `Gutschein ${code} angelegt`);
}

// ───────── Campaigns / period offers (7.5) ─────────
function campaignInput(fd: FormData) {
  const audience = (["all", "returning", "inactive"].includes(text(fd, "audience")) ? text(fd, "audience") : "all") as Audience;
  const inactiveMonths = parseIntIn(text(fd, "inactiveMonths") || "6", 1, 60) ?? 6;
  return { audience, inactiveMonths, name: text(fd, "name"), subject: text(fd, "subject"), body: String(fd.get("body") ?? "").replace(/\r\n/g, "\n").trim() };
}

export async function campaignAction(fd: FormData) {
  const me = await requireRole("admin");
  const brand = await brandOrNull(text(fd, "brandId"));
  if (!brand) back(fd, "error", "Marke wählen");
  const f = couponFields(fd);
  if (typeof f === "string") back(fd, "error", f);
  const c = campaignInput(fd);
  if (c.name.length < 2 || c.name.length > 40) back(fd, "error", "Name der Aktion: 2–40 Zeichen (z. B. Sommer 2027)");
  if (c.subject.length < 3 || c.subject.length > 120) back(fd, "error", "Betreff: 3–120 Zeichen");
  if (c.body.length < 20 || c.body.length > 3000) back(fd, "error", "Text: 20–3000 Zeichen");
  if (!c.body.includes("{code}")) back(fd, "error", "Der Text muss den Platzhalter {code} enthalten");

  if (text(fd, "intent") === "test") {
    const user = await db.user.findUnique({ where: { id: me.id }, select: { email: true, name: true } });
    const v = offerValues({ code: "BEISPIEL-CODE", ...f }, brand.name, user?.name.split(" ")[0] ?? "Test");
    const r = await sendOfferEmail({ brand, to: user?.email ?? "", subject: `[Test] ${fillOffer(c.subject, v)}`, body: fillOffer(c.body, v), customerId: null, campaignId: null, userId: me.id, test: true });
    back(fd, r.status === "sent" ? "saved" : "error", SEND_RESULT_TEXT(r, `Test-E-Mail an ${user?.email}`));
  }

  if (fd.get("confirm") !== "on") back(fd, "error", "Bitte bestätigen, dass Text und Empfänger geprüft sind");
  const aud = await audienceFor(brand.id, c.audience, c.inactiveMonths, new Date());
  if (aud.recipients.length === 0) back(fd, "error", "Keine Empfänger für diese Auswahl");
  let code = couponCode(c.name, f.value);
  for (let i = 0; i < 5 && (await db.coupon.findUnique({ where: { code } })); i++) code = couponCode(c.name, f.value);
  const coupon = await db.coupon.create({ data: { ...f, code, brandId: brand.id, kind: "PERCENT", active: true, source: c.name } });
  const campaign = await db.campaign.create({
    data: {
      brandId: brand.id,
      name: c.name,
      couponId: coupon.id,
      audience: c.audience,
      inactiveMonths: c.audience === "inactive" ? c.inactiveMonths : null,
      subject: c.subject,
      body: c.body,
      recipients: aud.recipients.length,
      createdById: me.id,
    },
  });
  await log(me.id, "Campaign", campaign.id, "create", { name: c.name, code, value: f.value, audience: c.audience, recipients: aud.recipients.length });
  back(fd, "saved", `Aktion „${c.name}“ angelegt: Code ${code}, ${aud.recipients.length} E-Mails werden in den nächsten Minuten verschickt`);
}

export async function stopCampaignAction(fd: FormData) {
  const me = await requireRole("admin");
  const id = text(fd, "id");
  const c = await db.campaign.findUnique({ where: { id } });
  if (!c || !["queued", "sending"].includes(c.status)) back(fd, "error", "Aktion läuft nicht");
  await db.campaign.update({ where: { id }, data: { status: "cancelled", finishedAt: new Date() } });
  await log(me.id, "Campaign", id, "stop", { status: { from: c.status, to: "cancelled" } });
  back(fd, "saved", `Versand von „${c.name}“ gestoppt (der Code bleibt gültig)`);
}
