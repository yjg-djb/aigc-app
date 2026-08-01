import { expect, test } from "@playwright/test";
import { expectNoSeriousAccessibilityViolations } from "./accessibility-helpers";

test("real-account entry does not hydrate legacy demo data before authentication", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("atelier.saved", JSON.stringify([1, 4, 6]));
    localStorage.setItem("atelier.orders", JSON.stringify([{ id: "#DEMO-ORDER" }]));
  });

  await page.goto("/");

  await expect(page.getByRole("img", { name: "IDO · 享你所想 · Make Ideas Real" })).toBeVisible();
  const userScopedKeys = await page.evaluate(() => (
    Object.keys(localStorage).filter(key => key.startsWith("atelier.v2.user%3A"))
  ));
  expect(userScopedKeys).toEqual([]);
});

test("demo app renders and the five primary tabs remain navigable", async ({ page }) => {
  const runtimeErrors: string[] = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));

  await page.goto("/?demo=1");
  await expect(page.locator("#root")).not.toBeEmpty();

  const tabs = [
    { label: "首页", id: null },
    { label: "创作", id: "create" },
    { label: "展示", id: "studio" },
    { label: "市场", id: "market" },
    { label: "我的", id: "profile" },
  ];
  for (const { label, id } of tabs) {
    const tab = page.getByRole("button", { name: label, exact: true });
    await expect(tab).toBeVisible();
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page");
    const url = new URL(page.url());
    expect(url.searchParams.get("demo")).toBe("1");
    expect(url.searchParams.get("tab")).toBe(id);
  }

  await page.goBack();
  await expect(page.getByRole("button", { name: "市场", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(new URL(page.url()).searchParams.get("tab")).toBe("market");

  await page.getByRole("button", { name: /^查看模板：/ }).first().click();
  const productHeading = page.locator("h1").first();
  await expect(productHeading).toBeVisible();
  const productTitle = await productHeading.textContent();
  const copiedProductUrl = page.url();
  expect(new URL(copiedProductUrl).searchParams.get("view")).toBe("product");
  expect(new URL(copiedProductUrl).searchParams.get("id")).toBeTruthy();

  await page.goto("/?demo=1");
  await page.goto(copiedProductUrl);
  await expect(page.getByRole("heading", { name: productTitle ?? "", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: productTitle ?? "", exact: true })).toBeVisible();

  expect(runtimeErrors).toEqual([]);
});

test("unified discovery search filters resources and keeps private history",async({ page })=>{
  const runtimeErrors:string[]=[];
  page.on("pageerror",error=>runtimeErrors.push(error.message));
  await page.goto("/?demo=1");
  await page.getByRole("button",{ name:"搜索内容" }).click();
  await expect(page.getByRole("search",{ name:"发现搜索面板" })).toBeVisible();
  await page.getByRole("button",{ name:"滑雪",exact:true }).click();
  await expect(page.getByText(/找到 \d+ 个结果/u)).toBeVisible();
  await page.getByRole("button",{ name:"商品",exact:true }).click();
  await expect(page.getByRole("button",{ name:"打开首个结果" })).toBeEnabled();
  await page.getByRole("button",{ name:"全部",exact:true }).click();
  await page.getByRole("button",{ name:"查看内容流" }).click();
  await expect(page.getByRole("search",{ name:"发现搜索面板" })).toBeHidden();
  await page.getByRole("button",{ name:"搜索内容" }).click();
  await page.getByRole("button",{ name:"清空搜索输入" }).click();
  await expect(page.getByText("最近搜索")).toBeVisible();
  await expect(page.getByRole("button",{ name:"滑雪",exact:true })).toHaveCount(1);
  expect(runtimeErrors).toEqual([]);
});

test("notification center supports filtering, privacy preferences, and bulk read",async({ page })=>{
  const runtimeErrors:string[]=[];
  page.on("pageerror",error=>runtimeErrors.push(error.message));
  await page.goto("/?demo=1&tab=profile");
  await page.getByRole("button",{ name:/^通知/ }).first().click();
  await expect(page.getByRole("heading",{ name:"消息中心" })).toBeVisible();
  await expect(page.getByText("3 条未读消息")).toBeVisible();
  await page.getByRole("button",{ name:"互动",exact:true }).click();
  await expect(page.getByText("Zhang Wei 收藏了你的作品")).toBeVisible();
  await page.getByRole("button",{ name:"通知偏好" }).click();
  const followPreference=page.getByRole("button",{ name:"新关注通知：有人关注你时提醒" });
  await followPreference.click();
  await expect(followPreference).toHaveAttribute("aria-pressed","false");
  await page.getByRole("button",{ name:"全部已读" }).click();
  await expect(page.getByText("消息已全部读完")).toBeVisible();
  await page.getByRole("button",{ name:/有人购买了你的作品/ }).click();
  await expect(page.getByRole("heading",{ name:"极简耳饰套装",exact:true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("view")).toBe("product");
  expect(new URL(page.url()).searchParams.get("id")).toBe("4");
  expect(runtimeErrors).toEqual([]);
});

test("account passport keeps profile, privacy, export, and deletion lifecycle account-scoped",async({ page })=>{
  const runtimeErrors:string[]=[];
  page.on("pageerror",error=>runtimeErrors.push(error.message));
  let analyticsConsent=false;
  let exportRequested=false;
  let deletionRequested=false;
  const accountCenter=()=>({
    profile:{ display_name:"E2E 用户",bio:"账号安全回归",avatar_url:null,avatar_object_path:null,version:3,account_status:deletionRequested?"deletion_scheduled":"active",updated_at:"2026-07-30T08:00:00.000Z" },
    preferences:{ auto_save_creations:true,publish_public_by_default:false,personalized_recommendations:true,analytics_consent:analyticsConsent,discoverable_profile:true,version:analyticsConsent?3:2,updated_at:"2026-07-30T08:00:00.000Z" },
    exports:exportRequested?[{ id:"11111111-1111-4111-8111-111111111111",status:"ready",format:"json",requested_at:"2026-07-30T08:00:00.000Z",completed_at:"2026-07-30T08:00:01.000Z",expires_at:"2026-07-31T08:00:01.000Z",size_bytes:2048,error_code:null }]:[],
    deletion:deletionRequested?{ id:"22222222-2222-4222-8222-222222222222",status:"scheduled",version:1,requested_at:"2026-07-30T08:00:00.000Z",scheduled_for:"2026-08-06T08:00:00.000Z",cancelled_at:null }:null,
  });
  await page.route(/\/api\/account(?:\/[^?]*)?(?:\?.*)?$/u,async route=>{
    const url=new URL(route.request().url());
    const method=route.request().method();
    if (url.pathname==="/api/account"&&method==="GET") return route.fulfill({ json:accountCenter() });
    if (url.pathname==="/api/account/preferences"&&method==="PATCH") {
      const input=route.request().postDataJSON();
      expect(input).toMatchObject({ expected_version:2,analytics_consent:true });
      analyticsConsent=true;
      return route.fulfill({ json:accountCenter().preferences });
    }
    if (url.pathname==="/api/account/exports"&&method==="POST") {
      exportRequested=true;
      return route.fulfill({ status:202,json:accountCenter().exports[0] });
    }
    if (url.pathname==="/api/account/deletion"&&method==="POST") {
      expect(route.request().postDataJSON()).toHaveProperty("idempotency_key");
      deletionRequested=true;
      return route.fulfill({ status:202,json:accountCenter().deletion });
    }
    return route.fulfill({ status:404,json:{ error:"E2E 未支持的账号动作" } });
  });

  await page.goto("/?demo=1&tab=profile");
  await page.getByRole("button",{ name:"设置" }).click();
  await expect(page.getByRole("dialog",{ name:"账号与隐私" })).toBeVisible();
  await expect(page.getByRole("heading",{ name:"账号护照" })).toBeVisible();
  const analytics=page.getByRole("button",{ name:/帮助改进产品/ });
  await analytics.click();
  await expect(analytics).toHaveAttribute("aria-pressed","true");
  await page.getByRole("button",{ name:"申请新的数据导出" }).click();
  await expect(page.getByText("可下载")).toBeVisible();
  await page.getByRole("button",{ name:"了解并申请注销" }).click();
  const confirm=page.getByRole("button",{ name:"确认排期" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel("输入注销账号确认").fill("注销账号");
  await confirm.click();
  await expect(page.getByText("注销已排期")).toBeVisible();
  expect(runtimeErrors).toEqual([]);
});

test("display three-view generation runs through queued jobs", async ({ page }) => {
  test.setTimeout(60_000);
  const runtimeErrors: string[] = [];
  const generationIds: string[] = [];
  const completedGenerationIds = new Set<string>();
  const sessionId = "11111111-1111-4111-8111-111111111111";
  page.on("pageerror", error => runtimeErrors.push(error.message));

  const job = (generationId: string) => ({
    generationId,
    status: completedGenerationIds.has(generationId) ? "completed" : "queued",
    mode: "live",
    model: "e2e-image-model",
    imageUrl: completedGenerationIds.has(generationId)
      ? "/try-on/products/technical-shell-black.webp"
      : null,
    retryable: false,
    createdAt: new Date().toISOString(),
    completedAt: completedGenerationIds.has(generationId)
      ? new Date().toISOString()
      : null,
  });
  const displaySession = () => ({
    sessionId,
    workKey: "9001",
    title: "E2E 三视图",
    productType: "服装",
    subjectKind: "person",
    scenePreset: "生活方式",
    status: generationIds.length === 3
      && generationIds.every(id => completedGenerationIds.has(id))
      ? "completed"
      : "active",
    generationIds: {
      ...(generationIds[0] ? { front:generationIds[0] } : {}),
      ...(generationIds[1] ? { side:generationIds[1] } : {}),
      ...(generationIds[2] ? { back:generationIds[2] } : {}),
    },
    angles: {
      ...(generationIds[0] ? { front:job(generationIds[0]) } : {}),
      ...(generationIds[1] ? { side:job(generationIds[1]) } : {}),
      ...(generationIds[2] ? { back:job(generationIds[2]) } : {}),
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  await page.route("**/api/ai/display/sessions**", async route => {
    const url = new URL(route.request().url());
    if (route.request().method() === "GET" && url.pathname.endsWith("/latest")) {
      await route.fulfill({ json:generationIds.length ? displaySession() : null });
      return;
    }
    if (route.request().method() === "POST" && url.pathname.endsWith("/sessions")) {
      const input = route.request().postDataJSON();
      expect(input.generationInput.referenceImage).toBeTruthy();
      generationIds.push("scene-e2e-front");
      await route.fulfill({ status:202, json:displaySession() });
      return;
    }
    if (route.request().method() === "POST" && url.pathname.includes("/angles/")) {
      generationIds.push(`scene-e2e-${url.pathname.split("/").pop()}`);
      await route.fulfill({ status:202, json:displaySession() });
      return;
    }
    await route.fulfill({ json:displaySession() });
  });
  await page.route("**/api/ai/generations/*", async route => {
    const generationId = new URL(route.request().url()).pathname.split("/").pop();
    if (!generationId) throw new Error("缺少 E2E 生成任务 ID");
    completedGenerationIds.add(generationId);
    await route.fulfill({
      json: job(generationId),
    });
  });

  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "展示", exact: true }).click();
  const studioPanel = page.getByTestId("main-tab-studio-panel");
  const generationStatus = page.getByTestId("display-generation-status");
  await studioPanel.evaluate(element => {
    element.setAttribute("data-persistence-marker", "display-background-task");
  });
  const generateAction = page.getByTestId("display-generate-action");
  await generateAction.click();

  await expect(generateAction).toHaveAttribute("aria-label", /取消当前生成/);
  await page.getByRole("button", { name: "市场", exact: true }).click();
  await expect(studioPanel).toBeHidden();
  await expect(studioPanel).toHaveAttribute(
    "data-persistence-marker",
    "display-background-task",
  );
  await expect.poll(() => generationIds.length, { timeout:15_000 }).toBe(3);
  await expect.poll(() => completedGenerationIds.size, { timeout:15_000 }).toBe(3);
  await expect(generationStatus).toHaveAttribute(
    "data-tooltip",
    /已生成/,
    { timeout: 15_000 },
  );
  await page.getByRole("button", { name: "展示", exact: true }).click();
  await expect(studioPanel).toBeVisible();
  await expect(studioPanel).toHaveAttribute(
    "data-persistence-marker",
    "display-background-task",
  );
  await expect(generateAction).toHaveAttribute("aria-label", /^生成/);
  await expect(generationStatus).toHaveAttribute(
    "data-tooltip",
    /已生成/,
    { timeout: 15_000 },
  );
  expect(generationIds).toHaveLength(3);
  await page.reload();
  await page.getByRole("button", { name: "展示", exact: true }).click();
  await expect(page.getByTestId("display-generation-status")).toHaveAttribute(
    "data-tooltip",
    /已生成/,
    { timeout: 15_000 },
  );
  expect(generationIds).toHaveLength(3);
  const localValues = await page.evaluate(() => Object.values(localStorage));
  expect(localValues.join("\n")).not.toContain("data:image");
  expect(localValues.join("\n")).not.toContain(sessionId);
  expect(runtimeErrors).toEqual([]);
});

test("creation workspace keeps merchant manufacturing boundaries out of the consumer UI", async ({ page }) => {
  const runtimeErrors: string[] = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));

  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "创作", exact: true }).click();

  await expect(page.getByTestId("create-hero")).toBeVisible();
  await expect(page.getByTestId("ai-design-pipeline")).toHaveCount(0);
  await expect(page.getByTestId("generation-budget-strip")).toBeVisible();
  await expect(page.locator("#create-prompt-count")).toHaveText("0/240");
  await page.getByRole("button", { name: "切换模板" }).click();
  await expect(page.getByTestId("creative-template-picker")).toBeVisible();
  await page.getByRole("button", { name: "店铺", exact: true }).click();
  await page.getByPlaceholder("搜索模板、品类、店铺或风格").fill("星月故事项链");
  await page.getByRole("button", { name: /星月故事项链/ }).click();
  await expect(page.getByRole("img", { name: "星月故事项链" })).toBeVisible();
  await page.getByRole("button", { name: "产品属性" }).click();
  await expect(page.getByTestId("creative-product-attributes")).toBeVisible();
  await page.getByRole("button", { name: "18K金", exact: true }).click();
  await page.getByPlaceholder("名字 / 日期 / 暗号").fill("E2E");
  await page.getByRole("button", { name: "应用属性" }).click();
  await expect(page.getByTestId("creative-product-attributes")).toHaveCount(0);
  await page.getByRole("button", { name: "产品属性" }).click();
  await expect(page.getByRole("button", { name: "18K金", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByPlaceholder("名字 / 日期 / 暗号")).toHaveValue("E2E");
  await page.getByRole("button", { name: "完成属性设置" }).click();
  await expect(page.getByRole("button", { name: "查看产品模板边界与生产能力" })).toHaveCount(0);
  await expect(page.getByText("固定结构 · AI 不可修改")).toHaveCount(0);
  await expect(page.getByText("当前可用生产能力")).toHaveCount(0);

  await page.waitForTimeout(300);
  const savedDraft = await page.evaluate(() => (
    JSON.parse(localStorage.getItem("atelier.v2.demo.createDraft") ?? "null")
  ));
  expect(savedDraft).toMatchObject({
    templateId: "necklace-moon",
    material: "18K金",
    engraving: "E2E",
  });
  await page.reload();
  await page.getByRole("button", { name: "创作", exact: true }).click();
  await expect(page.getByRole("img", { name: "星月故事项链" })).toBeVisible();
  await page.getByRole("button", { name: "产品属性" }).click();
  await expect(page.getByRole("button", { name: "18K金", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByPlaceholder("名字 / 日期 / 暗号")).toHaveValue("E2E");
  expect(runtimeErrors).toEqual([]);
});

test("failed AI generation can be retried before the applied work is persisted", async ({ page }) => {
  const template = {
    templateKey: "e2e-template",
    title: "E2E 产品模板",
    category: "饰品",
    baseModel: "标准饰品结构",
    fixedAttributes: [{ key:"structure", label:"核心结构", value:"保持现有结构" }],
    editableAttributes: [{ key:"color", label:"颜色", options:["银色","冰蓝"] }],
    manufacturingRules: {
      allowedProcesses: ["激光刻字"],
      forbiddenChanges: ["改变核心结构"],
      requiredMaterials: ["合金"],
      qualityChecks: ["边缘无锐角"],
    },
    source: "database",
  };
  const manufacturingProfile = {
    equipment: ["激光刻字机"],
    materials: ["合金"],
    process: ["激光刻字"],
    limitations: ["不可改变核心结构"],
    source: "merchant",
  };
  const context = {
    sessionId: "11111111-1111-4111-8111-111111111111",
    currentStage: "template_analysis",
    status: "active",
    template,
    manufacturingProfile,
    persistence: "database",
  };
  const validation = {
    producible: true,
    confidence: "high",
    passedChecks: ["保留核心结构", "已匹配激光刻字"],
    risks: [],
    requiredActions: ["量产前打样确认"],
    source: "rules",
  };
  const concept = {
    id: "direction-1",
    title: "可制造未来方向",
    summary: "在固定结构内调整银色与冰蓝视觉。",
    keywords: ["未来", "冰蓝"],
    palette: ["银色", "冰蓝"],
    designMoves: ["增加冰蓝局部视觉"],
    materialSuggestions: ["合金"],
    processSuggestions: ["激光刻字"],
    generationPrompt: "保持结构，增加冰蓝局部视觉",
    feasibility: validation,
  };
  let appliedGenerationId = "";
  let savedCreationPayload: Record<string, unknown> | null = null;
  let generationPhase: "idle" | "failed" | "processing" | "completed" = "idle";
  let retryPolls = 0;
  const generationId = "22222222-2222-4222-8222-222222222222";

  await page.route("**/api/ai/design/context", route => route.fulfill({
    json: { template, manufacturingProfile, persistence:"database" },
  }));
  await page.route("**/api/ai/design/sessions**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (route.request().method() === "GET") {
      if (generationPhase === "processing") {
        retryPolls += 1;
        if (retryPolls > 1) generationPhase = "completed";
      }
      const failed = generationPhase === "failed";
      const active = generationPhase === "processing";
      const completed = generationPhase === "completed";
      await route.fulfill({
        json: {
          ...context,
          intent: {},
          templateMatch: {
            supported: [],
            unsupported: [],
            appliedConstraints: [],
          },
          strategies: generationPhase === "idle" ? [] : [concept],
          finalDesign: failed
            ? {
                status:"failed",
                failedGenerationId:generationId,
                pendingStrategyId:concept.id,
                retryable:true,
              }
            : active
              ? {
                  status:"generating",
                  activeGenerationId:generationId,
                  pendingStrategyId:concept.id,
                }
              : completed
                ? {
                    status:"completed",
                    generationId,
                    imageUrl:"/try-on/products/jewelry/front.png",
                    mode:"demo",
                    strategyId:concept.id,
                    strategyTitle:concept.title,
                  }
                : {},
          generationJob: failed
            ? {
                generationId,
                status:"failed",
                mode:"demo",
                model:"demo-fallback",
                retryable:true,
                errorMessage:"图像服务暂时超时",
                createdAt:new Date().toISOString(),
              }
            : active
              ? {
                  generationId,
                  status:"processing",
                  mode:"demo",
                  model:"demo-fallback",
                  retryable:false,
                  createdAt:new Date().toISOString(),
                }
              : null,
          manufacturingValidation: completed ? validation : {},
        },
      });
      return;
    }
    if (pathname.endsWith("/intent")) {
      await route.fulfill({
        json: {
          ...context,
          currentStage: "template_matching",
          mode: "demo",
          intent: {
            style: "未来科技",
            colors: ["银色", "冰蓝"],
            emotion: "高级克制",
            usage: "日常佩戴",
            keywords: ["未来", "冰蓝"],
            requestedChanges: ["调整颜色"],
            summary: "未来科技感银色与冰蓝饰品",
          },
          needsClarification: false,
          nextQuestion: "",
        },
      });
      return;
    }
    if (pathname.endsWith("/strategies")) {
      await route.fulfill({
        json: {
          ...context,
          currentStage: "strategy_generation",
          mode: "demo",
          templateMatch: {
            supported: ["调整颜色"],
            unsupported: [],
            appliedConstraints: ["保持核心结构"],
          },
          strategies: [concept],
        },
      });
      return;
    }
    if (pathname.endsWith("/generate")) {
      expect(route.request().postDataJSON()).toMatchObject({
        strategyId:concept.id,
        idempotencyKey:expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        ),
      });
      generationPhase = "failed";
      await route.fulfill({
        status: 202,
        json: {
          generationId,
          status:"queued",
          mode:"demo",
          model:"demo-fallback",
          retryable:false,
          createdAt:new Date().toISOString(),
          sessionId:context.sessionId,
          strategy:concept,
        },
      });
      return;
    }
    if (pathname.endsWith("/retry")) {
      generationPhase = "processing";
      retryPolls = 0;
      await route.fulfill({
        status:202,
        json: {
          generationId,
          status:"queued",
          mode:"demo",
          model:"demo-fallback",
          retryable:false,
          createdAt:new Date().toISOString(),
          sessionId:context.sessionId,
          strategy:concept,
        },
      });
      return;
    }
    if (pathname.endsWith("/apply")) {
      const input = route.request().postDataJSON();
      appliedGenerationId = input.generationId;
      await route.fulfill({
        json: {
          ...context,
          currentStage: "completed",
          status: "completed",
          finalDesign: {
            generationId: input.generationId,
            imageUrl: "/try-on/products/jewelry/front.png",
            mode: "demo",
            status: "completed",
            strategyId: concept.id,
            strategyTitle: concept.title,
            appliedGenerationId: input.generationId,
            appliedAt: new Date().toISOString(),
          },
          manufacturingValidation: validation,
        },
      });
      return;
    }
    if (pathname.endsWith("/reset")) {
      appliedGenerationId = "";
      await route.fulfill({
        json: {
          ...context,
          currentStage: "strategy_generation",
          status: "active",
          finalDesign: {
            versions: [],
            appliedGenerationId: null,
            appliedAt: null,
          },
          manufacturingValidation: null,
        },
      });
      return;
    }
    await route.fulfill({ status:201, json:context });
  });
  await page.route("**/api/creations", async route => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        json: {
          items: savedCreationPayload
            ? [{ id:context.sessionId, status:"completed", payload:savedCreationPayload }]
            : [],
        },
      });
      return;
    }
    savedCreationPayload = route.request().postDataJSON().payload;
    await route.fulfill({
      json: {
        id: context.sessionId,
        status: "completed",
        payload: savedCreationPayload,
      },
    });
  });
  let privateCreationReads = 0;
  await page.route(`**/api/creations/${context.sessionId}`, async route => {
    expect(route.request().method()).toBe("GET");
    privateCreationReads += 1;
    await route.fulfill({
      json: {
        id: context.sessionId,
        status: "completed",
        payload: savedCreationPayload,
      },
    });
  });

  await page.goto("/?demo=1");
  await page.getByRole("button", { name:"创作", exact:true }).click();
  await page.getByRole("textbox", { name:"描述创作想法" }).fill("未来科技感，银色和冰蓝");
  await page.getByRole("button", { name:"发送给 AI" }).click();
  await expect(page.getByText("我已完成设计适配，下面是三个可以继续深化的方向。")).toBeVisible();
  await expect(page.getByText("模板与制造边界")).toHaveCount(0);
  await expect(page.getByText("激光刻字", { exact:true })).toHaveCount(0);
  await page.getByRole("button", { name:/A 可制造未来方向/ }).click();
  await expect(page.getByRole("button", { name:"重试生成" })).toBeVisible();
  await page.getByRole("button", { name:"重试生成" }).click();
  await page.getByRole("button", { name:"市场", exact:true }).click();
  await expect(page.getByTestId("main-tab-create-panel")).toBeHidden();
  await expect.poll(() => generationPhase, { timeout:10_000 }).toBe("completed");
  await page.getByRole("button", { name:"创作", exact:true }).click();
  await expect(page.getByRole("button", { name:"应用到产品" })).toBeVisible();
  await page.getByRole("button", { name:"应用到产品" }).click();

  await expect(page.getByRole("button", { name:"已应用" })).toBeVisible();
  expect(appliedGenerationId).toBe(generationId);

  await page.getByRole("button", { name:"回到上一版" }).click();
  await expect(page.getByRole("button", { name:"回到上一版" })).toHaveCount(0);
  await expect(page.getByRole("button", { name:"应用到产品" })).toBeVisible();
  expect(appliedGenerationId).toBe("");

  await page.getByRole("button", { name:"应用到产品" }).click();
  await expect(page.getByRole("button", { name:"已应用" })).toBeVisible();
  expect(appliedGenerationId).toBe(generationId);

  await page.getByRole("button", { name:"完成创作" }).click();
  await expect(page.getByRole("heading", { name:"产品信息" })).toBeVisible();
  expect(savedCreationPayload).toMatchObject({
    designSessionId: context.sessionId,
    generationId: appliedGenerationId,
  });
  expect(page.url()).toContain(`view=creation&id=${context.sessionId}`);

  await page.reload();
  await expect(page.getByRole("heading", { name:"产品信息" })).toBeVisible();
  expect(privateCreationReads).toBe(1);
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
  await page.getByRole("button", { name: "商家工作台" }).click();
  await expect(page.getByTestId("merchant-workbench")).toBeVisible();
  await page.getByRole("navigation", { name:"商家工作台导航" }).getByRole("button", { name:/商品/ }).click();
  await page.getByRole("button", { name: "维护制造能力与生产限制" }).click();

  await expect(page.getByText("档案尚未启用")).toBeVisible();
  const activateButton = page.getByRole("button", { name: "确认并启用" });
  await expect(activateButton).toBeDisabled();

  const fields = page.locator("textarea");
  await fields.nth(0).fill("数码印花机");
  await fields.nth(1).fill("三层防水面料");
  await fields.nth(2).fill("数码印花");
  await fields.nth(3).fill("不可改变整体版型");
  await fields.nth(4).fill("图案避开压胶线");
  await expect(activateButton).toBeEnabled();

  await page.getByRole("button", { name: "保存草稿" }).click();
  await expect(page.getByText("制造能力档案已保存为草稿，不会用于生产判断")).toBeVisible();
});

