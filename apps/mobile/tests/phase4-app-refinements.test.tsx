import { act, cleanup, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => { Object.assign(globalThis, { require: () => 1 }); });

const studioMocks = vi.hoisted(() => ({
  drafts: { items: [] as unknown[], loading: false, error: null as string | null, nextAfter: null as string | null, more: vi.fn(), retry: vi.fn() },
  catalogDetail: vi.fn(),
}));

vi.mock("react-native", async importOriginal => {
  const native = await importOriginal<Record<string, unknown>>();
  return {
    ...native,
    FlatList: ({ data, renderItem, ListEmptyComponent, ListFooterComponent }: {
      data: readonly { id?: string; sessionId?: string }[];
      renderItem: (arg: { item: unknown }) => ReactNode;
      ListEmptyComponent?: ReactNode;
      ListFooterComponent?: ReactNode;
    }) => (
      <div>
        {data.length ? data.map((item, idx) => <div key={item.sessionId ?? item.id ?? idx}>{renderItem({ item })}</div>) : ListEmptyComponent}
        {ListFooterComponent}
      </div>
    ),
    Modal: ({ visible, children }: { visible: boolean; children?: ReactNode }) => visible ? <section>{children}</section> : null,
  };
});
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => false }));
vi.mock("../src/features/studio/useStudioDrafts", () => ({ useStudioDrafts: () => studioMocks.drafts }));
vi.mock("../src/features/agents/useCanvasImage", () => ({ useCanvasImage: () => ({ preview: null, loading: false, error: null, retry: vi.fn(), onImageError: vi.fn() }) }));
vi.mock("../src/shared/catalog/publicCatalogRepository", () => ({
  PUBLIC_PRODUCT_VARIANT_PAGE_MAX: 20,
  createPublicCatalogRepository: () => ({ getProductDetail: studioMocks.catalogDetail }),
}));
vi.mock("../src/shared/config/mobileRuntime", () => ({
  mobileApiConfiguration: { status: "configured", baseUrl: "https://api.fcztcx.com/mobile-candidate/app-api" },
}));

import { ProductDetailActions } from "../src/features/commerce/ProductDetailActions";
import { CreationDraftPicker } from "../src/features/create/CreationDraftPicker";
import { StudioDraftSheet } from "../src/features/studio/StudioDraftSheet";
import { useCreateViews } from "../src/features/create/useCreateViews";
import { clearConfirmedDesignVariants, readConfirmedDesignVariant, rememberConfirmedDesignVariant } from "../src/features/create/confirmedDesignVariantMemory";
import type { CreationWorkspaceRegistry } from "../src/features/create/creationWorkspaceRegistry";
import type { DesignerDraftItem } from "../src/shared/ai/designerWorkspaceClient";
import type { AgentTask } from "../src/shared/ai/agentClient";
import { colors } from "../src/shared/theme/tokens";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

afterEach(() => {
  cleanup();
  clearConfirmedDesignVariants();
  studioMocks.drafts.items = [];
  studioMocks.drafts.loading = false;
  studioMocks.drafts.error = null;
  studioMocks.catalogDetail.mockReset();
});

