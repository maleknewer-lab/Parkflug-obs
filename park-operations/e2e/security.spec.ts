import { expect, test } from "@playwright/test";
import { otherBrandSlug } from "./env";
import {
  acceptTerms, bookedCode, chooseCash, fillCustomer, hasLogin, loginAs, openBookingPage, submitBooking, testPerson, totalText,
} from "./helpers";

// P1 · Security checks that run in the browser / over HTTP (docs/test-plan.md, stage 3).
// They only send forged data to our own app; nothing here talks to Stripe or a portal.

// Add hidden fields the real form never sends — the server must ignore them.
async function addHidden(page: import("@playwright/test").Page, fields: Record<string, string>) {
  await page.evaluate((f) => {
    const form = document.querySelector("form.pub-bk")!;
    for (const [name, value] of Object.entries(f)) {
      const el = document.createElement("input");
      el.type = "hidden";
      el.name = name;
      el.value = value;
      form.appendChild(el);
    }
  }, fields);
}

test.describe("price and status cannot be forged from the browser", () => {
  test("forged price / paid / status / source fields are ignored", async ({ page }) => {
    await openBookingPage(page, { arr: 20, dep: 27 });
    const quoted = await totalText(page);
    await fillCustomer(page, testPerson("f"));
    await chooseCash(page);
    await acceptTerms(page);
    await addHidden(page, {
      priceCents: "1", manualPrice: "0,01", totalCents: "1", discountCents: "999999", paid: "on",
      status: "confirmed", source: "PARTNER", paymentMethod: "PARTNER", commissionCents: "0", transferStatus: "departed",
    });
    await submitBooking(page);
    await bookedCode(page);
    const main = page.locator("main");
    await expect(main).toContainText(quoted);
    await expect(main).not.toContainText(/bezahlt – Partner|Partner/);
  });

  test("a payment method the brand did not switch on is refused", async ({ page }) => {
    await openBookingPage(page);
    await fillCustomer(page, testPerson("pm"));
    await acceptTerms(page);
    // Turn the first payment radio into a forged value
    await page.locator('input[name="payment"]').first().evaluate((el: HTMLInputElement) => { el.value = "PARTNER"; el.checked = true; });
    await submitBooking(page);
    await expect(page.locator(".pub-error")).toBeVisible();
    expect(page.url()).not.toMatch(/\/(booked|pay)\//);
  });

  test("a rate of another brand is refused", async ({ page }) => {
    await page.goto(`/book/${otherBrandSlug}`);
    const foreignRate = await page.locator('input[name="rateId"]').first().getAttribute("value");
    test.skip(!foreignRate, `brand ${otherBrandSlug} has no public rate`);
    await openBookingPage(page);
    await fillCustomer(page, testPerson("r"));
    await chooseCash(page);
    await acceptTerms(page);
    await page.locator('input[name="rateId"]').first().evaluate((el: HTMLInputElement, v) => { el.value = v!; el.checked = true; }, foreignRate);
    await submitBooking(page);
    await expect(page.locator(".pub-error")).toBeVisible();
    expect(page.url()).not.toMatch(/\/(booked|pay)\//);
  });

  test("negative or huge extra / person counts are refused", async ({ page }) => {
    await openBookingPage(page);
    await fillCustomer(page, testPerson("q"));
    await chooseCash(page);
    await acceptTerms(page);
    await page.locator('select[name="adults"]').evaluate((el: HTMLSelectElement) => {
      const o = document.createElement("option");
      o.value = o.text = "-5";
      el.appendChild(o);
      el.value = "-5";
    });
    await submitBooking(page);
    await expect(page.locator(".pub-error")).toBeVisible();
    expect(page.url()).not.toMatch(/\/(booked|pay)\//);
  });
});

test.describe("customer pages reached with a code", () => {
  test("unknown booking code → 404, no data", async ({ page }) => {
    const res = await page.goto(`/book/parkflug/booked/ZZZZZ9999`);
    expect(res?.status()).toBe(404);
  });

  test("manage page: cancelling with a wrong e-mail is refused, with the right one it works", async ({ page }) => {
    const p = testPerson("x");
    await openBookingPage(page, { arr: 25, dep: 28 });
    await fillCustomer(page, p);
    await chooseCash(page);
    await acceptTerms(page);
    await submitBooking(page);
    const code = await bookedCode(page);

    await page.goto(`/manage/${code}`);
    await expect(page.locator("main")).toContainText(code);
    await expect(page.locator("main")).not.toContainText(p.email);
    const form = page.locator("form").filter({ has: page.locator('input[name="confirm"]') });
    await form.locator('input[name="email"]').fill("someone-else@example.test");
    await form.locator('input[name="confirm"]').check();
    await form.locator('button[type="submit"]').click();
    await expect(page.locator(".pub-error")).toBeVisible();

    await form.locator('input[name="email"]').fill(p.email.toUpperCase()); // e-mail check ignores case
    await form.locator('input[name="confirm"]').check();
    await form.locator('button[type="submit"]').click();
    await page.waitForURL(/cancelled=1/);
  });
});

test.describe("endpoints refuse calls without a secret / signature", () => {
  for (const path of ["/api/cron/expire-unpaid", "/api/cron/notifications", "/api/cron/channels"]) {
    test(`${path} without CRON_SECRET → 401`, async ({ request }) => {
      const res = await request.post(path);
      expect(res.status()).toBe(401);
      const wrong = await request.post(path, { headers: { Authorization: "Bearer wrong" } });
      expect(wrong.status()).toBe(401);
    });
  }

  test("Stripe webhook without a valid signature is refused", async ({ request }) => {
    const event = { type: "payment_intent.succeeded", data: { object: { id: "pi_fake", amount: 1, currency: "eur", metadata: {} } } };
    const res = await request.post("/api/stripe/webhook/park-gruppe", {
      data: event, headers: { "Stripe-Signature": "t=1,v1=deadbeef" },
    });
    expect(res.status()).toBeGreaterThanOrEqual(400);
  });

  test("WhatsApp webhook without a valid signature is refused", async ({ request }) => {
    const res = await request.post("/api/whatsapp/webhook", {
      data: { entry: [] }, headers: { "X-Hub-Signature-256": "sha256=deadbeef" },
    });
    expect(res.status()).toBeGreaterThanOrEqual(400);
  });

  test("invoice PDF and export need a login", async ({ request }) => {
    for (const path of ["/api/invoices/does-not-exist/pdf", "/api/invoices/export?month=2026-01"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect([302, 303, 307, 401, 403]).toContain(res.status());
    }
  });
});

test.describe("staff pages and roles (server-side)", () => {
  test("a visitor is sent to the login", async ({ page }) => {
    for (const path of ["/admin", "/admin/bookings", "/admin/invoices", "/driver"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login/);
    }
  });

  const forbidden = {
    fahrer: ["/admin/bookings", "/admin/invoices", "/admin/rates", "/admin/staff", "/admin/reports", "/admin/channels", "/admin/companies", "/admin/payment-accounts", "/admin/marketing"],
    dispo: ["/admin/invoices", "/admin/rates", "/admin/staff", "/admin/reports", "/admin/channels", "/admin/companies", "/admin/payment-accounts", "/admin/marketing"],
  } as const;

  for (const role of ["fahrer", "dispo"] as const) {
    test(`${role} cannot open admin-only pages or APIs`, async ({ page }) => {
      test.skip(!hasLogin(role), `no ${role} test login`);
      await loginAs(page, role);
      for (const path of forbidden[role]) {
        await page.goto(path);
        expect(new URL(page.url()).pathname, `${role} → ${path}`).not.toBe(path);
      }
      for (const path of ["/api/invoices/export?month=2026-01"]) {
        const res = await page.request.get(path, { maxRedirects: 0 });
        expect([302, 303, 307, 401, 403], `${role} → ${path}`).toContain(res.status());
      }
    });
  }
});

test.describe("S3: channels cannot send server secrets elsewhere", () => {
  test("admin cannot save a channel with a foreign host or a non-channel key variable", async ({ page }) => {
    test.skip(!hasLogin("admin"), "no admin test login");
    await loginAs(page, "admin");
    await page.goto("/admin/channels");
    const form = page.locator("form").filter({ has: page.locator('select[name="kind"]') }).last();
    const tryCreate = async (url: string, env: string) => {
      await form.locator('input[name="name"]').fill("E2E TEST Kanal");
      await form.locator('select[name="kind"]').selectOption("XPARK");
      await form.locator('select[name="intake"]').selectOption("API_PULL");
      await form.locator('input[name="apiBaseUrl"]').fill(url);
      await form.locator('input[name="apiKeyEnv"]').fill(env);
      await form.locator('button[type="submit"]').click();
      await page.waitForLoadState("networkidle");
    };
    await tryCreate("https://attacker.example", "XPARK_API_KEY_E2E");
    expect(page.url()).toContain("error=");
    await tryCreate("https://x-parkairport.de", "AUTH_SECRET");
    expect(page.url()).toContain("error=");
    await expect(page.locator("body")).not.toContainText("E2E TEST Kanal");
  });
});