test("merchant product template stays draft until product and manufacturing boundaries pass", async ({ page }) => {
  const product = {
    id: "product-template-e2e",
    store_id: "store-e2e",
    name: "城市滑雪服",
    category: "滑雪装备",
    resource_type: "product",
    description: "可定制滑雪服",
    cover_url: "",
    gallery: [],
    base_price: 1999,
    currency: "CNY",
    customizable: true,
    customization_schema: {},
    status: "active",
    metadata: {},
  };
  const profile = {
    id: "profile-e2e",
    shop_id: "store-e2e",
    equipment: ["数码印花机"],
    materials: ["三层防水面料"],
    process: ["数码印花"],
    limitations: ["不可改变整体版型"],
    status: "active",
  };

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
  await page.route("**/api/merchant/products", route => route.fulfill({
    json: { items: [product] },
  }));
  await page.route("**/api/merchant/products/product-template-e2e/template", async route => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        json: {
          product,
          template: null,
          manufacturingProfile: profile,
        },
      });
      return;
    }
    const input = route.request().postDataJSON();
    await route.fulfill({
      json: {
        product,
        template: {
          id: "template-e2e",
          store_id: "store-e2e",
          product_id: product.id,
          template_key: `merchant-product:${product.id}`,
          category: product.category,
          version: 1,
          ...input,
        },
      },
    });
  });

  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "市场", exact: true }).click();
  await page.getByRole("button", { name: "商家工作台" }).click();
  await expect(page.getByTestId("merchant-workbench")).toBeVisible();
  await page.getByRole("navigation", { name:"商家工作台导航" }).getByRole("button", { name:/商品/ }).click();
  await page.getByRole("button", { name: "模板", exact: true }).click();

  await expect(page.getByText("模板尚未启用")).toBeVisible();
  const activateButton = page.getByRole("button", { name: "确认并启用" });
  await expect(activateButton).toBeDisabled();

  await page.getByLabel("基础型号").fill("三层防水运动版型");
  await page.getByLabel("固定属性 · AI 不可修改").fill("基础版型｜保留现有运动版型");
  await page.getByLabel("可编辑属性 · 允许选项").fill("颜色｜炭黑、冰蓝");
  await page.getByLabel("本模板可用工艺").fill("数码印花");
  await page.getByLabel("本模板必需材料").fill("三层防水面料");
  await page.getByLabel("禁止变更").fill("不可改变整体版型");
  await page.getByLabel("质检要求").fill("图案避开压胶线");

  await expect(activateButton).toBeEnabled();
  await page.getByRole("button", { name: "保存草稿" }).click();
  await expect(page.getByText("商品模板已保存为草稿，不会被 AI 创作读取")).toBeVisible();
  await page.getByRole("button", { name: "确认并启用" }).click();
  await expect(page.getByText("商品模板已启用，AI 创作会严格使用这套产品边界")).toBeVisible();
});

