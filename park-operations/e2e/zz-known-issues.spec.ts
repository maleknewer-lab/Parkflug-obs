import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { isLocal } from "./env";

// Known security findings (docs/test-plan.md §5). Each test describes the WANTED behaviour and is marked
// `test.fail()` while the finding is open: the run stays green, and the moment the fix lands the test
// passes "unexpectedly" and Playwright reports it — then remove the `test.fail()` line.
// File name starts with "zz" so it runs last (it fills the rate-limit table).

test.describe("known issues", () => {
  test("S1: many wrong logins from one client are slowed down", async ({ page }) => {
    test.fail(!process.env.E2E_SHOW_KNOWN, "S1 open: login has no rate limit (auth.ts authorize)");
    test.skip(!isLocal(), "local only: would lock real staging logins");
    for (let i = 0; i < 12; i++) {
      await page.goto("/login");
      await page.locator("#lgMail").fill("nobody@example.test");
      await page.locator("#lgPw").fill(`wrong-password-${i}`);
      await page.locator('form button[type="submit"]').click();
      await expect(page.locator(".err")).not.toBeEmpty();
    }
    // Wanted: the 13th attempt gets "too many attempts", not the normal "wrong password" text
    await expect(page.locator(".err")).not.toHaveText(/E-Mail oder Passwort ist falsch/);
  });

  test.afterAll(async () => {
    if (!isLocal() || !process.env.DATABASE_URL) return;
    const db = new PrismaClient();
    await db.rateLimit.deleteMany({}).finally(() => db.$disconnect());
  });
});
