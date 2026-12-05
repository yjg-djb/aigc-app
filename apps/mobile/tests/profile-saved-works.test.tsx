import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  binding: "synthetic-saved-account-A" as string | null,
  request: vi.fn(),
  active: () => true,
}));

vi.mock("../src/platform/auth/MobileSessionProvider", () => ({
  useMobileSession: () => ({
    status: h.binding ? "authenticated" : "signed-out",
    operation: null,
    sessionBinding: h.binding,
    accountRead: { status: "ready" },
    account: { profile: { accountStatus: "active" } },
  }),
}));

vi.mock("../src/platform/navigation/ScreenFocus", () => {
  const client = { requestWithMetadata: h.request };
  return { useScreenRequestGate: (enabled: boolean) => ({ active: enabled, revision: 0, client, isActive: h.active }) };
});

vi.mock("../src/shared/config/mobileRuntime", () => ({
  mobileApiConfiguration: { status: "configured", baseUrl: "https://example.test" },
}));

vi.mock("../src/shared/ui/RemoteImage", () => ({ RemoteImage: () => null }));

import { ProfileSavedWorks } from "../src/features/profile/ProfileSavedWorks";

const id = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const authorId = "50000000-0000-4000-8000-000000000099";

const workItem = (n: number) => ({
  id: id(n),
  kind: "scene",
  title: `收藏作品${n}`,
  body: "公开分享内容",
  cover_url: null,
  video_url: null,
  author: { id: authorId, name: "创作者甲", avatar_url: null, store_id: null },
  related_product_ids: [],
  publication_version: 1,
  published_at: "2026-12-05T08:00:00.000Z",
  like_count: 3,
  save_count: 1,
  comment_count: 0,
  share_count: 0,
  viewer_liked: false,
  viewer_saved: true,
  viewer_following: false,
});

const page = (items: unknown[], cursor: string | null = null) => ({
  status: 200,
  clientRequestId: "client-req-1",
  requestId: "server-req-1",
  traceId: "trace-1",
  idempotencyKey: null,
  idempotencyReplayed: null,
  data: { items, next_cursor: cursor, has_more: !!cursor },
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  h.binding = "synthetic-saved-account-A";
});

it("reads saved shared works pages, opens exact work, and paginates with auth required", async () => {
  h.request.mockResolvedValueOnce(page([workItem(1)], "next-saved-page")).mockResolvedValueOnce(page([workItem(2)]));
  const open = vi.fn();
  const view = render(<ProfileSavedWorks onOpenWork={open} onOpenAccount={vi.fn()} onExplore={vi.fn()} />);

  await waitFor(() => expect(view.getByRole("button", { name: "查看收藏作品1" })).toBeDefined());
  fireEvent.click(view.getByRole("button", { name: "加载更多" }));
  await waitFor(() => expect(view.getByRole("button", { name: "查看收藏作品2" })).toBeDefined());
  fireEvent.click(view.getByRole("button", { name: "查看收藏作品2" }));
  expect(open).toHaveBeenCalledWith(id(2));
  expect(h.request.mock.calls.map(([path]) => path)).toEqual([
    "/api/content/saves?limit=20",
    "/api/content/saves?limit=20&cursor=next-saved-page",
  ]);
  expect(h.request.mock.calls.every(([, options]) => options.auth === "required" && options.method === undefined)).toBe(true);
});

it("does not leak an old account's late saved works after switching accounts", async () => {
  let finish!: (value: unknown) => void;
  h.request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(page([workItem(2)]));
  const props = { onOpenWork: vi.fn(), onOpenAccount: vi.fn(), onExplore: vi.fn() };
  const view = render(<ProfileSavedWorks {...props} />);
  h.binding = "synthetic-saved-account-B";
  view.rerender(<ProfileSavedWorks {...props} />);
  await waitFor(() => expect(view.getByText("收藏作品2")).toBeDefined());
  await act(async () => { finish(page([workItem(1)])); });
  expect(view.queryByText("收藏作品1")).toBeNull();
});

it("requires login without making private requests when signed out", () => {
  h.binding = null;
  const signIn = vi.fn();
  const view = render(<ProfileSavedWorks onOpenWork={vi.fn()} onOpenAccount={signIn} onExplore={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: "登录后查看收藏作品" }));
  expect(signIn).toHaveBeenCalledOnce();
  expect(h.request).not.toHaveBeenCalled();
});

it("shows empty state and explores home when no saved works exist", async () => {
  h.request.mockResolvedValueOnce(page([]));
  const explore = vi.fn();
  const view = render(<ProfileSavedWorks onOpenWork={vi.fn()} onOpenAccount={vi.fn()} onExplore={explore} />);
  await waitFor(() => expect(view.getByText("还没有收藏作品")).toBeDefined());
  fireEvent.click(view.getByRole("button", { name: "去首页看看" }));
  expect(explore).toHaveBeenCalledOnce();
});
