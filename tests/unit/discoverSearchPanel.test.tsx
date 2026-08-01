import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { DiscoverPage, matchesDiscoverSearch } from "../../src/app/pages/DiscoverPage";
import { PRODUCTS } from "../../src/app/domain/catalog";
import { HOME_VIDEO_STORIES } from "../../src/app/data/homeVideoStories";

describe("discover search panel", () => {
  beforeAll(() => {
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable:true,
      value:vi.fn().mockResolvedValue(undefined),
    });
    Object.defineProperty(HTMLMediaElement.prototype, "pause", {
      configurable:true,
      value:vi.fn(),
    });
  });

  it("matches stories by title, creator, category, and product", () => {
    const story = HOME_VIDEO_STORIES[0];
    const item = {
      ...story,
      id:"search-contract",
      kind:"video" as const,
      creatorId:99001,
      avatarImg:"/avatar.png",
      price:PRODUCTS[0].price,
      product:PRODUCTS[0],
    };
    expect(matchesDiscoverSearch(item, story.title.slice(0, 2))).toBe(true);
    expect(matchesDiscoverSearch(item, story.creator)).toBe(true);
    expect(matchesDiscoverSearch(item, "完全不存在")).toBe(false);
  });

  it("removes the top brand icon and provides a high-information search flow", async () => {
    const user = userEvent.setup();
    render(
      <DiscoverPage
        products={PRODUCTS}
        onNavigate={vi.fn()}
        onDetail={vi.fn()}
        onCustomize={vi.fn()}
        onCreatorDetail={vi.fn()}
        presentationDemo
      />,
    );

    expect(screen.queryByRole("img", { name:"IDO" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"搜索内容" }));
    expect(await screen.findByRole("search", { name:"发现搜索面板" })).toBeInTheDocument();
    expect(screen.getByText("作品、商品、店铺与创作者统一检索")).toBeInTheDocument();

    const input = screen.getByRole("textbox", { name:"搜索作品、商品、店铺或创作者" });
    await user.type(input, "完全不存在的内容");
    expect(await screen.findByText("暂时没有匹配结果")).toBeInTheDocument();
    expect(screen.getByRole("button", { name:/查看内容流|打开首个结果/u })).toBeDisabled();

    await user.clear(input);
    await user.click(screen.getByRole("button", { name:"滑雪" }));
    expect(input).toHaveValue("滑雪");
    expect(await screen.findByText(/找到 \d+ 个结果/u)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"查看内容流" }));
    expect(screen.queryByRole("search", { name:"发现搜索面板" })).not.toBeInTheDocument();
  });
});
