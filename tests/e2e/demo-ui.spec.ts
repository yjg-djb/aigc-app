import { expect, test } from "@playwright/test";

const DEMO_PATH = "/?demo=1";

test.describe("Demo UI behavior baseline", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/**", async route => {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "E2E demo mode: API disabled" }),
      });
    });

    await page.addInitScript((entries: string[][]) => {
      const storage = (globalThis as unknown as {
        localStorage: { setItem: (key: string, value: string) => void };
      }).localStorage;
      for (const [key, value] of entries) {
        if (key !== undefined && value !== undefined) storage.setItem(key, value);
      }
    }, [
      ["atelier.demo.cartLines", "[]"],
      ["atelier.demo.cart", "[]"],
      ["atelier.demo.creations", "[]"],
    ]);

    await page.goto(DEMO_PATH);
  });

  test("starts on the home page and the bottom navigation opens every main area", async ({ page }) => {
    const home = page.getByRole("button", { name: "首页", exact: true });

    await expect(home).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("button", { name: "搜索内容" })).toBeVisible();

    for (const name of ["创作", "展示", "市场", "我的"] as const) {
      await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    }

    await page.getByRole("button", { name: "市场", exact: true }).click();
    await expect(page.getByRole("heading", { name: "市场", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "市场", exact: true })).toHaveAttribute("aria-current", "page");

    await page.getByRole("button", { name: "创作", exact: true }).click();
    await expect(page.getByRole("button", { name: "创作", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("create-hero")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "描述创作想法" })).toBeVisible();

    await page.getByRole("button", { name: "展示", exact: true }).click();
    await expect(page.getByTestId("display-content")).toBeVisible();

    await page.getByRole("button", { name: "我的", exact: true }).click();
    await expect(page.getByText("演示用户", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "作品", exact: true })).toBeVisible();

    await home.click();
    await expect(home).toHaveAttribute("aria-current", "page");
  });

  test("opens a market product, adds it to the cart, and reaches checkout", async ({ page }) => {
    await page.getByRole("button", { name: "市场", exact: true }).click();
    await expect(page.getByRole("heading", { name: "市场", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "购物车", exact: true }).click();
    await expect(page.getByRole("heading", { name: "购物车", exact: true })).toBeVisible();
    await expect(page.getByText("购物车还是空的", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "返回市场" }).click();

    const productLink = page.getByRole("button", { name: /^查看模板：/ }).first();
    await expect(productLink).toBeVisible();
    const productLabel = await productLink.getAttribute("aria-label");
    const productTitle = productLabel?.replace(/^查看模板：/, "");
    expect(productTitle).toBeTruthy();

    await productLink.click();
    await expect(page).toHaveURL(/\/products\//);
    await expect(page.getByRole("heading", { level: 1, name: productTitle!, exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: productTitle!, exact: true })).toBeVisible();

    await page.getByRole("button", { name: "加入购物车", exact: true }).click();
    await page.getByRole("button", { name: "返回上一页" }).click();
    await page.getByRole("button", { name: "购物车", exact: true }).click();

    await expect(page.getByRole("heading", { level: 3, name: productTitle!, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: `移出购物车：${productTitle}` })).toBeVisible();

    await page.getByRole("button", { name: "去结算", exact: true }).click();
    await expect(page).toHaveURL(/\/checkout\//);
    await expect(page.getByRole("heading", { name: "确认订单", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "确认订单", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "请先添加收货地址", exact: true })).toBeDisabled();
  });

  test("opens a demo order and returns from its detail page", async ({ page }) => {
    await page.getByRole("button", { name: "我的", exact: true }).click();
    await page.getByRole("button", { name: "订单", exact: true }).click();

    const order = page.getByRole("button").filter({ hasText: "#2026-0342" }).first();
    await expect(order).toBeVisible();
    await order.click();
    await expect(page).toHaveURL(/\/orders\//);

    const detailHeading = page.getByRole("heading", { name: "订单详情", exact: true });
    await expect(detailHeading).toBeVisible();
    await expect(detailHeading.locator("..").getByText("#2026-0342", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "制作进度", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "商品明细", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "订单详情", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "我的订单", exact: true }).click();
    await expect(page).toHaveURL(/\/profile\/orders\?demo=1$/);
    await expect(page.getByRole("button").filter({ hasText: "#2026-0342" }).first()).toBeVisible();
  });

  test("restores role workspaces by URL and rejects an unauthorized administrator route", async ({ page }) => {
    await page.goto("/merchant/apply?demo=1");
    await expect(page).toHaveURL(/\/merchant\/apply\?demo=1$/);
    await expect(page.getByRole("heading", { name: "开通店铺", exact: true })).toBeVisible();
    await page.reload({ waitUntil:"domcontentloaded" });
    await expect(page.getByRole("heading", { name: "开通店铺", exact: true })).toBeVisible();

    await page.goto("/admin/orders?demo=1");
    await expect(page).toHaveURL(/\/admin\/orders\?demo=1$/);
    await expect(page.getByRole("heading",{ name:"无权访问此工作台",exact:true })).toBeVisible();
    await page.getByRole("button", { name: "返回市场", exact: true }).click();
    await expect(page).toHaveURL(/\/market\?demo=1$/);
  });
});

test("does not load local or demo account assets without an active presentation demo", async ({ page }) => {
  await page.route("**/api/**", async route => {
    if (new URL(route.request().url()).pathname === "/api/products") {
      await route.fulfill({
        status: 200,
        headers:{"X-Request-Id":"e2e-public-product-request"},
        contentType: "application/json",
        body: JSON.stringify({
          items: [{
            id: "10000000-0000-4000-8000-000000000001",
            store_id: "20000000-0000-4000-8000-000000000001",
            sku: "REAL-E2E-001",
            name: "真实目录测试商品",
            category: "戒指",
            resource_type: "product",
            description: "用于验证真实账号不会混入本机演示资产",
            cover_url: "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
            base_price: 680,
            currency: "CNY",
            customizable: true,
            status: "active",
            metadata: { material: "925银", size: "12号", source: "真实测试店铺" },
            variant_count:0,
            has_variants:false,
          }],
          next_cursor:null,
        }),
      });
      return;
    }
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "E2E account API disabled" }),
    });
  });
  await page.addInitScript((entries: string[][]) => {
    const storage = (globalThis as unknown as {
      localStorage: { setItem: (key: string, value: string) => void };
    }).localStorage;
    for (const [key, value] of entries) {
      if (key !== undefined && value !== undefined) storage.setItem(key, value);
    }
  }, [
    ["atelier.saved", "[1,4,6]"],
    ["atelier.orders", JSON.stringify([{ id: "#LEAKED-ORDER" }])],
    ["atelier.demo.saved", "[1,4,6]"],
    ["atelier.demo.orders", JSON.stringify([{ id: "#DEMO-ORDER" }])],
  ]);

  await page.goto("/");
  await page.getByRole("button", { name: "我的", exact: true }).click();

  await expect(page.getByTestId("profile-stat-works")).toContainText("0");
  await expect(page.getByTestId("profile-stat-orders")).toContainText("0");
  await expect(page.getByTestId("profile-stat-saved")).toContainText("0");
  await expect(page.getByText("#LEAKED-ORDER", { exact: true })).toHaveCount(0);
  await expect(page.getByText("#DEMO-ORDER", { exact: true })).toHaveCount(0);
});

test("restores a PostgreSQL-backed product detail after a direct reload", async ({ page }) => {
  const product = {
    id:"40000000-0000-4000-8000-000000000001",
    store_id:"20000000-0000-4000-8000-000000000001",
    sku:"RING-001",name:"星环戒指",category:"戒指",resource_type:"product",
    description:"纪念星轨设计",cover_url:"/product-assets/fashion-accessories/fashion-accessories-1.jpg",
    base_price:199,currency:"CNY",customizable:true,status:"active",
    metadata:{ material:"925银",size:"12号",source:"星环商店",rating:5,reviews:1 },
    variant_count:0,has_variants:false,
  };
  await page.route("**/api/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/api/products") {
      await route.fulfill({ headers:{"X-Request-Id":"e2e-public-product-request"},json:{ items:[product],next_cursor:null } });
      return;
    }
    if (pathname === `/api/products/${product.id}/detail`) {
      await route.fulfill({ headers:{"X-Request-Id":"e2e-product-detail-request"},json:{
        product,
        variants:{ total:0,items:[],next_cursor:null },
        commerce:{
          delivery_min_days:3,delivery_max_days:7,after_sales_summary:"质量问题可复核",
          shipping_method:"标准可追踪配送",shipping_fee:0,
          price_version:"41000000-0000-4000-8000-000000000001",
          price_updated_at:"2026-08-01T00:00:00.000Z",checked_at:"2026-08-02T00:00:00.000Z",
        },
        reviews:{ average:5,total:1,next_cursor:null,items:[{
          id:"60000000-0000-4000-8000-000000000001",reviewer_name:"真实用户",rating:5,
          body:"服务端评价",published_at:"2026-08-01T00:00:00.000Z",
        }] },
      } });
      return;
    }
    if (pathname === "/api/market/experience") {
      await route.fulfill({ headers:{"X-Request-Id":"e2e-market-experience-request"},json:{
        version:{ id:"70000000-0000-4000-8000-000000000001",version_no:1,label:"测试市场",status:"published",cache_version:"71000000-0000-4000-8000-000000000001",layout:{},effective_from:"2026-08-01T00:00:00.000Z",effective_until:null,published_at:"2026-08-01T00:00:00.000Z",source:"database" },
        items:[],next_cursor:null,fallback:false,
      } });
      return;
    }
    await route.fulfill({ status:503,json:{ message:"E2E account API disabled" } });
  });

  await page.goto("/market");
  await page.getByRole("button",{ name:"查看模板：星环戒指" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/products/${product.id}$`));
  await expect(page.getByText("实时信息已核验",{ exact:true })).toBeVisible();
  await expect(page.getByText("服务端评价",{ exact:true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading",{ name:"星环戒指",exact:true })).toBeVisible();
  await expect(page.getByText("实时信息已核验",{ exact:true })).toBeVisible();
});
