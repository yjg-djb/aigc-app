import { expect, it } from "vitest";
import { cleanPublicContentBody } from "../src/shared/content/storyBody.ts";

it("removes legacy staging related-product helper lines while keeping real story descriptions", () => {
  const experienceBody = [
    "雪线户外 · 体验店分享｜连帽轮廓与拼接细节，适合探索户外配色。",
    "点击关联商品查看配色、规格和测试价格。",
    "【店铺体验分享】AI 生成图片，仅用于体验流程，不实际发货。",
  ].join("\n");
  expect(cleanPublicContentBody(experienceBody)).toBe("雪线户外 · 体验店分享｜连帽轮廓与拼接细节，适合探索户外配色。");

  const videoBody = "连帽轮廓、拉链与拼接细节。点击关联商品，查看商品详情或定制同款。";
  expect(cleanPublicContentBody(videoBody)).toBe("连帽轮廓、拉链与拼接细节。");
});

it("leaves genuine user-authored story copy, 【店铺体验分享】 user lines, blank lines, and indentation untouched (#12)", () => {
  expect(cleanPublicContentBody("今天试了一款新配色\n雪地实拍很出片")).toBe("今天试了一款新配色\n雪地实拍很出片");
  expect(cleanPublicContentBody("【店铺体验分享】今天去试了雪线冲锋衣，版型超好！")).toBe("【店铺体验分享】今天去试了雪线冲锋衣，版型超好！");
  expect(cleanPublicContentBody("第一段\n\n  第二段带缩进")).toBe("第一段\n\n  第二段带缩进");
  expect(cleanPublicContentBody(null)).toBe("");
});

it("只替换项目旧样本的完整正文，保留买家引用的相同尾句和原始换行", () => {
  for (const body of [
    "衣料在灯下确实有色差。点击关联商品，查看商品详情或定制同款。",
    "  我收到的商品说明如下：\r\n点击关联商品查看配色、规格和测试价格。\r\n\r\n",
    "点击关联商品查看配色、规格和测试价格。\n这是我想保留的原句。",
  ]) {
    expect(cleanPublicContentBody(body)).toBe(body);
  }
});
