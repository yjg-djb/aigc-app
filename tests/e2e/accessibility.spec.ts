import { expect,test } from "@playwright/test";
import { expectNoHorizontalPageOverflow,expectNoSeriousAccessibilityViolations } from "./accessibility-helpers";

test.beforeEach(async({page})=>{
  await page.route("**/api/**",route=>route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"E2E demo API disabled"})}));
});

test("primary demo shell passes the serious WCAG gate",async({page})=>{
  await page.goto("/?demo=1");
  await expect(page.getByRole("button",{name:"首页",exact:true})).toBeVisible();
  await expectNoSeriousAccessibilityViolations(page);
});

test("creation reflows without horizontal overflow on a narrow screen",async({page})=>{
  await page.setViewportSize({width:320,height:568});
  await page.goto("/create?demo=1");
  await expect(page.getByTestId("create-hero")).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await expectNoSeriousAccessibilityViolations(page);
});
