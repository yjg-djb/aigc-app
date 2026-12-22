import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("react-native", async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(),
  View: ({ children, onTouchStart }: { children?: ReactNode; onTouchStart?: () => void }) => (
    <div onMouseDown={onTouchStart}>{children}</div>
  ),
  Pressable: ({ children, onPress, onLongPress, disabled, accessibilityLabel, accessibilityActions, onAccessibilityAction }: {
    children?: ReactNode; onPress?: () => void; onLongPress?: () => void; disabled?: boolean; accessibilityLabel?: string;
    accessibilityActions?: readonly { name: string; label?: string }[]; onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
  }) => (
    <button
      aria-label={accessibilityLabel}
      disabled={disabled}
      onClick={onPress}
      onContextMenu={event => { event.preventDefault(); if (!disabled) onLongPress?.(); }}
      onKeyDown={event => {
        if (event.key === "ContextMenu" && !disabled) {
          onAccessibilityAction?.({ nativeEvent: { actionName: accessibilityActions?.[0]?.name ?? "remove" } });
        }
      }}
    >{children}</button>
  ),
}));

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

it("cleans placeholder titles, prefixes @author, omits clunky video label, and supports long-press unsave with dismiss", async () => {
  h.request
    .mockResolvedValueOnce(page([
      { ...workItem(1), kind: "video", title: "未命名作品", body: "雪山机能分享实拍" },
      { ...workItem(2), title: "未命名作品", body: "" },
    ]))
    .mockImplementationOnce(async (_path: string, options: { idempotencyKey?: string }) => ({
      status: 200,
      clientRequestId: "client-req-2",
      requestId: "server-req-2",
      traceId: "trace-2",
      idempotencyKey: options.idempotencyKey,
      idempotencyReplayed: false,
      data: { kind: "save", active: false },
    }));
  const open = vi.fn();
  const onOverlayTouchStart = vi.fn();
  const view = render(
    <ProfileSavedWorks
      dismissOverlaySignal={0}
      onOverlayTouchStart={onOverlayTouchStart}
      onOpenWork={open}
      onOpenAccount={vi.fn()}
      onExplore={vi.fn()}
    />,
  );
  const firstCard = await view.findByRole("button", { name: "查看雪山机能分享实拍" });
  expect(view.getByRole("button", { name: "查看精选作品" })).toBeDefined();
  expect(view.queryByText("未命名作品")).toBeNull();
  expect(view.queryByText("视频")).toBeNull();
  expect(view.getAllByText("@创作者甲")).toHaveLength(2);

  // Long-press opens overlay, backdrop click closes it
  fireEvent.contextMenu(firstCard);
  expect(view.getByRole("button", { name: "取消收藏雪山机能分享实拍" })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "关闭雪山机能分享实拍操作" }));
  expect(view.queryByRole("button", { name: "取消收藏雪山机能分享实拍" })).toBeNull();

  // Long-press again and dismiss via outside signal
  fireEvent.contextMenu(firstCard);
  view.rerender(
    <ProfileSavedWorks
      dismissOverlaySignal={1}
      onOverlayTouchStart={onOverlayTouchStart}
      onOpenWork={open}
      onOpenAccount={vi.fn()}
      onExplore={vi.fn()}
    />,
  );
  expect(view.queryByRole("button", { name: "取消收藏雪山机能分享实拍" })).toBeNull();

  // Long-press and confirm 取消收藏 calls save reaction mutation and removes item
  fireEvent.contextMenu(firstCard);
  const unsaveBtn = view.getByRole("button", { name: "取消收藏雪山机能分享实拍" });
  fireEvent.mouseDown(unsaveBtn);
  expect(onOverlayTouchStart).toHaveBeenCalledOnce();
  fireEvent.click(unsaveBtn);
  await waitFor(() => expect(view.queryByRole("button", { name: "查看雪山机能分享实拍" })).toBeNull());
  expect(open).not.toHaveBeenCalled();
  expect(h.request).toHaveBeenLastCalledWith(
    `/api/content/creations/${id(1)}/reactions/save`,
    expect.objectContaining({ method: "PUT", auth: "required", body: expect.objectContaining({ active: false }) }),
  );
});
