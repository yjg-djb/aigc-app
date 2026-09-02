import { expect,test } from "@playwright/test";

test.beforeEach(async({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.route("**/api/**",route=>route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"E2E demo API disabled"})}));
});

test("demo navigation visual baseline",async({page})=>{
  await page.goto("/?demo=1");
  await expect(page.getByRole("button",{name:"首页",exact:true})).toBeVisible();
  await expect(page.locator(".soft-bottom-nav")).toHaveScreenshot("demo-navigation.png",{
    animations:"disabled",
    caret:"hide",
    maxDiffPixels:1,
  });
});

test("creation visual baseline",async({page})=>{
  await page.goto("/create?demo=1");
  await expect(page.getByTestId("create-hero")).toBeVisible();
  await expect(page.locator(".app-soft-ui-shell")).toHaveScreenshot("creation.png",{animations:"disabled",caret:"hide",mask:[page.getByRole("img",{name:"AI 设计师头像"})]});
});
