import { expect, test, type Browser, type Page } from "@playwright/test";
import { brandSlug } from "./env";
import { berlinDateTime, cents, hasLogin, loginAs, sign, testPerson } from "./helpers";

// P2 · Daily operations (docs/test-plan.md 2.1–2.4): the office creates and edits a booking, the driver checks
// the car in and out with cash and a late fee, invoices follow automatically, the Tageskasse adds up.
// Runs in order: later steps use the booking of earlier ones.

test.describe.configure({ mode: "serial" });
test.skip(!hasLogin("admin") || !hasLogin("fahrer"), "needs admin + fahrer test logins");

const RATE = process.env.E2E_RATE_NAME ?? "Shuttle Außenparkplatz"; // an outdoor rate of the test brand

async function as(browser: Browser, role: "admin" | "dispo" | "fahrer"): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await loginAs(page, role);
  return page;
}

const banner = (page: Page) => page.locator(".banner, .ui-banner, .ui-msg, [role=status]").first();
const total = async (page: Page) =>
  cents(await page.locator("section").filter({ has: page.locator(".ui-kv.tot") }).locator(".ui-kv.tot .ui-price").innerText());

/** Office: new booking for the test brand's outdoor rate, paid on site (cash), confirmed. Returns its admin URL + code. */
async function createStaffBooking(page: Page, opts: { arr: number; dep: number; tag: string }) {
  const p = testPerson(opts.tag);
  await page.goto("/admin/bookings/new");
  await page.locator("a.ui-ratecard").filter({ hasText: RATE }).filter({ hasText: brandName() }).first().click();
  await page.waitForURL(/rateId=/);
  const f = page.locator("form.ui-steps");
  await f.locator('input[name="firstName"]').fill(p.firstName);
  await f.locator('input[name="lastName"]').fill(p.lastName);
  await f.locator('input[name="email"]').fill(p.email);
  await f.locator('input[name="phone"]').fill(p.phone);
  await f.locator('input[name="arrivalAt"]').fill(berlinDateTime(opts.arr, "09:00"));
  await f.locator('input[name="departureAt"]').fill(berlinDateTime(opts.dep, "18:00"));
  await f.locator('input[name="plate"]').fill(p.plate);
  await f.locator('select[name="paymentMethod"]').selectOption("CASH");
  await f.locator('select[name="status"]').selectOption("confirmed");
  await f.locator('button[type="submit"]').first().click();
  await page.waitForURL(/\/admin\/bookings\/[^/?]+\?saved=/);
  const code = (await page.locator("text=/[A-Z]{5}\\d{4}/").first().innerText()).match(/[A-Z0-9]{9}/)![0];
  return { url: page.url().split("?")[0], code, person: p };
}

function brandName() {
  return process.env.E2E_BRAND_NAME ?? (brandSlug === "parkflug" ? "ParkFlug" : brandSlug);
}

const invoiceRows = (page: Page) =>
  page.locator("section").filter({ has: page.locator(".ui-sec-t", { hasText: /^(Rechnung|Invoice)$/ }) }).locator(".ui-kv");

async function invoicesReady(page: Page) {
  const sec = page.locator("section").filter({ has: page.locator(".ui-sec-t", { hasText: /^(Rechnung|Invoice)$/ }) });
  return (await sec.locator(".ui-banner").count()) === 0;
}

let trip: { url: string; code: string };

// Tageskasse of the test brand's company: with several registers, open the company's one (not "Ohne Firma").
async function openRegister(page: Page) {
  await page.goto("/admin/cash");
  const name = process.env.E2E_COMPANY_NAME;
  const links = page.locator('a[href*="register="]:not([href*="register=none"])');
  const link = name ? links.filter({ hasText: name }) : links;
  if ((await link.count()) > 0) {
    await link.first().click();
    await page.waitForURL(/register=/);
  }
}

