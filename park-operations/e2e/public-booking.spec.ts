import { expect, test } from "@playwright/test";
import {
  acceptTerms, adminBookingCodes, hasLogin, loginAs, bookedCode, chooseCash, fillCustomer, openBookingPage, submitBooking, testPerson, totalText, waitForQuote,
} from "./helpers";

// P1 · Customer journey on the public booking page with "Bar vor Ort" (no Stripe needed).

test.describe("public booking (cash)", () => {
  test("cash booking → confirmation page with code, price and no personal data @phone", async ({ page }) => {
    const p = testPerson("c");
    await openBookingPage(page);
    const quoted = await totalText(page);
    await fillCustomer(page, p);
    await chooseCash(page);
    await acceptTerms(page);
    await submitBooking(page);

    const code = await bookedCode(page);
    expect(page.url()).toContain(`/booked/${code}`);
    const body = page.locator("main");
    await expect(body).toContainText(code);
    await expect(body).toContainText(quoted); // the server charged what the summary showed
    // Code-only page: no name, e-mail, phone or plate (CLAUDE.md §3)
    for (const secret of [p.lastName, p.email, p.phone, "XP 123"]) await expect(body).not.toContainText(secret);
  });

  test("double click on 'Buchen' creates exactly one booking", async ({ page, browser }) => {
    test.skip(!hasLogin("admin"), "needs the admin test login to count the bookings");
    const p = testPerson("d");
    await openBookingPage(page, { arr: 11, dep: 13 });
    await fillCustomer(page, p);
    await chooseCash(page);
    await acceptTerms(page);
    // Click twice without waiting (the button is re-enabled in between, like a slow phone would allow)
    await page.evaluate(() => {
      const btn = document.querySelector('form.pub-bk section button[type="submit"]') as HTMLButtonElement;
      btn.click();
      btn.disabled = false;
      btn.click();
    });
    const code = await bookedCode(page);

    const admin = await (await browser.newContext()).newPage();
    await loginAs(admin, "admin");
    expect(await adminBookingCodes(admin, p.email)).toEqual([code]);
  });

  test("Back after booking shows a fresh form; the old booking stays reachable", async ({ page }) => {
    await openBookingPage(page, { arr: 12, dep: 14 });
    const key1 = await page.locator('input[name="checkoutKey"]').inputValue();
    await fillCustomer(page, testPerson("b"));
    await chooseCash(page);
    await acceptTerms(page);
    await submitBooking(page);
    const code = await bookedCode(page);
    await page.goBack();
    await waitForQuote(page);
    const key2 = await page.locator('input[name="checkoutKey"]').inputValue();
    // Documented behaviour: a new visit of the form = a new checkout key (a second booking would be a new one)
    expect.soft(key2, "checkout key after Back").not.toBe(key1);
    await page.goForward();
    await expect(page.locator("main")).toContainText(code);
  });
});

test.describe("public booking: wrong input is refused", () => {
  test("return before arrival", async ({ page }) => {
    await openBookingPage(page);
    await page.locator('input[type="date"]').nth(1).fill("2020-01-01");
    await expect(page.locator(".pub-banner.warn").first()).toBeVisible();
  });

  test("arrival in the past", async ({ page }) => {
    await openBookingPage(page);
    await page.locator('input[type="date"]').first().fill("2020-01-01");
    await expect(page.locator(".pub-banner.warn").first()).toBeVisible();
  });

  test("server refuses a booking without AGB consent (browser check removed)", async ({ page }) => {
    await openBookingPage(page);
    await fillCustomer(page, testPerson("t"));
    await chooseCash(page);
    await page.locator('input[name="termsAccepted"]').evaluate((el) => el.removeAttribute("required"));
    await submitBooking(page);
    await expect(page.locator(".pub-error")).toContainText(/AGB/);
    expect(page.url()).not.toMatch(/\/booked\//);
  });

  test("server refuses an invalid German plate (browser pattern removed)", async ({ page }) => {
    await openBookingPage(page);
    await fillCustomer(page, { ...testPerson("p"), plate: "123456" });
    await page.locator('input[name="plate"]').evaluate((el) => el.removeAttribute("pattern"));
    await chooseCash(page);
    await acceptTerms(page);
    await submitBooking(page);
    await expect(page.locator(".pub-error")).toBeVisible();
    expect(page.url()).not.toMatch(/\/booked\//);
  });

  test("server refuses a missing phone (browser check removed)", async ({ page }) => {
    await openBookingPage(page);
    await fillCustomer(page, { ...testPerson("m"), phone: "" });
    await page.locator('input[name="phone"]').evaluate((el) => el.removeAttribute("required"));
    await chooseCash(page);
    await acceptTerms(page);
    await submitBooking(page);
    await expect(page.locator(".pub-error")).toBeVisible();
    expect(page.url()).not.toMatch(/\/booked\//);
  });
});
