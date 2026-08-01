import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MainTabLayer } from "../../src/app/components/MainTabLayer";
import { PRODUCTS } from "../../src/app/domain/catalog";
import type { MainTab } from "../../src/app/navigation/routes";

vi.mock("../../src/app/pages/DiscoverPage", () => ({
  DiscoverPage: () => <div>首页页面</div>,
}));
vi.mock("../../src/app/pages/CreatePage", () => ({
  CreatePage: () => <div>创作页面</div>,
}));
vi.mock("../../src/app/pages/DisplayPage", () => ({
  DisplayPage: () => <div>展示页面</div>,
}));
vi.mock("../../src/app/pages/MarketplacePage", () => ({
  ResourceMarketplacePage: () => <div>市场页面</div>,
}));
vi.mock("../../src/app/pages/ProfilePage", () => ({
  ProfilePage: () => <div>我的页面</div>,
}));

afterEach(cleanup);

function createProps(tab: MainTab): ComponentProps<typeof MainTabLayer> {
  return {
    activeDataScope: "demo",
    canReviewStores: false,
    cartIds: [PRODUCTS[0].id],
    cartItems: [{ ...PRODUCTS[0], quantity: 2 }],
    catalogLoading: false,
    catalogProducts: PRODUCTS,
    createTemplate: PRODUCTS[0],
    createdProducts: [],
    merchantStore: null,
    onAddToCart: vi.fn(),
    onCheckout: vi.fn(),
    onCompleteCreation: vi.fn(),
    onCustomize: vi.fn(),
    onNavigate: vi.fn(),
    onPushRoute: vi.fn(),
    onQuantityChange: vi.fn(),
    onRefreshCatalog: vi.fn().mockResolvedValue(undefined),
    onRemoveFromCart: vi.fn(),
    onSignOut: vi.fn().mockResolvedValue(undefined),
    onToggleSave: vi.fn(),
    orders: [],
    profileIdentity: {
      avatarUrl: "https://example.com/avatar.png",
      displayName: "测试用户",
      isDemo: true,
      role: "consumer",
    },
    profileInitialSection: 0,
    restoreCreateDraft: true,
    savedIds: new Set(),
    tab,
    visible: true,
  };
}

describe("MainTabLayer", () => {
  it.each([
    ["discover", "首页页面"],
    ["create", "创作页面"],
    ["studio", "展示页面"],
    ["market", "市场页面"],
    ["profile", "我的页面"],
  ] as const)("renders only the active %s page", async (tab, label) => {
    render(<MainTabLayer {...createProps(tab)} />);
    expect(await screen.findByText(label)).toBeInTheDocument();
  });

  it("keeps the active page mounted but hidden behind a detail route", async () => {
    const { container } = render(<MainTabLayer {...createProps("discover")} visible={false} />);
    expect(await screen.findByText("首页页面")).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass("hidden");
  });

  it.each([
    ["create", "创作页面", "main-tab-create-panel"],
    ["studio", "展示页面", "main-tab-studio-panel"],
  ] as const)("keeps the %s task page mounted while another tab is active", async (taskTab, label, panelId) => {
    const initialProps = createProps(taskTab);
    const { rerender } = render(<MainTabLayer {...initialProps} />);
    const taskPage = await screen.findByText(label);

    rerender(<MainTabLayer {...initialProps} tab="discover" />);
    expect(screen.getByTestId(panelId)).not.toBeVisible();
    expect(taskPage).toBeInTheDocument();

    rerender(<MainTabLayer {...initialProps} tab={taskTab} />);
    expect(await screen.findByText(label)).toBe(taskPage);
    expect(screen.getByTestId(panelId)).toBeVisible();
  });

  it("keeps navigation state and cart count inside the tab layer", () => {
    const props = createProps("market");
    render(<MainTabLayer {...props} />);

    expect(screen.getByRole("button", { name: "市场" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "创作" }));
    expect(props.onNavigate).toHaveBeenCalledWith("create");
  });
});