describe("Phase 4 APP refinements", () => {
  it("unifies ProfileScreen unread badge color to colors.rose matching HomeMessageEntry", () => {
    const profileSource = readFileSync(resolve(import.meta.dirname, "../src/features/profile/ProfileScreen.tsx"), "utf8");
    const homeSource = readFileSync(resolve(import.meta.dirname, "../src/features/messages/HomeMessageEntry.tsx"), "utf8");
    expect(homeSource).toContain("backgroundColor: colors.rose");
    expect(profileSource).toMatch(/headerBadge:\s*\{[^}]*backgroundColor:\s*colors\.rose/);
    expect(profileSource).toMatch(/tabBadge:\s*\{[^}]*backgroundColor:\s*colors\.rose/);
    expect(colors.rose).toBe("#E11D48");
  });

  it("removes the cluttered +N overlay pill on cart landing (Plan A) while keeping static + cart badge", () => {
    const view = render(
      <ProductDetailActions
        onStore={vi.fn()}
        onSupport={vi.fn()}
        onCart={vi.fn()}
        onCustomize={vi.fn()}
        onBuy={vi.fn()}
        cartPulseKey={2}
        cartPulseQuantity={3}
      />,
    );
    expect(view.getByRole("button", { name: "加入购物车" })).toBeDefined();
    expect(view.getByText("+")).toBeDefined();
    expect(view.queryByText("+3")).toBeNull();
    expect(view.queryByText("+1")).toBeNull();
  });

  it("renders minimalist creation drafts without count subtitle, filter pills, or colored status badges", async () => {
    const items: DesignerDraftItem[] = [
      {
        sessionId: "s-1",
        template: { id: "t-1", title: "冰川蓝滑雪服", productType: "滑雪服", productId: "p-1" },
        summary: "帮我在滑雪服绣一个拉布布刺绣",
        coverUrl: null,
        storeName: "北境雪线",
        updatedAt: "2026-12-07T08:32:00.000Z",
      },
      {
        sessionId: "s-2",
        template: { id: "t-2", title: "极夜黑滑雪服", productType: "滑雪服", productId: "p-2" },
        summary: "尚未发送的创作",
        coverUrl: null,
        storeName: "北境雪线",
        updatedAt: "2026-12-05T09:35:00.000Z",
      },
    ];
    const registry = {
      localDrafts: () => [],
      retryPending: vi.fn(async () => undefined),
      error: () => null,
      storage: { drafts: vi.fn(async () => ({ items, nextCursor: null })) },
    } as unknown as CreationWorkspaceRegistry;

    const onSelect = vi.fn();
    const view = render(<CreationDraftPicker registry={registry} onSelect={onSelect} onClose={vi.fn()} />);
    await waitFor(() => expect(view.getByText("冰川蓝滑雪服")).toBeDefined());
    expect(view.getByText("帮我在滑雪服绣一个拉布布刺绣")).toBeDefined();
    expect(view.getByText("极夜黑滑雪服")).toBeDefined();
    expect(view.queryByText("共 2 条记录")).toBeNull();
    expect(view.queryByText("可继续")).toBeNull();
    expect(view.queryByText("未发送")).toBeNull();
    expect(view.queryByText("尚未发送的创作")).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "冰川蓝滑雪服，帮我在滑雪服绣一个拉布布刺绣" }));
    expect(onSelect).toHaveBeenCalledWith(items[0]);
  });

  it("collapses expired studio drafts by default and omits ready badges on completed rows", () => {
    const expiredTask = (id: string): AgentTask => ({
      id,
      agent: "display",
      state: "unavailable",
      projectId: "proj-1",
      dispatchExpiresAt: null,
      canCancel: false,
      reason: null,
      submissionState: null,
      taskVersion: 1,
      updatedAt: "2026-10-07T14:20:31.000Z",
      assets: [],
      design: null,
      tryOn: { scene: "自然光照下的极简灰色摄影棚" },
      billing: { state: "charged", credits: 1, priceVersion: "v1", undeliveredPolicy: "hold_for_review_v1" },
    });
    const activeTask: AgentTask = {
      ...expiredTask("live-1"),
      state: "completed",
      assets: [{ id: "asset-1", kind: "scene", contentType: "image/png" }],
      tryOn: { scene: "雪场阳光实拍展示" },
    };
    studioMocks.drafts.items = [activeTask, expiredTask("exp-1"), expiredTask("exp-2")];

    const view = render(
      <StudioDraftSheet
        client={{} as never}
        visible
        disabled={false}
        localPreview={false}
        onClose={vi.fn()}
        onOpen={vi.fn()}
        onOpenAccount={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    expect(view.getByText("雪场阳光实拍展示")).toBeDefined();
    expect(view.queryByText("可查看")).toBeNull();
    expect(view.queryByText("自然光照下的极简灰色摄影棚")).toBeNull();

    const toggle = view.getByRole("button", { name: "查看已过期记录（2）" });
    fireEvent.click(toggle);
    expect(view.getAllByText("自然光照下的极简灰色摄影棚")).toHaveLength(2);
    expect(view.getByRole("button", { name: "收起已过期记录（2）" })).toBeDefined();
  });

  it("switches Create canvas photo immediately when preferred variant imageUrl changes and remembers confirmed variantId", async () => {
    studioMocks.catalogDetail.mockResolvedValue({
      value: {
        product: { coverUrl: "https://cdn.example/default.png", gallery: ["https://cdn.example/back.png"] },
      },
    });
    const template = {
      id: "t-1",
      productId: "p-1",
      category: "recommended" as const,
      title: "防风滑雪服",
      productType: "滑雪服",
      source: "北境雪线",
      sourceType: "推荐",
      image: { uri: "https://cdn.example/default.png" },
    };
    const { result, rerender } = renderHook(
      ({ preferred }: { preferred?: string | null }) => useCreateViews(template, null, true, preferred),
      { initialProps: { preferred: null as string | null } },
    );
    await act(async () => { await Promise.resolve(); });
    expect(result.current.source).toEqual({ uri: "https://cdn.example/default.png" });

    rerender({ preferred: "https://cdn.example/glacier-blue.png" });
    expect(result.current.source).toEqual({ uri: "https://cdn.example/glacier-blue.png" });
    expect(result.current.index).toBe(0);

    rememberConfirmedDesignVariant("acct-1", "gen-1", "var-blue-m");
    expect(readConfirmedDesignVariant("acct-1", "gen-1")).toBe("var-blue-m");
    expect(readConfirmedDesignVariant("acct-2", "gen-1")).toBeNull();
  });
});
