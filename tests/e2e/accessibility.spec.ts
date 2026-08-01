import { expect, test } from "@playwright/test";
import {
  expectNoHorizontalPageOverflow,
  expectNoSeriousAccessibilityViolations,
} from "./accessibility-helpers";
import {
  mockVisualOrderRoutes,
  seedVisualCheckoutRoute,
  visualOrderId,
} from "./fixtures/commerceVisual";

test("login and primary demo shell pass the serious accessibility gate", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("img", {
    name:"IDO · 享你所想 · Make Ideas Real",
  })).toBeVisible();
  await expectNoSeriousAccessibilityViolations(page);

  await page.goto("/?demo=1");
  await expect(page.getByRole("button", { name:"首页",exact:true })).toBeVisible();
  await expectNoSeriousAccessibilityViolations(page);
});

test("platform operations supports keyboard tabs and passes the serious accessibility gate", async ({ page }) => {
  await page.goto("/?demo=1&platform=1&tab=market&view=platform&section=ai");

  const overview = page.getByRole("tab", { name:"运营总览",exact:true });
  const experience = page.getByRole("tab", { name:"体验质量",exact:true });
  await overview.focus();
  await overview.press("ArrowRight");
  await expect(experience).toBeFocused();
  await expect(experience).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toHaveAttribute(
    "aria-labelledby",
    "ai-operations-tab-experience",
  );
  await expect(page.getByRole("heading", { name:"运行红线" })).toBeVisible();

  await experience.press("End");
  const queue = page.getByRole("tab", { name:"生成队列",exact:true });
  await expect(queue).toBeFocused();
  await expect(queue).toHaveAttribute("aria-selected", "true");
  await queue.press("Home");
  await expect(overview).toBeFocused();
  await expect(overview).toHaveAttribute("aria-selected", "true");

  await experience.click();
  await expectNoSeriousAccessibilityViolations(page);
});

test("merchant orders and after-sales pass the serious accessibility gate", async ({ page }) => {
  const store = {
    id:"store-accessibility-e2e",
    name:"无障碍验收店",
    slug:"accessibility-store",
    store_type:"merchant",
    status:"active",
  };
  const afterSale = {
    id:"22222222-2222-4222-8222-222222222222",
    request_no:"AS202607310001",
    order_id:"33333333-3333-4333-8333-333333333333",
    fulfillment_id:"44444444-4444-4444-8444-444444444444",
    user_id:"55555555-5555-4555-8555-555555555555",
    store_id:store.id,
    request_type:"refund_only",
    status:"pending_merchant",
    reason_code:"other",
    reason:"商品制作信息与确认内容不一致",
    requested_amount:699,
    version:1,
    created_at:"2026-07-31T08:00:00.000Z",
    updated_at:"2026-07-31T08:00:00.000Z",
    orders:{ order_no:"OD202607310001",status:"processing" },
    order_fulfillments:{ store_name:store.name,status:"processing",subtotal:699 },
    after_sale_events:[{
      id:"66666666-6666-4666-8666-666666666666",
      request_id:"22222222-2222-4222-8222-222222222222",
      actor_role:"consumer",
      action:"create",
      to_status:"pending_merchant",
      note:"商品制作信息与确认内容不一致",
      created_at:"2026-07-31T08:00:00.000Z",
    }],
  };
  await page.route("**/api/merchant/store", route => route.fulfill({ json:{ store } }));
  await page.route("**/api/merchant/orders**", route => route.fulfill({ json:{ items:[] } }));
  await page.route("**/api/merchant/after-sales**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/messages")) {
      return route.fulfill({ json:{ items:[],next_cursor:null,unread_count:0 } });
    }
    return route.fulfill({ json:{ items:[afterSale] } });
  });

  await page.goto("/?demo=1");
  await page.getByRole("button", { name:"市场",exact:true }).click();
  await page.getByRole("button", { name:"商家工作台",exact:true }).click();
  await page.getByRole("navigation", { name:"商家工作台导航" })
    .getByRole("button", { name:/订单/u })
    .click();
  await expect(page.getByRole("heading", { name:"店铺订单",exact:true })).toBeVisible();
  await expectNoSeriousAccessibilityViolations(page);

  await page.getByRole("button", { name:/售后处理队列/u }).click();
  await expect(page.getByRole("heading", { name:"店铺售后队列",exact:true })).toBeVisible();
  await expectNoSeriousAccessibilityViolations(page);

  const firstRequest = page.locator(
    '[data-testid="merchant-after-sales-page"] main > div.space-y-3 > button',
  ).first();
  if (await firstRequest.count()) {
    await firstRequest.click();
    await expectNoSeriousAccessibilityViolations(page);
  }
});

