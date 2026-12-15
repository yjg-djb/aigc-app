// Exact fixture text from the experience catalog snapshot and the product-video manifest.
const legacyCatalogDescriptions = [
  "日常衣橱 · 体验店分享｜简洁圆领与自然廓形，正面留白适合探索图案设计。",
  "日常衣橱 · 体验店分享｜完整裤型与清晰细节，适合体验规格选择和穿搭设计。",
  "微光首饰 · 体验店分享｜细链与单一吊坠组合，体验不同配色和链长。",
  "微光首饰 · 体验店分享｜以简洁线条呈现指间细节，体验不同色泽与圈号。",
  "微光首饰 · 体验店分享｜用线条、表面质感与开口结构，探索腕间搭配。",
  "雪线户外 · 体验店分享｜连帽轮廓与拼接细节，适合探索户外配色。",
];
const catalogFooter = "\n点击关联商品查看配色、规格和测试价格。\n【店铺体验分享】AI 生成图片，仅用于体验流程，不实际发货。";
const videoDescription = "连帽轮廓、拉链与拼接细节。";
const legacyBodies = new Map(legacyCatalogDescriptions.map((text) => [text + catalogFooter, text]));
legacyBodies.set(videoDescription + "点击关联商品，查看商品详情或定制同款。", videoDescription);

const PLACEHOLDER_TITLES = new Set(["未命名作品"]);

export function cleanPublicContentTitle(title: string | null | undefined): string {
  const trimmed = (title ?? "").trim();
  return !trimmed || PLACEHOLDER_TITLES.has(trimmed) ? "" : trimmed;
}

export function cleanPublicContentBody(body: string | null | undefined): string {
  if (!body) return "";
  return legacyBodies.get(body.replace(/\r\n/g, "\n")) ?? body;
}