test("merchant submits a complete category-bound product into an exact review version", async ({ page }) => {
  const category = {
    id:"category-lifecycle-e2e",
    parent_id:null,
    name:"服装",
    slug:"clothing-lifecycle",
    allows_products:true,
    status:"active",
    sort_order:1,
    attributes:[
      { id:"attr-size", category_id:"category-lifecycle-e2e", key:"size", label:"销售尺码", layer:"sales", value_type:"select", required:true, unit:null, options:["M"], applies_to_descendants:false, status:"active", sort_order:1 },
      { id:"attr-material", category_id:"category-lifecycle-e2e", key:"material", label:"面料与材质", layer:"display", value_type:"text", required:true, unit:null, options:[], applies_to_descendants:false, status:"active", sort_order:2 },
      { id:"attr-process", category_id:"category-lifecycle-e2e", key:"production_process", label:"生产工艺", layer:"manufacturing", value_type:"text", required:true, unit:null, options:[], applies_to_descendants:false, status:"active", sort_order:3 },
    ],
  };
  let submittedProduct: Record<string, unknown> | null = null;
  let merchantProducts: Array<Record<string, unknown>> = [];

  await page.route("**/api/merchant/store", route => route.fulfill({
    json:{
      store:{
        id:"store-lifecycle-e2e",
        name:"生命周期店铺",
        slug:"lifecycle-store",
        store_type:"merchant",
        status:"active",
      },
    },
  }));
  await page.route("**/api/product-categories", route => route.fulfill({ json:{ items:[category] } }));
  await page.route("**/api/merchant/policy-options", route => route.fulfill({ json:{ brands:[],licenses:[] } }));
  await page.route("**/api/merchant/products", route => route.fulfill({ json:{ items:merchantProducts } }));
  await page.route("**/api/products", async route => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    submittedProduct = route.request().postDataJSON();
    const product = {
      id:"product-lifecycle-e2e",
      store_id:"store-lifecycle-e2e",
      ...submittedProduct,
      created_at:"2026-07-31T08:00:00.000Z",
      updated_at:"2026-07-31T08:00:00.000Z",
      current_review_version_id:"review-lifecycle-v1",
      review_version:{
        id:"review-lifecycle-v1",
        product_id:"product-lifecycle-e2e",
        store_id:"store-lifecycle-e2e",
        version:1,
        status:"pending",
        snapshot:{ product:submittedProduct,variants:[],template:null },
        submitted_at:"2026-07-31T08:00:00.000Z",
        changes:[],
      },
    };
    merchantProducts = [product];
    await route.fulfill({ json:product });
  });

  await page.goto("/?demo=1");
  await page.getByRole("button", { name:"市场", exact:true }).click();
  await page.getByRole("button", { name:"商家工作台" }).click();
  await page.getByRole("navigation", { name:"商家工作台导航" }).getByRole("button", { name:/商品/ }).click();
  await page.getByRole("button", { name:"新增商品" }).click();

  await expect(page.getByTestId("store-product-editor")).toBeVisible();
  const submitButton = page.getByRole("button", { name:"提交平台审核" });
  await expect(submitButton).toBeDisabled();
  await page.getByLabel("商品名称").fill("生命周期城市夹克");
  await page.getByLabel("商品价格").fill("899");
  await page.getByLabel("商品主图 URL").fill("https://example.com/lifecycle-jacket.webp");
  await page.getByLabel("销售尺码").selectOption("M");
  await page.getByLabel("面料与材质").fill("再生防水面料");
  await page.getByLabel("生产工艺").fill("压胶车缝");
  await expect(submitButton).toBeEnabled();
  await submitButton.click();

  await expect(page.getByText("商品已提交平台审核")).toBeVisible();
  await expect(page.getByText("审核版本 V1 · 商品/规格/模板已锁定")).toBeVisible();
  expect(submittedProduct).toMatchObject({
    name:"生命周期城市夹克",
    status:"pending_review",
    category:"服装",
    category_id:"category-lifecycle-e2e",
    base_price:899,
    catalog_attributes:{
      size:"M",
      material:"再生防水面料",
      production_process:"压胶车缝",
    },
  });
  expect(submittedProduct).toHaveProperty("idempotency_key");
});