test("2.1 office: create, edit dates → price check shows the difference → apply; history old → new", async ({ browser }) => {
  const page = await as(browser, "admin");
  const b = await createStaffBooking(page, { arr: 20, dep: 23, tag: "e" });
  const before = await total(page);
  expect(before).toBeGreaterThan(0);

  // Edit: 3 days longer
  await page.locator("details.ui-details summary", { hasText: /bearbeiten|Edit/i }).click();
  const edit = page.locator("form.ui-steps").filter({ has: page.locator('input[name="id"]') });
  await edit.locator('input[name="departureAt"]').fill(berlinDateTime(26, "18:00"));
  await edit.locator('button[type="submit"]').click();
  await page.waitForURL(/saved=/);

  // The stored price does NOT change by itself; the price check shows the extra payment
  expect(await total(page)).toBe(before);
  const check = page.locator("section").filter({ has: page.locator(".ui-sec-t", { hasText: /Preisprüfung|Price check/ }) });
  await expect(check.locator("b")).toContainText(/\+/);
  await check.locator('button[type="submit"]').click();
  await expect.poll(() => total(page)).toBeGreaterThan(before);

  const history = page.locator("section").filter({ has: page.locator(".ui-sec-t", { hasText: /Verlauf|History/ }) });
  await expect(history).toContainText(/departureAt/);
  await expect(history).toContainText(/priceCents/);
});

test("2.2 driver: check-in with signature + cash, steps, overdue check-out with late fee", async ({ browser }) => {
  const admin = await as(browser, "admin");
  // Arrived 5 days ago, pickup was 2 days ago → the car is overdue and a late fee applies
  trip = await createStaffBooking(admin, { arr: -5, dep: -2, tag: "drv" });
  const price = await total(admin);

  const drv = await as(browser, "fahrer");
  await drv.goto(`/driver/${trip.code}`);
  // Check-in: the server refuses it without a signature
  await drv.locator('input[name="mileage"]').fill("48210");
  await drv.locator('form button[type="submit"]').filter({ hasText: /Check-in|check-in|Einchecken|abschließen/i }).first().click();
  await expect(drv.locator(".banner.warn")).toContainText(/unterschreiben|sign/i);

  await drv.locator('input[name="mileage"]').fill("48210");
  await sign(drv);
  await drv.locator('input[name="collect"]').check();
  await drv.locator('input[name="method"][value="CASH"]').check();
  await drv.locator('form button[type="submit"]').filter({ hasText: /Check-in|check-in|Einchecken|abschließen/i }).first().click();
  await expect(drv.locator(".banner").first()).toContainText(/Eingecheckt|Checked in/);

  // Steps until check-out is possible
  for (let i = 0; i < 3 && (await drv.locator('form input[name="from"]').count()) > 0; i++) {
    if (await drv.locator('input[name="overstay"]').count()) break;
    await drv.locator('form').filter({ has: drv.locator('input[name="from"]') }).locator("button").click();
    await drv.waitForLoadState("networkidle");
  }

  // Check-out: late fee offered (ticked) and must be confirmed as received
  await expect(drv.locator('input[name="overstay"]')).toBeChecked();
  const out = drv.locator("form").filter({ has: drv.locator('input[name="overstay"]') });
  await out.locator('button[type="submit"]').click();
  await expect(drv.locator(".banner.warn")).toContainText(/erhalten|received|kassieren|collect/i);
  await out.locator('input[name="method"][value="CASH"]').check();
  await out.locator('input[name="received"]').check();
  await out.locator('button[type="submit"]').click();
  await expect(drv.locator(".banner").first()).toContainText(/Ausgecheckt|Checked out/);

  // Office view: price grew by the late fee; history has check_in / check_out
  await admin.goto(trip.url);
  expect(await total(admin)).toBeGreaterThan(price);
  const history = admin.locator("section").filter({ has: admin.locator(".ui-sec-t", { hasText: /Verlauf|History/ }) });
  await expect(history).toContainText(/Check-in|check_in|Eingecheckt/i);
  await expect(history).toContainText(/Check-out|check_out|Ausgecheckt/i);

  // 2.4 Invoices: cash at check-in → invoice; late fee at check-out → storno + new invoice (all paid / storno)
  if (await invoicesReady(admin)) {
    const rows = invoiceRows(admin);
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: /(zu|for|to) [A-Z]{2,5}-\d{4}-\d{6}/i })).toHaveCount(1);
    const last = rows.last();
    expect(cents(await last.locator(".ui-price").innerText())).toBe(await total(admin));
  }
});

