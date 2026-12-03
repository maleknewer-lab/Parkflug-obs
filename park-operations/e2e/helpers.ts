import { expect, type Page } from "@playwright/test";
import { brandSlug, login, type Role } from "./env";

// Fake test person (CLAUDE.md rule 3): e-mail @example.test, last name starting with TEST.
export function testPerson(tag = "") {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${tag}`;
  return {
    firstName: "E2E",
    lastName: `TEST-${id}`,
    email: `e2e-${id}@example.test`,
    phone: `+49170${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`,
    plate: "D-XP 123",
  };
}

// Berlin calendar date `days` from today as YYYY-MM-DD (the booking form uses Berlin wall-clock time).
export function berlinDate(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(d);
}

export async function openBookingPage(page: Page, opts: { arr?: number; dep?: number; slug?: string } = {}) {
  const arr = berlinDate(opts.arr ?? 10);
  const dep = berlinDate(opts.dep ?? 17);
  await page.goto(`/book/${opts.slug ?? brandSlug}?arr=${arr}&arrTime=10:00&dep=${dep}&depTime=12:00`);
  await expect(page.locator("form.pub-bk")).toBeVisible();
  await waitForQuote(page);
}

// The live price is calculated on the server; wait until the summary shows a total.
export async function waitForQuote(page: Page) {
  await expect(page.locator(".pub-sum-card .pub-stot")).toBeVisible();
}

export async function totalText(page: Page): Promise<string> {
  return (await page.locator(".pub-sum-card .pub-stot span").last().innerText()).trim();
}

export async function fillCustomer(page: Page, p: ReturnType<typeof testPerson>) {
  const form = page.locator("form.pub-bk");
  await form.locator('input[name="firstName"]').fill(p.firstName);
  await form.locator('input[name="lastName"]').fill(p.lastName);
  await form.locator('input[name="email"]').fill(p.email);
  await form.locator('input[name="phone"]').fill(p.phone);
  await form.locator('input[name="plate"]').fill(p.plate);
}

export async function chooseCash(page: Page) {
  const cash = page.locator('input[name="payment"][value="CASH"]');
  await expect(cash, "Bar vor Ort must be switched on for this brand").toHaveCount(1);
  await cash.check();
}

export async function acceptTerms(page: Page) {
  await page.locator('input[name="termsAccepted"]').check();
}

export async function submitBooking(page: Page) {
  await page.locator("section").getByRole("button", { name: /buchen|Zur Zahlung/i }).click();
}

// Booking code from the confirmation URL /book/<slug>/booked/<CODE>
export async function bookedCode(page: Page): Promise<string> {
  await page.waitForURL(/\/book\/[^/]+\/(booked|pay)\/[A-Z0-9]{9}/);
  return page.url().match(/\/(booked|pay)\/([A-Z0-9]{9})/)![2];
}

export async function loginAs(page: Page, role: Role) {
  const creds = login(role);
  if (!creds) throw new Error(`No login for role ${role}: set E2E_${role.toUpperCase()}_EMAIL / _PASSWORD`);
  await page.goto("/login");
  await page.locator("#lgMail").fill(creds.email);
  await page.locator("#lgPw").fill(creds.password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

export const hasLogin = (role: Role) => login(role) !== null;

// Booking codes the admin list shows for a search word (admin login needed, opens a new page).
export async function adminBookingCodes(page: Page, search: string): Promise<string[]> {
  await page.goto(`/admin/bookings?q=${encodeURIComponent(search)}`);
  await expect(page.locator("table.ui-tbl")).toBeVisible();
  return page.locator("table.ui-tbl a.ui-code").allInnerTexts();
}

// Berlin wall-clock "YYYY-MM-DDTHH:mm" `days` from today at `time` (for datetime-local fields of the admin).
export const berlinDateTime = (days: number, time = "10:00") => `${berlinDate(days)}T${time}`;

// Draws a short line on the signature canvas (mouse = finger on the phone).
export async function sign(page: Page) {
  const pad = page.locator("canvas.sig").first();
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + 20 + i * 25, box.y + box.height / 2 + (i % 2 ? 15 : -15));
  await page.mouse.up();
  await expect(page.locator('input[name="signature"]')).not.toHaveValue("");
}

// Euro text "1.234,50 €" / "€1,234.50" → cents
export function cents(text: string): number {
  const t = text.replace(/[^\d,.-]/g, "");
  const de = /,\d{2}$/.test(t);
  const n = de ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  return Math.round(Number(n) * 100);
}
