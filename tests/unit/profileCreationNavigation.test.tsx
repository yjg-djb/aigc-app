import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CreatedProductPayload } from "../../src/app/domain/creation";
import { ProfilePage } from "../../src/app/pages/ProfilePage";

afterEach(cleanup);

const creation: CreatedProductPayload = {
  projectId: "33333333-3333-4333-8333-333333333333",
  item: {
    id: 901,
    title: "私有作品",
    type: "配饰",
    creator: "当前用户",
    lvl: "Lv.1",
    canProduce: true,
    custom: 90,
    price: "¥599",
    remixes: 0,
    rating: 5,
    reviews: 0,
    material: "合金",
    size: "标准",
    tag: "",
    story: "测试作品",
    img: "/private-creation.png",
  },
  attrs: { prompt: "当前用户的私有提示词" },
};

describe("profile creation navigation", () => {
  it("opens an account creation from the existing work card", async () => {
    const onCreation = vi.fn();
    const user = userEvent.setup();
    render(
      <ProfilePage
        orders={[]}
        createdProducts={[creation]}
        products={[]}
        initialSection={0}
        onOrder={vi.fn()}
        onCreation={onCreation}
        onCustomize={vi.fn()}
        onNavigate={vi.fn()}
        savedIds={new Set()}
        onToggleSave={vi.fn()}
        identity={{
          displayName: "当前用户",
          avatarUrl: "/avatar.png",
          isDemo: false,
          role: "consumer",
        }}
        onSignOut={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await user.click(screen.getByRole("button", { name: "打开作品：私有作品" }));
    expect(onCreation).toHaveBeenCalledWith(creation);
  });
});
