import type { ReactNode } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { OwnedContentPublication } from "../src/shared/content/ownedContentTypes";
import type { OwnedContentReadState } from "../src/features/publication/useOwnedContentPublications";
import { zhCN } from "../src/shared/messages/zh-CN";

vi.mock("react-native", async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(),
  Image: ({ source }: { source: { uri: string } }) => <img alt="" src={source.uri} />,
  ActivityIndicator: ({ accessibilityLabel }: { accessibilityLabel: string }) => <span role="status" aria-label={accessibilityLabel} />,
  Pressable: ({ children, onPress, disabled, accessibilityLabel, accessibilityHint }: {
    children?: ReactNode; onPress?: () => void; disabled?: boolean; accessibilityLabel?: string; accessibilityHint?: string;
  }) => <button aria-label={accessibilityLabel} title={accessibilityHint} disabled={disabled} onClick={onPress}>{children}</button>,
}));

import { ProfileOwnedWorks } from "../src/features/profile/ProfileOwnedWorks";

const cover = "https://staging.fcztcx.com/mobile-candidate/static/wardrobe-v1/ski-lava-ridge.webp";
const authority = { requestId: "owned-works-fixture", traceId: null };
const copy = zhCN.profileWorks;

it("rereads works independently of the explicit sign-in action for an existing session", () => {
  const actions = handlers();
  const state = { status: "authentication-required" as const, message: "请先登录后再继续。", code: "AUTHENTICATION_REQUIRED", traceId: "trace-rejected", requestId: "request-rejected" };
  const view = render(<ProfileOwnedWorks {...actions} sessionAuthenticated state={state} />);
  expect(view.queryByText(copy.signInTitle)).toBeNull();
  expect(view.getByText(copy.sessionReadTitle)).toBeDefined();
  // Support details stay collapsed until asked for.
  expect(view.queryByText(/AUTHENTICATION_REQUIRED/)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "查看问题详情" }));
  expect(view.getByText(/AUTHENTICATION_REQUIRED.*trace-rejected/)).toBeDefined();
  expect(view.container.querySelectorAll("img")).toHaveLength(0);
  fireEvent.click(view.getByRole("button", { name: copy.reread }));
  expect(actions.onRetry).toHaveBeenCalledTimes(1);
  expect(actions.onSignIn).not.toHaveBeenCalled();
  view.rerender(<ProfileOwnedWorks {...actions} sessionAuthenticated busy state={state} />);
  fireEvent.click(view.getByRole("button", { name: copy.reread }));
  fireEvent.click(view.getByRole("button", { name: copy.signInAgain }));
  expect(actions.onRetry).toHaveBeenCalledTimes(1);
  expect(actions.onSignIn).not.toHaveBeenCalled();
  view.rerender(<ProfileOwnedWorks {...actions} sessionAuthenticated state={state} />);
  fireEvent.click(view.getByRole("button", { name: copy.signInAgain }));
  expect(actions.onSignIn).toHaveBeenCalledTimes(1);
  view.rerender(<ProfileOwnedWorks {...actions} state={state} />);
  expect(view.getByText(copy.signInTitle)).toBeDefined();
  expect(view.queryByRole("button", { name: copy.reread })).toBeNull();
});

function work(id: string, overrides: Partial<OwnedContentPublication> = {}): OwnedContentPublication {
  return {
    id, title: `衣橱作品 ${id}`, body: "熔岩色滑雪服，防风外层与可调节袖口。", kind: "design", creationStatus: "published",
    publicationStatus: "published", moderationStatus: "active", visibility: "public", publicationVersion: 2,
    policyDecision: "allow", reviewNote: null, coverAssetRef: cover, videoAssetRef: null, relatedProductIds: [],
    publishedAt: "2026-09-08T12:00:00.000Z", createdAt: "2026-09-08T11:00:00.000Z", updatedAt: "2026-09-08T12:00:00.000Z",
    ...overrides,
  };
}

function content(items: readonly OwnedContentPublication[], nextCursor: string | null = null): OwnedContentReadState {
  return { status: "content", items, nextCursor, capped: false, authority };
}

function handlers() {
  return { busy: false, onOpenPublishing: vi.fn(), onRetry: vi.fn(), onSignIn: vi.fn() };
}

afterEach(cleanup);

it("opens public shared designs even without a cover and keeps private works in management", () => {
  const actions = handlers(), onOpenSharedWork = vi.fn();
  const view = render(<ProfileOwnedWorks {...actions} filter="sharing" onOpenSharedWork={onOpenSharedWork} state={content([
    work("shared-design", { coverAssetRef: null }), work("private-design", { visibility: "private" }),
  ])} />);
  fireEvent.click(view.getByText("衣橱作品 shared-design")); expect(onOpenSharedWork).toHaveBeenCalledWith("shared-design");
  fireEvent.click(view.getByText("衣橱作品 private-design")); expect(actions.onOpenPublishing).toHaveBeenCalledOnce();
  expect(onOpenSharedWork).toHaveBeenCalledOnce();
});

it("shows the published public cover while private references remain ordinary work cards", () => {
  const actions = handlers();
  const items = [work("published"), work("opaque", { coverAssetRef: "private:asset/cloth-1" }),
    work("private", { visibility: "private" }), work("draft", { publicationStatus: "draft" }),
    work("hidden", { moderationStatus: "hidden" }), work("review", { policyDecision: "review" })];
  const view = render(<ProfileOwnedWorks {...actions} state={content(items)} />);
  const images = view.container.querySelectorAll("img");
  expect(images).toHaveLength(1);
  expect(images[0]!.getAttribute("src")).toBe(cover);
  for (const item of items) expect(view.getByText(item.title)).toBeDefined();
  const card = view.getByRole("button", { name: "衣橱作品 published，已发布，版本 2" });
  expect(card.getAttribute("title")).toBe(copy.openPublishing);
  fireEvent.click(card);
  expect(actions.onOpenPublishing).toHaveBeenCalledTimes(1);
  expect(actions.onSignIn).not.toHaveBeenCalled();
  expect(view.getByRole("button", { name: "衣橱作品 hidden，平台已隐藏，版本 2" })).toBeDefined();
});

