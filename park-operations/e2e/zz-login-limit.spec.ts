import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { isLocal, login } from "./env";
import { loginAs } from "./helpers";

// S1 (docs/test-plan.md §5): failed staff logins are limited per e-mail (10 / 15 min) and per client (20 / 15 min).
// Local only: on staging these tests would lock real test logins for 15 minutes.
// File name starts with "zz" so it runs last; the rate-limit table is cleared afterwards.

async function tryLogin(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.locator("#lgMail").fill(email);
  await page.locator("#lgPw").fill(password);
  await page.locator('form button[type="submit"]').click();
}

test.describe("login limit (S1)", () => {
  test.skip(!isLocal(), "local only: would lock real staging logins");

  test.afterEach(async () => {
    if (!process.env.DATABASE_URL) return;
    const db = new PrismaClient();
    await db.rateLimit.deleteMany({}).finally(() => db.$disconnect());
  });

  test("after 10 wrong passwords the account is locked, even for the right password; other logins still work", async ({ page }) => {
    const dispo = login("dispo")!;
    for (let i = 0; i < 10; i++) {
      await tryLogin(page, dispo.email, `wrong-password-${i}`);
      await expect(page.locator(".err")).toHaveText(/E-Mail oder Passwort ist falsch/);
    }
    await tryLogin(page, dispo.email, dispo.password);
    await expect(page.locator(".err")).toHaveText(/Zu viele fehlgeschlagene Anmeldungen/);
    await expect(page).toHaveURL(/\/login/);

    // Another account from the same device is not affected (client limit 20 not reached)
    await loginAs(page, "admin");
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("the Auth.js callback URL is limited too (no way around the form)", async ({ page }) => {
    const email = "nobody@example.test";
    for (let i = 0; i < 10; i++) await tryLogin(page, email, `wrong-${i}`);
    const csrf = await (await page.request.get("/api/auth/csrf")).json();
    const res = await page.request.post("/api/auth/callback/credentials", {
      form: { email, password: "anything", csrfToken: csrf.csrfToken },
      maxRedirects: 0,
    });
    expect(res.headers().location ?? "").toContain("code=too_many");
  });
});
