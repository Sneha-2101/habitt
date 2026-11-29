import { test, expect } from "@playwright/test";

test.describe("Storefront smoke checks (read-only)", () => {
  test("home renders with a heading and no console errors", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading").first()).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });

  test("shop product -> add to cart -> checkout redirects signed-out user to login", async ({
    page,
  }) => {
    await page.goto("/shop");
    const firstProductLink = page.locator('a[href^="/product/"]').first();
    if ((await firstProductLink.count()) === 0) {
      test.skip(true, "No products available in /shop to test cart flow");
      return;
    }

    await firstProductLink.click();
    await page.waitForURL(/\/product\//);

    // Select first enabled size option if size selector buttons are rendered
    const sizeButtons = page.locator('button[data-size]:not([disabled]), button[aria-label*="Size"]:not([disabled])');
    if ((await sizeButtons.count()) > 0) {
      await sizeButtons.first().click();
    }

    const addToCartBtn = page.getByRole("button", { name: /add to cart|add to bag/i }).first();
    await expect(addToCartBtn).toBeVisible();
    await addToCartBtn.click();

    // Cart drawer should open and show checkout link/button
    const checkoutCta = page.getByRole("link", { name: /checkout/i }).or(
      page.getByRole("button", { name: /checkout/i })
    );
    await expect(checkoutCta.first()).toBeVisible();

    await checkoutCta.first().click();
    await page.waitForURL(/\/login/);
    expect(page.url()).toContain("/login");
  });

  test("policy pages return 200 with content", async ({ page }) => {
    for (const policyPath of [
      "/policies/returns",
      "/policies/privacy",
      "/policies/terms",
      "/policies/shipping",
    ]) {
      const response = await page.goto(policyPath);
      expect(response?.status()).toBe(200);
      const bodyText = await page.locator("main, body").first().innerText();
      expect(bodyText.trim().length).toBeGreaterThan(20);
    }
  });

  test("manifest.webmanifest returns JSON with a non-empty name", async ({ request }) => {
    const response = await request.get("/manifest.webmanifest");
    expect(response.status()).toBe(200);
    const json = (await response.json()) as { name?: string };
    expect(typeof json.name).toBe("string");
    expect(json.name!.trim().length).toBeGreaterThan(0);
  });

  test("/admin while signed out redirects to staff login", async ({ page }) => {
    await page.goto("/admin");
    await page.waitForURL(/\/staff\/login/);
    expect(page.url()).toContain("/staff/login");
  });
});
