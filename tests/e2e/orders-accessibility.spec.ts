import { expect, test } from "@playwright/test";
import { expectNoHorizontalPageOverflow, expectNoSeriousAccessibilityViolations } from "./accessibility-helpers";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "E2E demo API disabled" }) }));
});

test("order collection keeps named controls and reflows at 100/135/200 percent text", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/profile/orders?demo=1");
  const orders = page.getByRole("region", { name: "账号订单列表" });
  await expect(orders).toBeVisible();
  await expect(orders.getByRole("status")).toContainText("本机演示订单");
  for (const width of [375, 430]) {
    await page.setViewportSize({ width, height: 812 });
    for (const scale of [1, 1.35, 2]) {
      await page.evaluate(value => { document.documentElement.style.fontSize = `${16 * value}px`; }, scale);
      await expectNoHorizontalPageOverflow(page);
      const dimensions = await orders.evaluate(element => ({ scroll: element.scrollWidth, client: element.clientWidth }));
      expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
      const target = orders.getByRole("button", { name: /^查看订单 / }).first();
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44); expect(box?.width).toBeGreaterThanOrEqual(44);
    }
  }
  await expectNoSeriousAccessibilityViolations(page);
  await page.screenshot({ path: testInfo.outputPath("orders-large-text.png") });
  await page.setViewportSize({ width: 812, height: 375 });
  await expectNoHorizontalPageOverflow(page);
  expect(errors).toEqual([]);
  await expect(page.locator("vite-error-overlay")).toHaveCount(0);
});

test("order card remains keyboard operable and opens existing detail routing", async ({ page }) => {
  await page.goto("/profile/orders?demo=1");
  const target = page.getByRole("region", { name: "账号订单列表" }).getByRole("button", { name: /^查看订单 / }).first();
  await target.focus(); await expect(target).toBeFocused(); await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/orders\//);
});
