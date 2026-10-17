// Build cases.json for the paid model comparison with the server's own compile functions.
// Local only: no network, no model call. Run: node ops/model-comparison-20261017/prepare-cases.mjs
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { compileDesignerGeneration } from "../../server/context/designer-generation.ts";
import { designerGenerationProductType } from "../../server/context/designer-product-type.ts";
import { tryOnSlot } from "../../server/context/display-try-on.ts";
import { manufacturingConstraintLines, resolveManufacturingConstraints } from "../../server/context/manufacturing-constraints.ts";

const here = new URL(".", import.meta.url);
const catalog = JSON.parse(readFileSync(new URL("../../scripts/experience-catalog/catalog-manifest.json", here), "utf8"));
const plan = JSON.parse(readFileSync(new URL("../../scripts/experience-catalog/manufacturing-plan.json", here), "utf8"));
const ORIGIN = "https://staging.fcztcx.com";
const USER = "7e3f0a52-9c1d-4b8e-a6f2-0d5c3b1a9e11"; // Synthetic test identity; never an account.

// What the AI designer would hand to generation after its dialogue: one ready direction per case.
// Case "ring" is the gemstone request: the designer must refuse setting a stone and continue inside the
// ring template (laser lettering, plating only), so its prompt asks for outer lettering; the image must show no stone.
const CASES = [
  { key: "tshirt", sku: "IDO-EXP-TSHIRT-01", userRequest: "在左胸印一个小的山形几何图案，墨蓝色",
    brief: { theme: "山野通勤", style: "简约几何", colors: ["墨蓝"], personalization: [], useCase: "日常通勤", constraints: ["其余部位保持原样"], designElements: ["左胸约 8 厘米的山形几何线条图案，数码直喷"] },
    prompt: "基于云白重磅T恤原款，在左胸位置用数码直喷印一个约 8 厘米宽的墨蓝色山形几何线条图案，线条简洁利落；T恤版型、圆领、袖长和面料保持原样，其他部位不加图案。正面平铺展示，清晰看到图案位置。",
    display: { scene: "简洁明亮的城市街角，自然日光" } },
  { key: "pants", sku: "IDO-EXP-PANTS-02", userRequest: "裤脚绣一圈小星星，白色",
    brief: { theme: "星夜丹宁", style: "低调点缀", colors: ["白色"], personalization: [], useCase: "周末出行", constraints: ["不改变裤型和长度"], designElements: ["左右裤脚上方一圈白色小星星电脑刺绣，单个约 2 厘米"] },
    prompt: "基于墨蓝丹宁长裤原款，在两侧裤脚上方用电脑刺绣绣一圈白色小五角星，每颗约 2 厘米、间距均匀，刺绣 1 色；裤型、裤长、腰头和口袋结构保持原样。正面展示整条裤子，裤脚刺绣清晰可见。",
    display: { scene: "温暖的咖啡店室内，柔和侧光" } },
  { key: "ski", sku: "IDO-EXP-SKI-01", userRequest: "后背加一个雪山图案，袖子加反光条",
    brief: { theme: "雪线之上", style: "户外功能感", colors: ["白色", "银灰反光"], personalization: [], useCase: "滑雪", constraints: ["保留原款连帽、拉链和口袋"], designElements: ["后背约 22 厘米白色雪山线条热转印", "左袖一条银灰反光贴膜细条"] },
    prompt: "基于冰川蓝滑雪服原款，后背中央用热转印做一个约 22×22 厘米的白色雪山线条图案，左袖外侧加一条银灰色反光贴膜细条；连帽、拉链、五金与口袋位置和面料保持原样。展示背面为主，能看清后背图案和左袖反光条。",
    display: { scene: "晴朗的雪场山顶，蓝天与雪坡" } },
  { key: "ring", sku: "IDO-EXP-RING-01", userRequest: "帮我在戒指上镶一颗红宝石",
    designerReply: "这款戒指目前不能新增镶石，店铺对戒指只提供激光刻字和电镀换色。可以在外侧用手写体刻上 Ruby，我按这个方向设计。",
    brief: { theme: "珍藏的红", style: "手写纪念", colors: ["银色"], personalization: ["Ruby"], useCase: "日常佩戴", constraints: ["不新增镶石", "保持戒圈结构和宽度"], designElements: ["外侧激光刻字 Ruby，手写体"] },
    prompt: "基于月弧素圈戒指原款（925 银），在戒指外侧用激光刻字“Ruby”，手写字体，字高约 2 毫米、居中；不镶嵌任何宝石或石头，戒圈结构和宽度保持原样。近景展示外侧刻字。",
    display: { scene: "浅色亚麻桌面，柔和自然光" } },
  { key: "necklace", sku: "IDO-EXP-NECKLACE-01", userRequest: "吊坠背面刻 2026，用衬线字体",
    brief: { theme: "纪念年份", style: "经典", colors: ["银色"], personalization: ["2026"], useCase: "纪念", constraints: ["吊坠正面保持原样"], designElements: ["吊坠背面激光刻字 2026，衬线体"] },
    prompt: "基于圆月吊坠项链原款（925 银），在吊坠背面用激光刻字“2026”，衬线字体，居中；吊坠形状和链条款式保持原样，正面不加改动。展示吊坠背面，清晰看到刻字。",
    display: { scene: "简洁的浅灰背景棚拍，柔光" } },
  { key: "bracelet", sku: "IDO-EXP-BRACELET-03", userRequest: "外侧雕刻海浪纹，再电镀成玫瑰金",
    brief: { theme: "海浪", style: "流动线条", colors: ["玫瑰金"], personalization: [], useCase: "日常佩戴", constraints: ["保持手环结构和宽度"], designElements: ["外侧激光雕刻连续细海浪纹", "整体电镀玫瑰金"] },
    prompt: "基于双轨线条手环原款，外侧用激光雕刻一圈连续的细海浪纹，线宽不小于 0.3 毫米，整体电镀成玫瑰金色；手环结构和宽度保持原样。斜侧角度展示外侧纹理和颜色。",
    display: { scene: "海边木栈道，午后暖光" } },
];