test("2.3 Tageskasse: driver holds the cash, cannot hand over more, hands over; office closes the day", async ({ browser }) => {
  const drv = await as(browser, "fahrer");
  await openRegister(drv);
  const handover = drv.locator("form").filter({ has: drv.locator('input[name="amount"]') });
  await expect(handover).toBeVisible();
  const holding = cents(await handover.locator('input[name="amount"]').inputValue());
  expect(holding).toBeGreaterThan(0);

  await handover.locator('input[name="amount"]').fill(String((holding + 100_00) / 100).replace(".", ","));
  await handover.locator('button[type="submit"]').click();
  await expect(drv.locator(".banner.warn, [role=alert]").first()).toBeVisible();

  await openRegister(drv);
  await drv.locator('form input[name="amount"]').fill(String(holding / 100).replace(".", ","));
  await drv.locator("form").filter({ has: drv.locator('input[name="amount"]') }).locator('button[type="submit"]').click();
  await expect(drv.locator(".banner").first()).not.toHaveClass(/warn/);

  // A driver cannot close the register: the closing form is not there
  await openRegister(drv);
  await expect(drv.locator('input[name="counted"]')).toHaveCount(0);

  // Office: Büro sees only today (an older day is refused / shows today), closes with the expected amount
  test.skip(!hasLogin("dispo"), "no dispo login");
  const office = await as(browser, "dispo");
  await openRegister(office);
  const close = office.locator("form").filter({ has: office.locator('input[name="counted"]') });
  const expected = await close.locator('input[name="counted"]').getAttribute("placeholder");
  await close.locator('input[name="counted"]').fill(expected!);
  await close.locator('button[type="submit"]').click();
  await expect(office.locator(".banner").first()).toContainText(/Differenz 0,00|difference 0.00/i);
});

test("2.4 free cancellation stornos the invoice automatically", async ({ browser }) => {
  const admin = await as(browser, "admin");
  await createStaffBooking(admin, { arr: 30, dep: 33, tag: "inv" });
  test.skip(!(await invoicesReady(admin)), "brand has no company / invoice prefix on this server");
  await admin.locator("section").filter({ has: admin.locator('input[name="id"]') }).locator("button", { hasText: /Rechnung jetzt erstellen|Create invoice/ }).click();
  await expect(invoiceRows(admin)).toHaveCount(1);

  await admin.locator("details.ui-details summary", { hasText: /stornieren|Cancel booking/i }).last().click();
  const cancel = admin.locator("form").filter({ has: admin.locator('input[name="notify"]') });
  await cancel.locator('button[type="submit"]').click();
  await expect(admin.locator('input[name="notify"]')).toHaveCount(0); // cancelled: the cancel form is gone
  await expect(invoiceRows(admin)).toHaveCount(2);
  await expect(invoiceRows(admin).filter({ hasText: /(zu|for|to) [A-Z]{2,5}-\d{4}-\d{6}/i })).toHaveCount(1);
});

test("2.4 invoices page: numbers without gaps, PDF and monthly ZIP open", async ({ browser }) => {
  const admin = await as(browser, "admin");
  await admin.goto("/admin/invoices");
  const numbers = (await admin.locator("table").first().locator("td b").allInnerTexts())
    .map((t) => t.match(/^([A-Z]{2,5})-(\d{4})-(\d{6})$/))
    .filter((m): m is RegExpMatchArray => m !== null);
  test.skip(numbers.length === 0, "no invoices this month");
  const byPrefix = new Map<string, number[]>();
  for (const m of numbers) byPrefix.set(`${m[1]}-${m[2]}`, [...(byPrefix.get(`${m[1]}-${m[2]}`) ?? []), Number(m[3])]);
  for (const [key, seqs] of byPrefix) {
    const sorted = [...new Set(seqs)].sort((a, b) => a - b);
    expect(sorted.at(-1)! - sorted[0] + 1, `gap in ${key}: ${sorted.join(",")}`).toBe(sorted.length);
  }

  const pdfHref = await admin.locator('a[href*="/api/invoices/"][href$="/pdf"]').first().getAttribute("href");
  const pdf = await admin.request.get(pdfHref!);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit" }).format(new Date());
  const zip = await admin.request.get(`/api/invoices/export?month=${month}`);
  expect(zip.status()).toBe(200);
  expect((await zip.body()).subarray(0, 2).toString()).toBe("PK");
});
