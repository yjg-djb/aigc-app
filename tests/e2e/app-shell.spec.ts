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