test("merchant product heavy modules load only after their matching action", async ({ page }) => {
  const product = {
    id:"product-lazy-gate",
    store_id:"store-lazy-gate",
    name:"按需加载验证夹克",
    category:"服装",
    category_id:"category-lazy-gate",
    resource_type:"product",
    description:"用于验证商品重模块只在用户实际使用时下载。",
    cover_url:"",
    base_price:699,
    currency:"CNY",
    status:"draft",
    sku:"LAZY-GATE-001",
    catalog_attributes:{},
    created_at:"2026-07-31T09:00:00.000Z",
    updated_at:"2026-07-31T09:00:00.000Z",
  };
  const category = {
    id:"category-lazy-gate",
    parent_id:null,
    name:"服装",
    slug:"clothing-lazy-gate",
    allows_products:true,
    status:"active",
    sort_order:1,
    attributes:[],
  };
  const moduleWasLoaded = (moduleName:string) => page.evaluate(name => (
    performance.getEntriesByType("resource").some(entry => entry.name.includes(name))
  ),moduleName);

  await page.route("**/api/merchant/store", route => route.fulfill({
    json:{ store:{ id:"store-lazy-gate",name:"模块门禁店铺",slug:"lazy-gate-store",store_type:"merchant",status:"active" } },
  }));
  await page.route("**/api/product-categories", route => route.fulfill({ json:{ items:[category] } }));
  await page.route("**/api/merchant/policy-options", route => route.fulfill({ json:{ brands:[],licenses:[] } }));
  await page.route("**/api/merchant/products", route => route.fulfill({ json:{ items:[product] } }));
  await page.route("**/api/merchant/products/product-lazy-gate/variants", route => route.fulfill({ json:{ items:[] } }));

  await page.goto("/?demo=1");
  await page.getByRole("button", { name:"市场",exact:true }).click();
  await page.getByRole("button", { name:"商家工作台" }).click();
  await page.getByRole("navigation", { name:"商家工作台导航" }).getByRole("button", { name:/商品/ }).click();
  await expect(page.getByText("按需加载验证夹克")).toBeVisible();

  expect(await moduleWasLoaded("StoreProductEditor.tsx")).toBe(false);
  expect(await moduleWasLoaded("StoreProductImportCenter.tsx")).toBe(false);
  expect(await moduleWasLoaded("StoreVariantCombinationGenerator.tsx")).toBe(false);

  await page.getByRole("button", { name:"新增商品" }).click();
  await expect(page.getByTestId("store-product-editor")).toBeVisible();
  await expect.poll(() => moduleWasLoaded("StoreProductEditor.tsx")).toBe(true);
  expect(await moduleWasLoaded("StoreProductImportCenter.tsx")).toBe(false);
  expect(await moduleWasLoaded("StoreVariantCombinationGenerator.tsx")).toBe(false);

  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name:"返回商品列表" }).click();
  await expect(page.getByRole("button", { name:"批量导入" })).toBeVisible();
  await page.getByRole("button", { name:"批量导入" }).click();
  await expect(page.getByTestId("product-import-center")).toBeVisible();
  await expect.poll(() => moduleWasLoaded("StoreProductImportCenter.tsx")).toBe(true);
  expect(await moduleWasLoaded("StoreVariantCombinationGenerator.tsx")).toBe(false);

  await page.getByRole("button", { name:"返回商品列表" }).click();
  await page.getByRole("button", { name:"规格",exact:true }).click();
  await expect(page.getByRole("heading", { name:"规格与库存" })).toBeVisible();
  expect(await moduleWasLoaded("StoreVariantCombinationGenerator.tsx")).toBe(false);
  await page.getByRole("button", { name:"批量生成组合" }).click();
  await expect(page.getByTestId("variant-combination-generator")).toBeVisible();
  await expect.poll(() => moduleWasLoaded("StoreVariantCombinationGenerator.tsx")).toBe(true);
});