test("consumer checkout, order detail and after-sale conversation keep accessible state", async ({ page }) => {
  await seedVisualCheckoutRoute(page);
  await page.setViewportSize({ width:320, height:568 });
  await page.goto("/?demo=1");

  await expect(page.getByRole("heading", { name:"确认订单" })).toBeVisible();
  const submitOrder = page.getByRole("button", { name:"请先添加收货地址" });
  await expect(submitOrder).toHaveAttribute("aria-describedby", "checkout-submit-disabled-reason");
  await expectNoHorizontalPageOverflow(page);
  await expectNoSeriousAccessibilityViolations(page);
});

test("consumer after-sale conversation supports keyboard focus and WCAG gate", async ({ page }) => {
  await mockVisualOrderRoutes(page);
  await page.setViewportSize({ width:320, height:568 });
  await page.goto(`/?demo=1&tab=profile&view=order&id=${visualOrderId}`);

  await expect(page.getByRole("heading", { name:"订单详情" })).toBeVisible();
  const afterSalesPanel=page.getByTestId("consumer-after-sales-panel");
  await expect(afterSalesPanel.getByText("退款处理中",{ exact:true }).first()).toBeVisible();
  await expect(afterSalesPanel.getByText("退款已登记处理中，仍需等待支付渠道流水确认。")).toBeVisible();
  const refundReceipt=afterSalesPanel.getByTestId("refund-receipt");
  await expect(refundReceipt.getByText("¥699 · 微信支付 · WX****8066")).toBeVisible();
  await expect(refundReceipt.getByText("渠道处理中",{ exact:true })).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await expectNoSeriousAccessibilityViolations(page);

  const conversationToggle = page.getByRole("button", { name:/售后沟通/u });
  await conversationToggle.focus();
  await page.keyboard.press("Enter");
  const conversationRegion = page.getByRole("region", { name:"售后沟通记录与回复" });
  await expect(conversationRegion).toBeVisible();
  await expect(conversationToggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("log", { name:"售后消息" })).toBeVisible();

  const composer = page.getByRole("textbox", { name:"补充售后问题或询问处理进度" });
  await composer.focus();
  await page.keyboard.type("请同步退款预计到账时间");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name:"发送",exact:true })).toBeFocused();
  await expectNoHorizontalPageOverflow(page);
  await expectNoSeriousAccessibilityViolations(page);
});

test("creation dialog and merchant batch controls support keyboard navigation", async ({ page }) => {
  await page.goto("/?demo=1&tab=create");
  const designerSettings = page.getByRole("button", { name:"自定义 AI 设计师" });
  await expect(designerSettings).toBeVisible();
  await designerSettings.click();
  const designerDialog = page.getByRole("dialog", { name:"自定义 AI 设计师" });
  await expect(designerDialog).toBeVisible();
  await expect(designerDialog.getByRole("button", { name:"关闭" })).toBeFocused();
  await expectNoSeriousAccessibilityViolations(page);
  await page.keyboard.press("Escape");
  await expect(designerDialog).toBeHidden();
  await expect(designerSettings).toBeFocused();

  await page.route("**/api/merchant/store", route => route.fulfill({ json:{ store:{
    id:"store-product-accessibility",
    name:"商品无障碍验收店",
    slug:"product-accessibility-store",
    store_type:"merchant",
    status:"active",
  } } }));
  await page.route("**/api/merchant/products", route => route.fulfill({ json:{ items:[] } }));
  await page.route("**/api/merchant/catalog-tasks", route => route.fulfill({ json:{ items:[] } }));
  await page.goto("/?demo=1&tab=market&view=merchant&section=products");
  await expect(page.getByRole("heading", { name:"店铺商品管理" })).toBeVisible();
  const batchButton = page.getByRole("button", { name:"批量改价、库存与上下架" });
  await batchButton.click();
  await expect(page.getByRole("heading", { name:"批量经营任务中心" })).toBeVisible();
  const priceTask = page.getByRole("button", { name:"批量改价" });
  const stockTask = page.getByRole("button", { name:"批量库存" });
  await expect(priceTask).toHaveAttribute("aria-pressed", "true");
  await stockTask.click();
  await expect(stockTask).toHaveAttribute("aria-pressed", "true");
  await expectNoSeriousAccessibilityViolations(page);
});

