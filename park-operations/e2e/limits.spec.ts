import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { brandSlug, isLocal, otherBrandSlug } from "./env";
import { acceptTerms, bookedCode, berlinDate, chooseCash, cents, fillCustomer, openBookingPage, submitBooking, testPerson, totalText, waitForQuote } from "./helpers";

// Test plan P3 3.3 + 3.4: what the booking page refuses (blocked day, full lot, lead time, length, counts)
// and every coupon case. The set-up writes TEST rows straight into the database, so this file runs
// LOCALLY only (never against staging); everything it creates is removed or restored afterwards.
test.skip(!isLocal() || !process.env.DATABASE_URL, "local database needed for the set-up");
test.describe.configure({ mode: "serial" });

const db = new PrismaClient();
const tag = `L${Date.now().toString(36).toUpperCase()}`;
let brandId = "";
let otherBrandId = "";
const restoreCapacity: { id: string; capacity: number }[] = [];
let customerId = "";

const warn = (page: Page) => page.locator(".pub-banner.warn").first();

/** Opens the booking page with dates; waits for the server's answer (a total, or a warning). */
async function openDates(page: Page, arr: number, dep: number, time = "10:00") {
  await page.goto(`/book/${brandSlug}?arr=${berlinDate(arr)}&arrTime=${time}&dep=${berlinDate(dep)}&depTime=12:00`);
  await expect(page.locator("form.pub-bk")).toBeVisible();
  await expect(page.locator(".pub-sum-card .pub-stot, .pub-banner.warn").first()).toBeVisible();
}
const dayKey = (n: number) => berlinDate(n);
const dateCol = (n: number) => new Date(`${dayKey(n)}T00:00:00Z`);
const code9 = () => (tag.replace(/[^A-Z]/g, "X").slice(-5).padEnd(5, "X") + String(Math.floor(1000 + Math.random() * 9000))).slice(0, 9);

async function publicLots() {
  const rates = await db.rate.findMany({
    where: { brandId, active: true, publicVisible: true, NOT: { name: { startsWith: "[PLACEHOLDER]" } } },
    select: { id: true, locationId: true },
  });
  return rates;
}

test.beforeAll(async () => {
  const brand = await db.brand.findUniqueOrThrow({ where: { slug: brandSlug }, select: { id: true } });
  brandId = brand.id;
  otherBrandId = (await db.brand.findUniqueOrThrow({ where: { slug: otherBrandSlug }, select: { id: true } })).id;
  customerId = (await db.customer.create({ data: { firstName: "Limit", lastName: `TEST-${tag}`, email: `${tag.toLowerCase()}@example.test` } })).id;
});

async function restoreLots() {
  for (const r of restoreCapacity.splice(0)) await db.location.update({ where: { id: r.id }, data: { capacity: r.capacity } });
}

test.afterAll(async () => {
  await db.blockedPeriod.deleteMany({ where: { reason: { startsWith: `TEST ${tag}` } } });
  await db.booking.deleteMany({ where: { customerId } });
  await db.extra.updateMany({ where: { name: { startsWith: `TEST ${tag}` } }, data: { active: false } });
  await db.coupon.deleteMany({ where: { code: { startsWith: tag } } });
  await restoreLots();
  await db.customer.deleteMany({ where: { id: customerId } });
  await db.$disconnect();
});

