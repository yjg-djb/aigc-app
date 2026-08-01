import { expect, test } from "@playwright/test";
import {
  mockVisualOrderRoutes,
  seedVisualCheckoutRoute,
  visualAfterSaleId,
  visualCheckoutItem,
  visualOrderId,
} from "./fixtures/commerceVisual";

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop",
    "Critical visual baselines are intentionally kept to one stable desktop renderer.",
  );
  await page.emulateMedia({ reducedMotion:"reduce" });
});

test("authentication shell visual baseline", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name:"登录",exact:true })).toBeVisible();
  await expect(page.locator(".app-soft-ui-shell")).toHaveScreenshot(
    "authentication-shell.png",
    { animations:"disabled", caret:"hide" },
  );
});

test("merchant product center visual baseline", async ({ page }) => {
  await page.route("**/api/merchant/store", route => route.fulfill({ json:{ store:{
    id:"store-visual-baseline",
    name:"IDO 商品基线店",
    slug:"visual-baseline-store",
    store_type:"merchant",
    status:"active",
  } } }));
  await page.route("**/api/merchant/products", route => route.fulfill({ json:{ items:[] } }));

  await page.goto("/?demo=1&tab=market&view=merchant&section=products");
  await expect(page.getByRole("heading", { name:"店铺商品管理" })).toBeVisible();
  await expect(page.getByText("当前分类还没有商品")).toBeVisible();
  await expect(page.locator(".app-soft-ui-shell")).toHaveScreenshot(
    "merchant-product-center.png",
    { animations:"disabled", caret:"hide" },
  );
});

test("platform AI operations visual baseline", async ({ page }) => {
  await page.goto("/?demo=1&platform=1&tab=market&view=platform&section=ai");
  await expect(page.getByRole("heading", { name:"AI 运营中心" })).toBeVisible();
  await expect(page.getByRole("tab", { name:"运营总览",exact:true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator(".app-soft-ui-shell")).toHaveScreenshot(
    "platform-ai-operations.png",
    { animations:"disabled", caret:"hide" },
  );
});

test("checkout visual baseline", async ({ page }) => {
  await seedVisualCheckoutRoute(page);
  await page.goto("/?demo=1");

  await expect(page.getByRole("heading", { name:"确认订单" })).toBeVisible();
  await expect(page.getByText(visualCheckoutItem.title)).toBeVisible();
  await expect(page.locator(".app-soft-ui-shell")).toHaveScreenshot(
    "checkout.png",
    { animations:"disabled", caret:"hide" },
  );
});

test("order detail visual baseline", async ({ page }) => {
  await mockVisualOrderRoutes(page);
  await page.goto(`/?demo=1&tab=profile&view=order&id=${visualOrderId}`);

  await expect(page.getByRole("heading", { name:"订单详情" })).toBeVisible();
  await expect(page.getByText("#IDO202607310018")).toBeVisible();
  await expect(page.locator(".app-soft-ui-shell")).toHaveScreenshot(
    "order-detail.png",
    { animations:"disabled", caret:"hide" },
  );
});

test("after-sale conversation visual baseline", async ({ page }) => {
  await mockVisualOrderRoutes(page);
  await page.goto(`/?demo=1&tab=profile&view=order&id=${visualOrderId}`);

  const afterSalesPanel = page.getByTestId("consumer-after-sales-panel");
  await expect(afterSalesPanel).toContainText("AS202607310018");
  await afterSalesPanel.getByRole("button", { name:/售后沟通/u }).click();
  await expect(page.getByText("平台已提交渠道退款。到账时间以支付渠道最终回执为准。")).toBeVisible();
  await expect(page.locator(`[aria-label="售后沟通"]`)).toHaveScreenshot(
    "after-sale-conversation.png",
    {
      animations:"disabled",
      caret:"hide",
      mask:[page.getByText(visualAfterSaleId)],
    },
  );
});
