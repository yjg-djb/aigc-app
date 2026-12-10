import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  StoreLinkedCreationItem,
  StoreProductLinkAuthItem,
  StoreProductLinkSettings,
} from "../../src/app/features/management/productLinkApi.ts";

const getSettingsMock = vi.hoisted(() => vi.fn());
const listAuthsMock = vi.hoisted(() => vi.fn());
const listCreationsMock = vi.hoisted(() => vi.fn());
const reviewAuthMock = vi.hoisted(() => vi.fn());
const unlinkCreationMock = vi.hoisted(() => vi.fn());

vi.mock("../../src/app/features/management/productLinkApi", () => ({
  getStoreProductLinkSettings: (...args: unknown[]) => getSettingsMock(...args),
  listStoreLinkAuthorizations: (...args: unknown[]) => listAuthsMock(...args),
  listStoreLinkedCreations: (...args: unknown[]) => listCreationsMock(...args),
  reviewStoreLinkAuthorization: (...args: unknown[]) => reviewAuthMock(...args),
  unlinkStoreCreationProducts: (...args: unknown[]) => unlinkCreationMock(...args),
  updateStoreLinkPolicy: vi.fn(),
  updateStoreProductLinkOverride: vi.fn(),
}));

import { StoreProductLinkGovernance } from "../../src/app/features/management/StoreProductLinkGovernance.tsx";

const baseSettings: StoreProductLinkSettings = {
  store_id: "11111111-1111-4111-8111-111111111111",
  default_policy: "buyers_and_authorized",
  version: 1,
  updated_at: "2026-12-10T08:00:00.000Z",
  pending_request_count: 105,
  active_authorization_count: 2,
  linked_creation_count: 55,
  products: [],
};

function makeAuth(n: number): StoreProductLinkAuthItem {
  return {
    id: `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    store_id: baseSettings.store_id,
    product_id: null,
    product_name: null,
    scope: "store",
    creator_user_id: `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    creator_display_name: `合成创作者-${n}`,
    creator_avatar_url: null,
    creator_title: null,
    creator_specialties: [],
    creator_real_name_verified: true,
    creator_certified: true,
    creator_published_works: 3,
    status: "pending",
    note: `第 ${n} 条申请`,
    expires_at: null,
    reviewed_at: null,
    review_reason: null,
    version: 1,
    created_at: "2026-12-10T08:00:00.000Z",
    updated_at: "2026-12-10T08:00:00.000Z",
  };
}

function makeCreation(n: number): StoreLinkedCreationItem {
  return {
    creation_id: `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    title: `合成关联作品-${n}`,
    cover_url: null,
    author_id: `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    author_name: `作者-${n}`,
    published_at: "2026-12-10T08:00:00.000Z",
    store_products: [{ id: "60000000-0000-4000-8000-000000000001", name: "测试卫衣" }],
    link_source: "authorized",
  };
}

describe("Item 07: StoreProductLinkGovernance cursor pagination, deduped append, and server-side search", () => {
  beforeEach(() => {
    getSettingsMock.mockReset().mockResolvedValue(baseSettings);
    listAuthsMock.mockReset();
    listCreationsMock.mockReset();
    reviewAuthMock.mockReset();
    unlinkCreationMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("appends paginated authorizations/creations without duplicates and resets cursor on filter/search", async () => {
    listAuthsMock
      .mockResolvedValueOnce({ items: [makeAuth(1), makeAuth(2)], next_cursor: "cur-a1", has_more: true })
      // Page 2 intentionally repeats auth 2 (simulating newly inserted row shifting offsets) plus auth 101
      .mockResolvedValueOnce({ items: [makeAuth(2), makeAuth(101)], next_cursor: null, has_more: false })
      // Search query resets cursor to null
      .mockResolvedValueOnce({ items: [makeAuth(101)], next_cursor: null, has_more: false });

    listCreationsMock
      .mockResolvedValueOnce({ items: [makeCreation(1), makeCreation(2)], next_cursor: "cur-c1", has_more: true })
      // Page 2 intentionally repeats creation 2 plus creation 51
      .mockResolvedValueOnce({ items: [makeCreation(2), makeCreation(51)], next_cursor: null, has_more: false });

    render(<StoreProductLinkGovernance />);

    await waitFor(() => {
      expect(getSettingsMock).toHaveBeenCalledTimes(1);
    });

    // Authorizations tab: load page 2 -> dedupes item 2, surfaces item 101
    fireEvent.click(screen.getByRole("button", { name: /创作者授权审核/ }));
    await waitFor(() => {
      expect(screen.getByText("合成创作者-1")).toBeTruthy();
      expect(screen.getByText("合成创作者-2")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "加载更多授权申请" }));
    await waitFor(() => {
      expect(screen.getByText("合成创作者-101")).toBeTruthy();
    });
    expect(screen.getAllByText("合成创作者-2")).toHaveLength(1);
    expect(listAuthsMock).toHaveBeenNthCalledWith(2, { status: "pending", q: "", limit: 50, cursor: "cur-a1" });

    // Server-side search resets cursor to null
    fireEvent.change(screen.getByLabelText("检索授权申请"), { target: { value: "101" } });
    fireEvent.click(screen.getByRole("button", { name: "检索" }));
    await waitFor(() => {
      expect(listAuthsMock).toHaveBeenNthCalledWith(3, { status: "pending", q: "101", limit: 50, cursor: null });
    });

    // Creations tab: load page 2 -> dedupes item 2, surfaces item 51
    fireEvent.click(screen.getByRole("button", { name: /已关联作品/ }));
    await waitFor(() => {
      expect(screen.getByText("合成关联作品-1")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "加载更多关联作品" }));
    await waitFor(() => {
      expect(screen.getByText("合成关联作品-51")).toBeTruthy();
    });
    expect(screen.getAllByText("合成关联作品-2")).toHaveLength(1);
    expect(listCreationsMock).toHaveBeenNthCalledWith(2, { q: "", limit: 50, cursor: "cur-c1" });
  });
});