it.each([
  "https://user:password@example.test/cloth.webp", "https://[invalid/cloth.webp", "http://127.0.0.1/cloth.webp",
  "http://example.test/cloth.webp", "file:///private/cloth.webp", "data:image/png;base64,AAAA",
  "javascript:alert(1)", "//example.test/cloth.webp", "/private/cloth.webp", "asset-unknown", null,
])("does not load an unsafe or private reference (%s) or break the neighboring public work", reference => {
  const view = render(<ProfileOwnedWorks {...handlers()} state={content([work("unknown", { coverAssetRef: reference }), work("public")])} />);
  expect(view.getByText("衣橱作品 unknown")).toBeDefined();
  expect(view.getByText("衣橱作品 public")).toBeDefined();
  const images = view.container.querySelectorAll("img");
  expect(images).toHaveLength(1);
  expect(images[0]!.getAttribute("src")).toBe(cover);
});

it("removes the thumbnail when the current authority makes a work private, then clears the list on sign-in-required", () => {
  const actions = handlers();
  const view = render(<ProfileOwnedWorks {...actions} state={content([work("current")])} />);
  expect(view.container.querySelectorAll("img")).toHaveLength(1);
  view.rerender(<ProfileOwnedWorks {...actions} state={content([work("current", { visibility: "private" })])} />);
  expect(view.container.querySelectorAll("img")).toHaveLength(0);
  expect(view.getByText("衣橱作品 current")).toBeDefined();
  view.rerender(<ProfileOwnedWorks {...actions} state={{ status: "authentication-required", message: "当前账号需要重新登录。", code: "AUTHENTICATION_REQUIRED", traceId: null }} />);
  expect(view.queryByText("衣橱作品 current")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.signIn }));
  expect(actions.onSignIn).toHaveBeenCalledTimes(1);
  expect(actions.onOpenPublishing).not.toHaveBeenCalled();
});

it("keeps the six-card preview and forwards both full-list forms to publishing management", () => {
  const actions = handlers();
  const items = Array.from({ length: 7 }, (_, index) => work(String(index)));
  const view = render(<ProfileOwnedWorks {...actions} state={content(items)} />);
  expect(view.container.querySelectorAll("img")).toHaveLength(6);
  expect(view.queryByText("衣橱作品 6")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.allCount.replace("{count}", "7") }));
  view.rerender(<ProfileOwnedWorks {...actions} state={content(items.slice(0, 2), "server-page-cursor")} />);
  const more = view.getByRole("button", { name: copy.all });
  expect(more.getAttribute("title")).toBe(copy.loadedHint.replace("{count}", "2"));
  fireEvent.click(more);
  expect(actions.onOpenPublishing).toHaveBeenCalledTimes(2);
});

it("keeps server errors and retry without showing old or substitute cover images", () => {
  const actions = handlers();
  const state: OwnedContentReadState = { status: "error", message: "读取作品暂时失败。", code: "OWNED_READ_FAILED", traceId: "trace-works", retryable: true };
  const view = render(<ProfileOwnedWorks {...actions} state={state} />);
  expect(view.getByText(state.message)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "查看问题详情" }));
  expect(view.getByText(/OWNED_READ_FAILED.*trace-works/)).toBeDefined();
  expect(view.container.querySelectorAll("img")).toHaveLength(0);
  fireEvent.click(view.getByRole("button", { name: copy.retry }));
  expect(actions.onRetry).toHaveBeenCalledTimes(1);
  view.rerender(<ProfileOwnedWorks {...actions} busy state={state} />);
  fireEvent.click(view.getByRole("button", { name: copy.retry }));
  expect(actions.onRetry).toHaveBeenCalledTimes(1);
});

it("leaves an empty account empty and opens the existing new-work flow", () => {
  const actions = handlers();
  const view = render(<ProfileOwnedWorks {...actions} state={{ status: "empty", items: [], nextCursor: null, capped: false, authority }} />);
  expect(view.getByText(copy.emptyTitle)).toBeDefined();
  expect(view.container.querySelectorAll("img[src]")).toHaveLength(0);
  fireEvent.click(view.getByRole("button", { name: copy.create }));
  expect(actions.onOpenPublishing).toHaveBeenCalledTimes(1);
});

it("cleans placeholder titles and keeps top-left badges only for hidden or non-published works", () => {
  const actions = handlers();
  const view = render(<ProfileOwnedWorks {...actions} state={content([
    work("pub-unnamed", { title: "未命名作品", body: "海边风衣分享", publicationStatus: "published", moderationStatus: "active" }),
    work("draft-empty", { title: "未命名作品", body: "", publicationStatus: "draft", moderationStatus: "active" }),
  ])} />);
  expect(view.queryByText("未命名作品")).toBeNull();
  expect(view.getByText("海边风衣分享")).toBeDefined();
  expect(view.getByText("我的分享")).toBeDefined();
  // Published active card shows compact single-line meta row without duplicating a top-left "已发布" badge.
  expect(view.queryByText("已发布")).toBeNull();
  expect(view.getByText("已发布 · 2026-09-08")).toBeDefined();
  // Draft card keeps its top-left status badge in addition to its meta row.
  expect(view.getByText("草稿")).toBeDefined();
  expect(view.getByText("草稿 · 2026-09-08")).toBeDefined();
});