test("consumer cart checkout creates a server-priced order and clears purchased lines", async ({ page }) => {
  const orderResourceId = "11111111-1111-4111-8111-111111111111";
  const product = {
    id: "product-commerce-e2e",
    store_id: "store-commerce-e2e",
    sku: "RING-E2E",
    name: "E2E 云纹银戒",
    category: "戒指",
    resource_type: "product",
    description: "用于交易闭环回归的测试商品",
    cover_url: "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
    gallery: [],
    base_price: 680,
    currency: "CNY",
    customizable: false,
    customization_schema: {},
    status: "active",
    metadata: {
      material: "925银",
      size: "12号",
      source: "E2E 测试店",
      source_type: "merchant",
      label: "现货",
    },
    product_variants: [],
  };
  const address = {
    id: "address-commerce-e2e",
    recipient: "测试收货人",
    phone: "13800000000",
    province: "上海市",
    city: "上海市",
    district: "静安区",
    detail: "测试路 1 号",
    is_default: true,
  };
  let cartQuantity = 1;
  let submittedOrder: Record<string, unknown> | null = null;
  const submissionKeys:string[]=[];
  const order = () => ({
    id: orderResourceId,
    order_no: "E2E20260726001",
    user_id: "user-commerce-e2e",
    address_id: address.id,
    status: "pending_payment",
    payment_status: "unpaid",
    subtotal: 680 * cartQuantity,
    shipping_fee: 0,
    discount: 0,
    total: 680 * cartQuantity,
    currency: "CNY",
    note: "支付偏好：微信支付",
    created_at: "2026-07-26T08:00:00.000Z",
    addresses: address,
    order_items: [{
      id: "order-item-commerce-e2e",
      product_id: product.id,
      store_id: product.store_id,
      product_name: product.name,
      product_image: product.cover_url,
      sku: product.sku,
      unit_price: product.base_price,
      quantity: cartQuantity,
      customization: { material:"925银", size:"12号" },
      line_total: product.base_price * cartQuantity,
    }],
    order_fulfillments: [{
      id: "fulfillment-commerce-e2e",
      order_id: orderResourceId,
      store_id: product.store_id,
      store_name: "E2E 测试店",
      status: "pending_payment",
      subtotal: product.base_price * cartQuantity,
      currency: "CNY",
      created_at: "2026-07-26T08:00:00.000Z",
      updated_at: "2026-07-26T08:00:00.000Z",
    }],
  });

  await page.route("**/api/creations", route => route.fulfill({ json:{ items:[] } }));
  await page.route("**/api/products", route => route.fulfill({ json:{ items:[product] } }));
  await page.route("**/api/products/*/detail*", route => route.fulfill({ json:{
    product,
    commerce:{
      delivery_min_days:2,
      delivery_max_days:5,
      after_sales_summary:"质量问题可申请售后复核",
      shipping_method:"标准可追踪配送",
      shipping_fee:0,
      price_version:"22222222-2222-4222-8222-222222222222",
      price_updated_at:"2026-07-26T08:00:00.000Z",
      checked_at:"2026-07-26T08:00:00.000Z",
    },
    reviews:{ average:0, total:0, items:[], next_cursor:null },
  } }));
  await page.route("**/api/merchant/store", route => route.fulfill({
    status: 403,
    json: { error:"当前账号没有店铺" },
  }));
  await page.route("**/api/favorites", route => route.fulfill({ json:{ items:[] } }));
  await page.route("**/api/cart**", async route => {
    const url = new URL(route.request().url());
    if (route.request().method() === "GET") {
      await route.fulfill({ json:{ items:[] } });
      return;
    }
    if (route.request().method() === "POST" && url.pathname.endsWith("/api/cart")) {
      const input = route.request().postDataJSON();
      expect(input).toMatchObject({ productId:product.id, quantity:1 });
      await route.fulfill({
        json: {
          id: "cart-commerce-e2e",
          product_id: product.id,
          quantity: 1,
        },
      });
      return;
    }
    if (route.request().method() === "PATCH" && url.pathname.endsWith("/cart/cart-commerce-e2e")) {
      const input = route.request().postDataJSON();
      cartQuantity = input.quantity;
      await route.fulfill({
        json: {
          id: "cart-commerce-e2e",
          product_id: product.id,
          quantity: cartQuantity,
        },
      });
      return;
    }
    await route.fulfill({ status:405, json:{ error:"E2E 未支持的购物车动作" } });
  });
  await page.route("**/api/addresses", route => route.fulfill({ json:{ items:[address] } }));
  await page.route("**/api/orders/preflight", async route => {
    const input = route.request().postDataJSON();
    expect(input.items).toHaveLength(1);
    expect(input.items[0]).toMatchObject({ product_id:product.id, quantity:2 });
    await route.fulfill({ json:{
      ready:true,
      checked_at:"2026-07-26T08:00:00.000Z",
      currency:"CNY",
      subtotal:1360,
      shipping_fee:0,
      total:1360,
      lines:[{
        line_key:input.items[0].line_key,
        product_id:product.id,
        variant_id:null,
        status:"ready",
        code:null,
        message:null,
        quantity:2,
        unit_price:680,
        line_total:1360,
        stock:null,
        price_version:"22222222-2222-4222-8222-222222222222",
        delivery_min_days:2,
        delivery_max_days:5,
        after_sales_summary:"质量问题可申请售后复核",
        shipping_method:"标准可追踪配送",
        shipping_fee:0,
      }],
    } });
  });
  await page.route("**/api/orders", async route => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json:{ items:submittedOrder ? [order()] : [] } });
      return;
    }
    const submittedPayload=route.request().postDataJSON() as Record<string,unknown>;
    submittedOrder = submittedPayload;
    expect(submittedPayload).toEqual({
      items: [{
        product_id: product.id,
        quantity: 2,
        expected_price_version:"22222222-2222-4222-8222-222222222222",
        customization: {
          material: "925银",
          size: "12号",
        },
      }],
      addressId: address.id,
      idempotencyKey: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
      note: "支付偏好：微信支付",
    });
    expect(submittedPayload).not.toHaveProperty("total");
    expect(submittedPayload).not.toHaveProperty("price");
    submissionKeys.push(String(submittedPayload.idempotencyKey));
    if (submissionKeys.length === 1) {
      await route.abort("failed");
      return;
    }
    expect(submissionKeys[1]).toBe(submissionKeys[0]);
    await route.fulfill({ json:order() });
  });
  let privateOrderReads = 0;
  await page.route(`**/api/orders/${orderResourceId}`, async route => {
    expect(route.request().method()).toBe("GET");
    privateOrderReads += 1;
    await route.fulfill({ json:order() });
  });

  await page.goto("/?demo=1");
  await page.getByRole("button", { name:"市场", exact:true }).click();
  await page.getByRole("textbox", { name:"搜索产品模板、风格或品牌" }).fill(product.name);
  await page.getByRole("button", { name:`查看模板：${product.name}` }).click();
  await expect(page.getByRole("heading", { name:product.name })).toBeVisible();
  await page.getByRole("button", { name:"加入购物车" }).click();
  await expect(page.getByText("已加入购物车并同步")).toBeVisible();
  await page.getByRole("button", { name:"返回上一页" }).click();

  await page.getByRole("button", { name:"购物车", exact:true }).click();
  await page.getByRole("button", { name:`增加数量：${product.name}` }).click();
  await expect(page.getByLabel(`${product.name} 数量 2`)).toBeVisible();
  await page.getByRole("button", { name:"去结算" }).click();

  await expect(page.getByRole("heading", { name:"确认订单" })).toBeVisible();
  await expect(page.getByText("测试收货人")).toBeVisible();
  await expectNoSeriousAccessibilityViolations(page);
  await page.getByRole("button", { name:"我已确认定制规格、制作周期与售后说明" }).click();
  await page.getByRole("button", { name:"提交订单" }).click();

  await expect(page.getByText(/再次提交会核对原订单，不会重复下单/u)).toBeVisible();
  await expect(page.getByRole("heading", { name:"确认订单" })).toBeVisible();
  await page.getByRole("button", { name:"提交订单" }).click();

  await expect(page.getByRole("heading", { name:"订单详情" })).toBeVisible();
  await expect(page.getByText("#E2E20260726001")).toBeVisible();
  await expect(page.getByText("¥680 × 2")).toBeVisible();
  expect(submittedOrder).not.toBeNull();
  expect(submissionKeys).toHaveLength(2);
  expect(new Set(submissionKeys).size).toBe(1);

  expect(page.url()).toContain(`view=order&id=${orderResourceId}`);
  await page.reload();
  await expect(page.getByText("#E2E20260726001")).toBeVisible();
  expect(privateOrderReads).toBe(1);

  await page.getByRole("button", { name:"我的订单" }).click();
  await expect(page.getByText("#E2E20260726001")).toBeVisible();
  await page.getByRole("button", { name:"市场", exact:true }).click();
  await page.getByRole("button", { name:"购物车", exact:true }).click();
  await expect(page.getByText("购物车还是空的")).toBeVisible();
});

