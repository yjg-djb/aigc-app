import { expect,test } from "@playwright/test";

import { expectNoHorizontalPageOverflow } from "./accessibility-helpers";

test.describe("release role journeys",() => {
  test("consumer routes cannot promote themselves into the platform center",async({page}) => {
    await page.goto("/?demo=1&tab=market&view=platform");
    await expect(page.getByRole("alert")).toContainText("无法进入平台管理中心");
    await expect(page.getByRole("navigation",{name:"平台管理模块"})).toHaveCount(0);
    await page.getByRole("button",{name:"返回市场",exact:true}).click();
    await expect(page.getByRole("button",{name:"市场",exact:true})).toBeVisible();

    await page.goto("/?demo=1&tab=profile");
    await expect(page.getByRole("heading",{name:"演示用户",exact:true})).toBeVisible();
    await page.getByRole("button",{name:"订单",exact:true}).click();
    await expect(page.getByRole("button",{name:/#2026-0342/u})).toBeVisible();
    await expect(page.getByRole("navigation",{name:"商家工作台导航"})).toHaveCount(0);
    await expect(page.getByRole("navigation",{name:"平台管理模块"})).toHaveCount(0);
    await expectNoHorizontalPageOverflow(page);
  });

  test("merchant demo remains explicit, store-scoped and isolated from platform controls",async({page}) => {
    await page.goto("/?demo=1&tab=market&view=merchant&section=orders");
    await expect(page.getByRole("heading",{name:"商家工作台",exact:true})).toBeVisible();
    await expect(page.getByText("当前账号还没有已审核通过的店铺。",{exact:false})).toBeVisible();
    await expect(page.getByRole("navigation",{name:"平台管理模块"})).toHaveCount(0);

    await page.getByRole("button",{name:"查看演示经营台",exact:true}).click();
    await expect(page.getByRole("navigation",{name:"商家工作台导航"})).toBeVisible();
    await expect(page.getByText("商家工作台 / 订单履约 · 演示经营数据",{exact:true})).toBeVisible();
    await expect(page.getByRole("navigation",{name:"平台管理模块"})).toHaveCount(0);
    await expectNoHorizontalPageOverflow(page);
  });

  test("platform operations expose evidence while unsafe recovery stays locked",async({page}) => {
    await page.goto("/?demo=1&platform=1&tab=market&view=platform&section=ai");
    await expect(page.getByRole("navigation",{name:"平台管理模块"})).toBeVisible();
    await expect(page.getByRole("heading",{name:"AI 运营中心",exact:true})).toBeVisible();

    await page.getByRole("tab",{name:"体验质量",exact:true}).click();
    await expect(page.getByText("告警外送运维轨道",{exact:true})).toBeVisible();
    await expect(page.getByText("外送恢复操作已锁定",{exact:true})).toBeVisible();
    await page.getByRole("tab",{name:"死信",exact:true}).click();
    await page.getByRole("button",{name:/worker_availability/u}).click();
    await expect(page.getByRole("button",{name:"使用原供应商重新排队",exact:true})).toBeDisabled();
    await expect(page.getByRole("navigation",{name:"商家工作台导航"})).toHaveCount(0);
    await expectNoHorizontalPageOverflow(page);
  });
});
