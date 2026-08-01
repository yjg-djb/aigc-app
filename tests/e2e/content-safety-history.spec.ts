import { expect, test } from "@playwright/test";

test("content safety opens a case and loads its governance history on demand", async ({ page }) => {
  await page.goto("/?demo=1&platform=1&tab=market&view=platform&section=content");
  await expect(page.getByRole("heading", { name:"内容安全中心" })).toBeVisible();

  await page.getByRole("button", { name:/雪线跃迁 · 滑雪穿搭作品/ }).click();

  await expect(page.getByRole("heading", { name:"内容治理历史" })).toBeVisible();
  await expect(page.getByText("提交举报", { exact:false })).toBeVisible();
  await expect(page.getByText("已加载 1 条")).toBeVisible();
  await expect(page.getByRole("button", { name:"返回内容队列" })).toBeVisible();

  const layout=await page.evaluate(() => ({
    viewport:window.innerWidth,
    documentWidth:document.documentElement.scrollWidth,
  }));
  expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewport + 1);
});