test("merchant fulfillment uses the store-scoped endpoint without exposing platform controls", async ({ page }) => {
  const store = {
    id: "store-fulfillment-e2e",
    name: "E2E 订单测试店",
    slug: "e2e-fulfillment-store",
    store_type: "merchant",
    status: "active",
  };
  let fulfillment = {
    id: "fulfillment-merchant-e2e",
    order_id: "order-merchant-e2e",
    store_id: store.id,
    store_name: store.name,
    status: "paid" as "paid" | "processing",
    production_stage: "awaiting_materials" as "awaiting_materials" | "materials_ready",
    subtotal: 860,
    currency: "CNY",
    tracking_carrier: null,
    tracking_no: null,
    merchant_note: null as string | null,
    consumer_note: "",
    created_at: "2026-07-26T08:00:00.000Z",
    updated_at: "2026-07-26T08:00:00.000Z",
    orders: {
      id: "order-merchant-e2e",
      order_no: "E2E-MERCHANT-001",
      user_id: "buyer-e2e",
      note: "请使用环保包装",
      currency: "CNY",
      payment_status: "paid",
      created_at: "2026-07-26T08:00:00.000Z",
      addresses: {
        recipient: "店铺订单买家",
        phone: "13900000000",
        province: "浙江省",
        city: "杭州市",
        district: "西湖区",
        detail: "测试路 2 号",
      },
    },
    order_items: [{
      id: "merchant-order-item-e2e",
      product_id: "merchant-product-e2e",
      store_id: store.id,
      fulfillment_id: "fulfillment-merchant-e2e",
      product_name: "E2E 店铺滑雪服",
      product_image: "/product-assets/fashion-collection/ski-lava-ridge.webp",
      sku: "SKI-E2E",
      unit_price: 860,
      quantity: 1,
      customization: {},
      line_total: 860,
    }],
  };
  let merchantAction: Record<string, unknown> | null = null;
  const adminRequests: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname.startsWith("/api/admin/")) adminRequests.push(request.url());
  });

  await page.route("**/api/merchant/store", route => route.fulfill({ json:{ store } }));
  await page.route("**/api/merchant/orders**", async route => {
    const url = new URL(route.request().url());
    if (route.request().method() === "GET") {
      await route.fulfill({ json:{ items:[fulfillment] } });
      return;
    }
    expect(url.pathname).toBe(`/api/merchant/orders/${fulfillment.id}`);
    const input = route.request().postDataJSON() as Record<string, unknown>;
    merchantAction = input;
    fulfillment = {
      ...fulfillment,
      status: "processing",
      production_stage: "materials_ready",
      merchant_note: String(input.internal_note || ""),
      consumer_note: String(input.consumer_note || ""),
      updated_at: "2026-07-26T08:05:00.000Z",
    };
    await route.fulfill({ json:fulfillment });
  });

  await page.goto("/?demo=1");
  await page.getByRole("button", { name:"市场", exact:true }).click();
  await expect(page.getByRole("button", { name:"商家工作台" })).toBeVisible();
  await expect(page.getByRole("button", { name:"平台订单管理" })).toHaveCount(0);
  await expect(page.getByRole("button", { name:"平台店铺审核" })).toHaveCount(0);
  await expect(page.getByRole("button", { name:"平台商品审核" })).toHaveCount(0);

  await page.getByRole("button", { name:"商家工作台" }).click();
  await expect(page.getByTestId("merchant-workbench")).toBeVisible();
  await page.getByRole("navigation", { name:"商家工作台导航" }).getByRole("button", { name:/订单/ }).click();
  await expect(page.getByRole("heading", { name:"店铺订单" })).toBeVisible();
  await page.getByRole("button", { name:/E2E-MERCHANT-001/ }).click();
  await expect(page.getByText(`本页只包含 ${store.name} 的商品`)).toBeVisible();
  await page.getByPlaceholder("买家可见进度说明（会展示在订单详情）").fill("面料已核验，准备开始制作");
  await page.getByPlaceholder("商家内部备注（买家不可见）").fill("已核对本店生产资料");
  await page.getByRole("button", { name:"完成备料" }).click();

  await expect(page.getByText("店铺订单状态已更新")).toBeVisible();
  await expect(page.getByRole("button", { name:"开始生产" })).toBeVisible();
  expect(merchantAction).toEqual({
    action: "mark_materials_ready",
    idempotencyKey: expect.stringMatching(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    ),
    internal_note: "已核对本店生产资料",
    consumer_note: "面料已核验，准备开始制作",
    tracking_carrier: "",
    tracking_no: "",
  });
  expect(adminRequests).toEqual([]);
});