function uuid(text) {
  const hex = createHash("sha256").update(text).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const cases = CASES.map(item => {
  const product = catalog.products.find(row => row.sku === item.sku);
  const template = plan.templates.find(row => row.product_id === product.id);
  const profile = plan.profiles.find(row => row.store_id === product.store_id);
  const manufacturing = resolveManufacturingConstraints({ template, profile, category: null });
  if (manufacturing.source !== "product_template") throw new Error("CONSTRAINTS_NOT_FROM_TEMPLATE");
  // repair-ski-try-on.py (applied 2026-09-23) marked the five ski products as jackets on staging.
  const attributes = item.key === "ski" ? { ...product.catalog_attributes, try_on_slot: "outerwear" } : product.catalog_attributes;
  const productType = designerGenerationProductType(product.category, attributes, product.metadata);
  const session = { id: uuid("session:" + item.key), version: 3,
    template: { id: product.id, title: product.name, productType, productId: product.id, storeId: product.store_id },
    design: { mode: "live", status: "ready_to_generate", brief: item.brief, generationPrompt: item.prompt,
      concepts: [{ id: "direction-1", title: item.brief.theme, summary: item.brief.theme, keywords: [], palette: item.brief.colors, designMoves: item.brief.designElements, generationPrompt: item.prompt }] } };
  const command = compileDesignerGeneration(session, { idempotencyKey: uuid("generation:" + item.key), expectedPriceVersion: "comparison-v1" }, undefined, manufacturing);
  // The same transform the designer reference service applies, with the product cover the catalog reader serves.
  const reference = product.cover_url.startsWith("https://") ? product.cover_url : ORIGIN + product.cover_url;
  const { idempotency_key: _key, ...upstream } = command.input.creative_agent;
  const body = { ...upstream, user_id: USER, creative: { ...upstream.creative, images: [reference] }, image: { reference_images: [reference] } };
  return { key: item.key, sku: item.sku, productName: product.name, productType, userRequest: item.userRequest, designerReply: item.designerReply ?? null,
    manufacturing: manufacturingConstraintLines(manufacturing), creationBody: body,
    display: { slot: tryOnSlot(undefined, productType), scene: item.display.scene, itemId: uuid("garment:" + item.key) } };
});

const out = { format: "ido-model-comparison-cases-v1", user: USER, origin: ORIGIN,
  personImage: { path: "operations/ai-digital-model-v1.png", sha256: "079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847", bytes: 1839859, mime: "image/png" },
  cases };
const raw = JSON.stringify(out, null, 2) + "\n";
writeFileSync(new URL("cases.json", here), raw);
console.log(JSON.stringify({ cases: cases.length, sha256: createHash("sha256").update(raw).digest("hex"), slots: cases.map(c => [c.key, c.productType, c.display.slot]) }));