test("reduced-motion preference collapses decorative motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion:"reduce" });
  await page.goto("/");
  await expect(page.getByRole("button", { name:"登录",exact:true })).toBeVisible();

  const result = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.className = "animate-spin transition-opacity";
    document.body.append(probe);
    const style = getComputedStyle(probe);
    const values = {
      preference:matchMedia("(prefers-reduced-motion: reduce)").matches,
      animationDuration:Number.parseFloat(style.animationDuration),
      animationIterationCount:style.animationIterationCount,
      transitionDuration:Number.parseFloat(style.transitionDuration),
    };
    probe.remove();
    return values;
  });

  expect(result.preference).toBe(true);
  expect(result.animationDuration).toBeLessThanOrEqual(0.001);
  expect(result.animationIterationCount).toBe("1");
  expect(result.transitionDuration).toBeLessThanOrEqual(0.001);
});

test("login, creation and operations reflow at the 200 percent zoom equivalent", async ({ page }) => {
  await page.setViewportSize({ width:640, height:900 });

  await page.goto("/");
  await expect(page.getByRole("button", { name:"登录",exact:true })).toBeVisible();
  await expectNoHorizontalPageOverflow(page);

  await page.goto("/?demo=1&tab=create");
  await expect(page.getByRole("button", { name:"创作",exact:true })).toBeVisible();
  await expectNoHorizontalPageOverflow(page);

  await page.goto("/?demo=1&platform=1&tab=market&view=platform&section=ai");
  await expect(page.getByRole("tab", { name:"运营总览",exact:true })).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
});

test("critical mobile pages remain usable at 320 CSS pixels and in short landscape", async ({ page }) => {
  await page.setViewportSize({ width:320, height:568 });
  await page.goto("/?demo=1&tab=create");
  await expect(page.getByTestId("create-hero")).toBeVisible();
  await expect(page.getByLabel("描述创作想法")).toBeVisible();
  await expectNoHorizontalPageOverflow(page);

  const portraitLayout = await page.evaluate(() => {
    const hero = document.querySelector<HTMLElement>('[data-testid="create-hero"]');
    const nav = document.querySelector<HTMLElement>(".soft-bottom-nav");
    return {
      heroHeight:hero?.getBoundingClientRect().height || 0,
      navPaddingBottom:Number.parseFloat(nav ? getComputedStyle(nav.firstElementChild as Element).paddingBottom : "0"),
    };
  });
  expect(portraitLayout.heroHeight).toBeLessThanOrEqual(300);
  expect(portraitLayout.navPaddingBottom).toBeGreaterThanOrEqual(12);

  await page.setViewportSize({ width:568, height:320 });
  await expect(page.getByTestId("create-hero")).toBeVisible();
  await expect(page.getByLabel("描述创作想法")).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  const landscapeHeroHeight = await page.getByTestId("create-hero").evaluate(
    element => element.getBoundingClientRect().height,
  );
  expect(landscapeHeroHeight).toBeLessThanOrEqual(190);

  await page.route("**/api/merchant/store", route => route.fulfill({ json:{ store:{
    id:"store-narrow-accessibility",
    name:"窄屏验收店",
    slug:"narrow-accessibility-store",
    store_type:"merchant",
    status:"active",
  } } }));
  await page.route("**/api/merchant/products", route => route.fulfill({ json:{ items:[] } }));
  await page.goto("/?demo=1&tab=market&view=merchant&section=products");
  await expect(page.getByRole("heading", { name:"店铺商品管理" })).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
});

test("merchant orders recover from an offline read without showing a false empty state", async ({ page }) => {
  const store = {
    id:"store-offline-recovery",
    name:"弱网恢复验收店",
    slug:"offline-recovery-store",
    store_type:"merchant",
    status:"active",
  };
  let orderReads = 0;
  let offline = true;
  await page.route("**/api/merchant/store", route => route.fulfill({ json:{ store } }));
  await page.route("**/api/merchant/orders**", route => {
    orderReads += 1;
    if (offline) return route.abort("internetdisconnected");
    return route.fulfill({ json:{ items:[] } });
  });

  await page.goto("/?demo=1&tab=market&view=merchant&section=orders");
  await expect(page.getByRole("heading", { name:"店铺订单",exact:true })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("服务暂时无法连接");
  await expect(page.getByText("当前没有匹配订单")).toHaveCount(0);

  offline = false;
  await page.getByRole("button", { name:"重新加载",exact:true }).click();
  await expect(page.getByText("当前没有匹配订单")).toBeVisible();
  expect(orderReads).toBeGreaterThanOrEqual(2);
});