test("opens the consolidated platform administration center in explicit demo mode", async ({ page }) => {
  await page.goto("/?demo=1&platform=1&tab=market&view=platform");

  await expect(page.getByRole("heading", { name:"平台管理中心" })).toBeVisible();
  await expect(page.getByText("双重验证已完成")).toBeVisible();
  const navigation = page.getByRole("navigation", { name:"平台管理模块" });
  await expect(navigation).toBeVisible();
  await navigation.getByRole("button", { name:/商家/ }).click();

  await expect(page).toHaveURL(/view=platform.*section=merchants/);
  await expect(page.getByRole("heading", { name:"平台商家治理" })).toBeVisible();
  await page.getByRole("button",{ name:"即将到期" }).click();
  await page.getByRole("button",{ name:/NOVA 设计商店/ }).click();
  await expect(page.getByRole("heading",{ name:"申请资料" })).toBeVisible();
  await expect(page.getByText(/年度资质复核通过/)).toBeVisible();
  await expect(page.getByText("已加载 2 条")).toBeVisible();
  await page.getByRole("button",{ name:"返回商家列表" }).click();

  await navigation.getByRole("button", { name:/商品/ }).click();
  await expect(page.getByRole("heading", { name:"平台商品治理" })).toBeVisible();
  await page.getByRole("button", { name:"查看模块化城市机能夹克" }).click();
  await expect(page.getByRole("heading", { name:"V3 对比 V2" })).toBeVisible();
  await page.getByRole("button", { name:"返回商品审核列表" }).click();
  await page.getByRole("button", { name:"已下架" }).click();
  await page.getByRole("button", { name:"查看联名印花针织衫" }).click();
  await expect(page.getByText("已取得品牌方续期授权，补充文件正在归档，请平台复核。")).toBeVisible();

  await navigation.getByRole("button", { name:/市场/ }).click();
  await expect(page).toHaveURL(/view=platform.*section=market/);
  await expect(page.getByRole("heading", { name:"市场运营" })).toBeVisible();
  await page.getByRole("button", { name:/新草稿/ }).click();
  await page.getByRole("button", { name:"预览" }).click();
  await expect(page.getByText("PUBLIC MARKET PREVIEW")).toBeVisible();

  await navigation.getByRole("button", { name:/内容/ }).click();
  await expect(page).toHaveURL(/view=platform.*section=content/);
  await expect(page.getByRole("heading", { name:"内容安全中心" })).toBeVisible();

  await navigation.getByRole("button", { name:/AI/ }).click();
  await expect(page).toHaveURL(/view=platform.*section=ai/);
  await expect(page.getByRole("heading", { name:"AI 运营中心" })).toBeVisible();
  await expect(page.getByText("AI 服务运行正常")).toBeVisible();

  await navigation.getByRole("button", { name:/权限/ }).click();
  await expect(page).toHaveURL(/view=platform.*section=roles/);
  await expect(page.getByRole("heading", { name:"管理员与权限" })).toBeVisible();
  await expect(page.getByRole("button", { name:"分配管理员角色" })).toBeVisible();
  await page.getByRole("button", { name:"已撤销" }).click();
  await expect(page.getByText("财务运营 B")).toBeVisible();
  await expect(page.getByText("平台主管理员")).toHaveCount(0);
  await page.getByRole("button", { name:"备用接管",exact:true }).click();
  await expect(page.getByRole("heading", { name:"创建预授权接管计划" })).toBeVisible();
  await page.getByRole("button", { name:"可接管",exact:true }).click();
  await expect(page.getByText("备用管理员 C")).toBeVisible();
  await expect(page.getByText("已预授权")).toBeVisible();
  await page.getByRole("button", { name:"已过期",exact:true }).click();
  await expect(page.getByText("当前筛选没有备用接管计划")).toBeVisible();

  await navigation.getByRole("button", { name:/品牌/ }).click();
  await expect(page).toHaveURL(/view=platform.*section=policies/);
  await expect(page.getByRole("heading", { name:"品牌、授权与规则中心" })).toBeVisible();
  await expect(page.getByText("IDO",{exact:true})).toBeVisible();
  await page.getByRole("button", { name:/IP 授权/ }).click();
  await expect(page.getByText(/私有凭证已归档/)).toBeVisible();
  await expect(page.getByText(/ip-license-evidence/)).toHaveCount(0);
  await page.getByRole("button", { name:"有效",exact:true }).click();
  await expect(page.getByText("IDO 城市机能系列")).toBeVisible();
  await page.getByRole("button", { name:/敏感规则/ }).click();
  await page.getByRole("button", { name:"启用",exact:true }).click();
  await expect(page.getByText("一比一复刻")).toBeVisible();
  await expect(page.getByText("处置：拦截")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