test.describe("3.3 booking page refuses what the rules forbid", () => {
  test("blocked day: no arrival and no pickup on it, parking over it is fine", async ({ page }) => {
    await db.blockedPeriod.create({ data: { brandId, startDate: dateCol(40), endDate: dateCol(40), reason: `TEST ${tag} Wartung` } });
    await openDates(page, 40, 43);
    await expect(warn(page)).toContainText(/Anreise .* nicht möglich/);
    await openDates(page, 37, 40);
    await expect(warn(page)).toContainText(/Rückkehr .* nicht möglich/);
    await openDates(page, 39, 41);
    await expect(page.locator(".pub-banner.warn")).toHaveCount(0);
  });

  test("full lot: online booking refused (also on submit), a free period still works", async ({ page }) => {
    const rates = await publicLots();
    test.skip(rates.length === 0, "brand has no public rates");
    for (const locId of new Set(rates.map((r) => r.locationId))) {
      const loc = await db.location.findUniqueOrThrow({ where: { id: locId }, select: { capacity: true } });
      restoreCapacity.push({ id: locId, capacity: loc.capacity });
      await db.location.update({ where: { id: locId }, data: { capacity: 1 } });
      const rate = rates.find((r) => r.locationId === locId)!;
      await db.booking.create({
        data: {
          code: code9(), brandId, customerId, rateId: rate.id, status: "confirmed", plate: "D TE 1", priceCents: 1000,
          arrivalAt: new Date(`${dayKey(50)}T09:00:00Z`), departureAt: new Date(`${dayKey(52)}T09:00:00Z`),
        },
      });
    }
    await openDates(page, 51, 53);
    await expect(warn(page)).toContainText(/ausgebucht/);
    // The server refuses it on submit too (the page is not trusted)
    await fillCustomer(page, testPerson("full"));
    await chooseCash(page);
    await acceptTerms(page);
    await submitBooking(page);
    await expect(page.locator(".pub-error")).toContainText(/ausgebucht/);
    expect(page.url()).not.toMatch(/\/booked\//);
    await openDates(page, 54, 56);
    await expect(page.locator(".pub-banner.warn")).toHaveCount(0);
    await restoreLots(); // later tests book normally
  });

  test("S6: two visitors book the last space at the same moment → exactly one booking", async ({ browser }) => {
    const rates = await publicLots();
    test.skip(rates.length === 0, "brand has no public rates");
    for (const locId of new Set(rates.map((r) => r.locationId))) {
      const loc = await db.location.findUniqueOrThrow({ where: { id: locId }, select: { capacity: true } });
      restoreCapacity.push({ id: locId, capacity: loc.capacity });
      await db.location.update({ where: { id: locId }, data: { capacity: 1 } });
    }
    const pages = await Promise.all([1, 2].map(async () => (await browser.newContext()).newPage()));
    const people = pages.map((_, i) => testPerson(`race${i}`));
    for (const [i, page] of pages.entries()) {
      await openDates(page, 90, 92);
      await fillCustomer(page, people[i]);
      await chooseCash(page);
      await acceptTerms(page);
    }
    await Promise.all(pages.map((page) => submitBooking(page)));
    const outcome = await Promise.all(
      pages.map((page) =>
        Promise.race([
          page.waitForURL(/\/booked\//).then(() => "booked"),
          page.locator(".pub-error").waitFor().then(() => "refused"),
        ]),
      ),
    );
    expect(outcome.sort()).toEqual(["booked", "refused"]);
    await expect(pages[outcome.indexOf("refused")].locator(".pub-error")).toContainText(/ausgebucht/);
    const saved = await db.booking.count({ where: { customer: { email: { in: people.map((p) => p.email) } } } });
    expect(saved).toBe(1);
    await db.booking.deleteMany({ where: { customer: { email: { in: people.map((p) => p.email) } } } });
    await restoreLots();
    for (const page of pages) await page.context().close();
  });

  test("lead time: arrival in under 2 hours is refused online", async ({ page }) => {
    // next quarter hour at least 45 min from now (Berlin wall clock; the form has 15-minute steps)
    const at = new Date(Math.ceil((Date.now() + 45 * 60_000) / 900_000) * 900_000);
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(at).map((p) => [p.type, p.value]),
    );
    const arr = `${parts.year}-${parts.month}-${parts.day}`;
    await page.goto(`/book/${brandSlug}?arr=${arr}&arrTime=${parts.hour}:${parts.minute}&dep=${dayKey(5)}&depTime=12:00`);
    await expect(warn(page)).toContainText(/frühestens 2 Std/);
  });

  test("booking length: 365 days are fine, 366 are refused", async ({ page }) => {
    await openDates(page, 60, 60 + 364); // after the full-lot days of the test above
    await expect(page.locator(".pub-banner.warn")).toHaveCount(0);
    await openDates(page, 60, 60 + 365);
    await expect(warn(page)).toContainText(/höchstens 365 Tage/);
  });

  test("forged count (21 adults) is refused by the server", async ({ page }) => {
    await openBookingPage(page);
    await fillCustomer(page, testPerson("cnt"));
    await chooseCash(page);
    await acceptTerms(page);
    await page.locator("form.pub-bk").evaluate((form) => {
      const sel = form.querySelector('select[name="adults"]') as HTMLSelectElement;
      sel.removeAttribute("name");
      const i = document.createElement("input");
      i.type = "hidden"; i.name = "adults"; i.value = "21";
      form.appendChild(i);
    });
    await submitBooking(page);
    await expect(page.locator(".pub-error")).toContainText(/Erwachsene/);
    expect(page.url()).not.toMatch(/\/booked\//);
  });

  test("forged extra quantity (10) is refused by the server", async ({ page }) => {
    // own TEST extra (extras are never deleted in the app: it is switched off again afterwards)
    const extra = await db.extra.create({ data: { brandId, name: `TEST ${tag} Wäsche`, priceCents: 500 }, select: { id: true } });
    await openBookingPage(page);
    await fillCustomer(page, testPerson("ext"));
    await chooseCash(page);
    await acceptTerms(page);
    await page.locator("form.pub-bk").evaluate((form, id) => {
      form.querySelectorAll(`input[name="extra_${id}"]`).forEach((el) => el.remove());
      const i = document.createElement("input");
      i.type = "hidden"; i.name = `extra_${id}`; i.value = "10";
      form.appendChild(i);
    }, extra!.id);
    await submitBooking(page);
    await expect(page.locator(".pub-error")).toContainText(/Extra-Menge/);
    expect(page.url()).not.toMatch(/\/booked\//);
    await db.extra.update({ where: { id: extra.id }, data: { active: false } });
  });
});

test.describe("3.4 coupons: a wrong code shows why, the price stays, booking still works", () => {
  const yesterday = () => new Date(Date.now() - 86_400_000);
  const cases: { suffix: string; data: Record<string, unknown>; why: RegExp }[] = [
    { suffix: "OUT", data: { arrivalFrom: dateCol(200), arrivalTo: dateCol(210) }, why: /Anreisedatum|Reisezeitraum|Zeitraum/i },
    { suffix: "EXP", data: { validUntil: yesterday() }, why: /abgelaufen|nicht gültig|ungültig|nicht aktiv/i },
    { suffix: "OFF", data: { active: false }, why: /abgelaufen|nicht gültig|ungültig|nicht aktiv/i },
    { suffix: "BRD", data: { brandId: "OTHER" }, why: /nicht für diese Marke/ },
    { suffix: "USED", data: { maxUses: 1 }, why: /so oft eingelöst/ },
  ];

  test.beforeAll(async () => {
    for (const c of cases) {
      const data = { ...c.data } as Record<string, unknown>;
      if (data.brandId === "OTHER") data.brandId = otherBrandId;
      const coupon = await db.coupon.create({ data: { code: `${tag}${c.suffix}`, kind: "PERCENT", value: 10, ...data } });
      if (c.suffix === "USED") {
        const rate = await db.rate.findFirstOrThrow({ where: { brandId }, select: { id: true } });
        await db.booking.create({
          data: {
            code: code9(), brandId, customerId, rateId: rate.id, status: "confirmed", plate: "D TE 2", priceCents: 900, couponId: coupon.id,
            arrivalAt: new Date(`${dayKey(80)}T09:00:00Z`), departureAt: new Date(`${dayKey(82)}T09:00:00Z`),
          },
        });
      }
    }
    await db.coupon.create({ data: { code: `${tag}OK`, kind: "PERCENT", value: 10, brandId, arrivalFrom: dateCol(0), arrivalTo: dateCol(60) } });
  });

  async function redeem(page: Page, code: string) {
    await page.locator("#coupon-input").fill(code);
    await page.locator(".pub-coupon button").click();
  }

  for (const c of cases) {
    test(`refused: ${c.suffix}`, async ({ page }) => {
      await openBookingPage(page);
      const before = await totalText(page);
      await redeem(page, `${tag}${c.suffix}`);
      await expect(page.locator(".pub-coupon-err")).toContainText(c.why);
      await waitForQuote(page);
      expect(await totalText(page)).toBe(before);
    });
  }

  test("unknown code: reason shown, booking without the coupon still goes through", async ({ page }) => {
    await openBookingPage(page);
    const before = await totalText(page);
    await redeem(page, `${tag}NOPE`);
    await expect(page.locator(".pub-coupon-err")).toContainText(/unbekannt/);
    await fillCustomer(page, testPerson("cpn"));
    await chooseCash(page);
    await acceptTerms(page);
    await submitBooking(page);
    const code = await bookedCode(page);
    await expect(page.locator("main")).toContainText(code);
    await expect(page.locator("main")).toContainText(before);
  });

  test("valid 10 % code lowers the total by 10 % and is stored on the booking", async ({ page }) => {
    await openBookingPage(page);
    const before = cents(await totalText(page));
    await redeem(page, `${tag}ok`); // typed in lower case: the page upper-cases it
    await expect(page.locator(".pub-coupon-ok")).toBeVisible();
    await expect.poll(async () => cents(await totalText(page))).toBe(Math.round(before * 0.9));
    const p = testPerson("ok");
    await fillCustomer(page, p);
    await chooseCash(page);
    await acceptTerms(page);
    await submitBooking(page);
    const code = await bookedCode(page);
    const b = await db.booking.findUniqueOrThrow({ where: { code }, select: { priceCents: true, coupon: { select: { code: true } } } });
    expect(b.coupon?.code).toBe(`${tag}OK`);
    expect(b.priceCents).toBe(Math.round(before * 0.9));
  });
});
