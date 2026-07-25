import { expect, test } from "@playwright/test";

test("demo app renders and the five primary tabs remain navigable", async ({ page }) => {
  const runtimeErrors: string[] = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));

  await page.goto("/?demo=1");
  await expect(page.locator("#root")).not.toBeEmpty();

  for (const label of ["首页", "创作", "展示", "市场", "我的"]) {
    const tab = page.getByRole("button", { name: label, exact: true });
    await expect(tab).toBeVisible();
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page");
  }

  expect(runtimeErrors).toEqual([]);
});

test("creation workspace exposes template boundaries without changing its main layout", async ({ page }) => {
  const runtimeErrors: string[] = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));

  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "创作", exact: true }).click();

  await expect(page.getByTestId("create-hero")).toBeVisible();
  await expect(page.getByTestId("ai-design-pipeline")).toBeVisible();
  await page.getByRole("button", { name: "查看产品模板边界与生产能力" }).click();

  await expect(page.getByText("固定结构 · AI 不可修改")).toBeVisible();
  await expect(page.getByText("当前可用生产能力")).toBeVisible();
  await expect(page.getByText("支持定制", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "关闭", exact: true }).click();

  await expect(page.getByText("固定结构 · AI 不可修改")).toBeHidden();
  expect(runtimeErrors).toEqual([]);
});

test("merchant can keep manufacturing capabilities as draft before activating them", async ({ page }) => {
  await page.route("**/api/merchant/store", route => route.fulfill({
    json: {
      store: {
        id: "store-e2e",
        name: "E2E 店铺",
        slug: "e2e-store",
        store_type: "merchant",
        status: "active",
      },
    },
  }));
  await page.route("**/api/merchant/products", route => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/merchant/manufacturing-profile", async route => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: { profile: null } });
      return;
    }
    const input = route.request().postDataJSON();
    await route.fulfill({
      json: {
        profile: {
          id: "profile-e2e",
          shop_id: "store-e2e",
          ...input,
        },
      },
    });
  });

  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "市场", exact: true }).click();
  await page.getByRole("button", { name: "店铺商品管理" }).click();
  await page.getByRole("button", { name: "维护制造能力与生产限制" }).click();

  await expect(page.getByText("档案尚未启用")).toBeVisible();
  const activateButton = page.getByRole("button", { name: "确认并启用" });
  await expect(activateButton).toBeDisabled();

  const fields = page.locator("textarea");
  await fields.nth(0).fill("数码印花机");
  await fields.nth(1).fill("三层防水面料");
  await fields.nth(2).fill("数码印花");
  await fields.nth(3).fill("不可改变整体版型");
  await expect(activateButton).toBeEnabled();

  await page.getByRole("button", { name: "保存草稿" }).click();
  await expect(page.getByText("制造能力档案已保存为草稿，不会用于生产判断")).toBeVisible();
});
