import { expect, test } from "@playwright/test";

test("real-account entry does not hydrate legacy demo data before authentication", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("atelier.saved", JSON.stringify([1, 4, 6]));
    localStorage.setItem("atelier.orders", JSON.stringify([{ id: "#DEMO-ORDER" }]));
  });

  await page.goto("/");

  await expect(page.getByRole("heading", { name: "开始你的专属创作" })).toBeVisible();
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

  for (const label of ["首页", "创作", "展示", "市场", "我的"]) {
    const tab = page.getByRole("button", { name: label, exact: true });
    await expect(tab).toBeVisible();
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page");
  }

  expect(runtimeErrors).toEqual([]);
});

test("display three-view generation runs through queued jobs", async ({ page }) => {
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
      ? "/try-on/products/technical-shell-black.png"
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
  const generateAction = page.getByTestId("display-generate-action");
  await generateAction.click();

  await expect(generateAction).toHaveAttribute("aria-label", /取消当前生成/);
  await expect(generateAction).toHaveAttribute("aria-label", /^生成/);
  await expect(page.getByTestId("display-generation-status")).toHaveAttribute(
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
  await expect(page.getByTestId("ai-design-pipeline")).toBeVisible();
  await page.getByRole("button", { name: "切换模板" }).click();
  await expect(page.getByTestId("creative-template-picker")).toBeVisible();
  await page.getByRole("button", { name: "店铺", exact: true }).click();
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
      await route.fulfill({ json:{ items:[] } });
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
  await page.getByRole("button", { name: "店铺商品管理" }).click();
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
