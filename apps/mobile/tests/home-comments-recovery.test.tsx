import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { createMobileApiClient, type MobileApiClient, type MobileApiRequestOptions } from "../src/platform/network/apiClient";
import type { PublicContent } from "../src/shared/content/publicContentTypes";
import type { PublicContentRepository } from "../src/shared/content/publicContentRepository";
import { MobileApiError } from "../src/platform/network/apiError";
import { Animated } from "react-native";
import { AppState } from "./native-test-boundary";

const boundary = vi.hoisted(() => ({
  session: { status: "authenticated", sessionBinding: "synthetic-account-A", busy: false }, client: null as MobileApiClient | null,
  create: vi.fn<(contentId: string, body: string, parentId: null, key: string) => Promise<Response>>(),
  detail: vi.fn<(contentId: string) => Promise<Response>>(), comments: vi.fn<(contentId: string) => Promise<Response>>(),
  list: vi.fn<PublicContentRepository["listComments"]>(),
}));
vi.mock("react-native", async importOriginal => ({ ...await importOriginal<Record<string, unknown>>(),
  Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <section role="dialog">{children}</section> : null,
  TextInput: ({ value, onChangeText, editable, accessibilityLabel }: { value: string; onChangeText: (value: string) => void; editable: boolean; accessibilityLabel: string }) => <input aria-label={accessibilityLabel} value={value} disabled={!editable} onChange={event => onChangeText(event.target.value)} />,
}));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => boundary.session }));
// Keep the initial presentation stale; mutation authority uses the real scoped repository.
vi.mock("../src/shared/content/publicContent", () => ({ publicContent: { listComments: boundary.list } }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: {
  request<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing typed client"); return boundary.client.request<T>(path, options); },
  requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing typed client"); return boundary.client.requestWithMetadata<T>(path, options); },
} }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12000 } }));
vi.mock("../src/shared/ui/FigmaIcon", () => ({ FigmaIcon: () => null }));
vi.mock("../src/shared/ui/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
import { PublicContentCommentsSheet } from "../src/features/content/PublicContentCommentsSheet";

const id = (value: number) => `97000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const content: PublicContent = { id: id(1), kind: "scene", title: "首页作品", body: "介绍", coverUrl: null, videoUrl: null,
  author: { id: id(8), name: "作者", avatarUrl: null }, relatedProductIds: [], publicationVersion: 1, publishedAt: "2026-09-14T00:00:00Z",
  metrics: { saves: null, likes: 0, comments: 0, shares: 0 }, viewer: { liked: false, saved: false, followingAuthor: false } };
const comment = (creationId = content.id, body = "保留原评论") => ({ id: id(9), creation_id: creationId, parent_id: null,
  author: { id: content.author.id, name: content.author.name, avatar_url: null }, body, created_at: "2026-09-14T00:00:00Z",
  moderation_status: "active", presentation_state: "active", viewer_can_delete: false });
const contentWire = (contentId: string) => ({ id: contentId, kind: content.kind, title: content.title, body: content.body,
  cover_url: null, video_url: null, author: { id: content.author.id, name: content.author.name, avatar_url: null }, related_product_ids: [],
  publication_version: 1, published_at: content.publishedAt, like_count: 0, comment_count: 1, share_count: 0,
  viewer_liked: false, viewer_saved: false, viewer_following: false });
function response(value: unknown, status = 200, key?: string) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-comment-response",
    ...(key ? { "X-Idempotency-Key": key, "X-Idempotency-Replayed": "false" } : {}) } });
}
const fetcher = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(), accept = vi.fn();
function sheet(visible = true, target = content) { return <PublicContentCommentsSheet content={target} visible={visible} onClose={vi.fn()} onContentChange={accept} />; }
function deferred<T>() { let finish!: (value: T) => void; return { promise: new Promise<T>(resolve => { finish = resolve; }), resolve: (value: T) => finish(value) }; }
function firstWrite() { const call = boundary.create.mock.calls[0]; if (!call) throw Error("Expected dispatched comment"); return call; }
beforeEach(() => {
  vi.clearAllMocks(); for (const mock of [boundary.list, boundary.comments, boundary.create, boundary.detail, fetcher]) mock.mockReset();
  boundary.session.sessionBinding = "synthetic-account-A"; AppState.currentState = "active";
  boundary.list.mockResolvedValue({ value: { items: [], nextCursor: null }, scope: "public-content-comments", auth: "optional", clientRequestId: "client-A", requestId: "read-A", traceId: null });
  boundary.comments.mockImplementation(async contentId => response({ items: [comment(contentId)], next_cursor: null }));
  boundary.create.mockImplementation(async (contentId, body, _parentId, key) => response(comment(contentId, body), 201, key));
  boundary.detail.mockRejectedValueOnce(new MobileApiError({ kind: "network", code: "OFFLINE", message: "结果确认暂时失败", retryable: true }))
    .mockImplementation(async contentId => response(contentWire(contentId)));
  fetcher.mockImplementation(async (input, init) => {
    const match = /^\/api\/content\/creations\/([^/]+)(\/comments)?$/u.exec(new URL(String(input)).pathname);
    const contentId = match?.[1]; if (!contentId) throw Error("Unexpected synthetic route");
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (typeof body.body !== "string" || body.parent_id !== null || typeof body.idempotency_key !== "string"
        || new Headers(init.headers).get("Idempotency-Key") !== body.idempotency_key) throw Error("Invalid comment command");
      return boundary.create(contentId, body.body, null, body.idempotency_key);
    }
    if (init?.method !== "GET") throw Error("Unexpected synthetic method");
    return match?.[2] ? boundary.comments(contentId) : boundary.detail(contentId);
  });
  boundary.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12000 },
    metadata: { platform: "ios", version: "synthetic-home-comments" }, fetchImplementation: fetcher,
    sessionProvider: { readAccessSession: async () => ({ accessToken: "synthetic-comment-token", sessionBinding: boundary.session.sessionBinding }), recoverAccessSession: async () => null } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("does not show or retry a previous work's mutation after the work changes in the same account", async () => {
  boundary.detail.mockReset().mockImplementation(async contentId => response(contentWire(contentId)));
  const held = deferred<Response>(); boundary.create.mockImplementationOnce(() => held.promise);
  const view = render(sheet()); await view.findByText("还没有评论");
  fireEvent.change(view.getByRole("textbox", { name: "评论内容" }), { target: { value: "旧作品评论" } }); fireEvent.click(view.getByRole("button", { name: "提交评论" }));
  await waitFor(() => expect(boundary.create).toHaveBeenCalledOnce()); const original = firstWrite();
  view.rerender(sheet(true, { ...content, id: id(2) }));
  fireEvent.change(view.getByRole("textbox", { name: "评论内容" }), { target: { value: "新作品草稿" } });
  await act(async () => { held.resolve(response(comment(original[0], original[1]), 201, original[3])); });
  expect((view.getByRole("textbox", { name: "评论内容" }) as HTMLInputElement).value).toBe("新作品草稿");
  expect(view.queryByRole("button", { name: "重试发送评论" })).toBeNull(); expect(accept).not.toHaveBeenCalled();
  expect(boundary.create).toHaveBeenCalledOnce(); expect(boundary.detail).not.toHaveBeenCalled(); expect(boundary.comments).not.toHaveBeenCalled();
});

it.each(["重试发送评论", "重试"])("recovers through %s after reopening without duplicating or retaining the sent draft", async label => {
  const view = render(sheet()); await view.findByText("还没有评论");
  const input = view.getByRole("textbox", { name: "评论内容" }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: "保留原评论" } }); fireEvent.click(view.getByRole("button", { name: "提交评论" }));
  await view.findByText("结果确认暂时失败"); expect(input.value).toBe("保留原评论"); const original = firstWrite();
  view.rerender(sheet(false)); view.rerender(sheet()); await view.findByText("还没有评论");
  fireEvent.click(view.getByRole("button", { name: label }));
  await waitFor(() => expect((view.getByRole("textbox", { name: "评论内容" }) as HTMLInputElement).value).toBe(""));
  expect(boundary.create).toHaveBeenCalledTimes(1); expect(original.slice(0, 3)).toEqual([content.id, "保留原评论", null]);
  expect(original[3]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  expect(boundary.detail).toHaveBeenCalledTimes(2); expect(boundary.comments).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  expect(view.queryByText("正在加载评论…")).toBeNull(); expect(view.getAllByText("保留原评论")).toHaveLength(1);
  expect(accept).toHaveBeenCalledWith(expect.objectContaining({ metrics: expect.objectContaining({ comments: 1 }) }));
});

it("clears a draft on account or work replacement and ignores an old successful submission", async () => {
  const held = deferred<Response>(); boundary.create.mockImplementationOnce(() => held.promise);
  const view = render(sheet()); await view.findByText("还没有评论");
  fireEvent.change(view.getByRole("textbox", { name: "评论内容" }), { target: { value: "账号 A 的草稿" } }); fireEvent.click(view.getByRole("button", { name: "提交评论" }));
  await waitFor(() => expect(boundary.create).toHaveBeenCalledOnce()); const original = firstWrite();
  boundary.session.sessionBinding = "synthetic-account-B"; view.rerender(sheet());
  expect((view.getByRole("textbox", { name: "评论内容" }) as HTMLInputElement).value).toBe("");
  fireEvent.change(view.getByRole("textbox", { name: "评论内容" }), { target: { value: "账号 B 的草稿" } });
  await act(async () => { held.resolve(response(comment(original[0], original[1]), 201, original[3])); });
  expect((view.getByRole("textbox", { name: "评论内容" }) as HTMLInputElement).value).toBe("账号 B 的草稿"); expect(accept).not.toHaveBeenCalled();
  view.rerender(sheet(true, { ...content, id: id(2) }));
  expect((view.getByRole("textbox", { name: "评论内容" }) as HTMLInputElement).value).toBe("");
  expect(boundary.create).toHaveBeenCalledOnce(); expect(boundary.detail).not.toHaveBeenCalled(); expect(boundary.comments).not.toHaveBeenCalled();
});

it.each(["重试发送评论", "重试"])("recovers a genuinely unknown comment through %s with the same original command", async label => {
  boundary.create.mockRejectedValueOnce(new MobileApiError({ kind: "network", code: "SYNTHETIC_UNKNOWN_WRITE", message: "评论发送结果暂时未知", retryable: true }));
  boundary.detail.mockReset().mockImplementation(async contentId => response(contentWire(contentId)));
  const view = render(sheet()); await view.findByText("还没有评论");
  const input = view.getByRole("textbox", { name: "评论内容" }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: "保留原评论" } }); fireEvent.click(view.getByRole("button", { name: "提交评论" }));
  await view.findByText("评论发送结果暂时未知"); expect(input.value).toBe("保留原评论"); expect(boundary.comments).not.toHaveBeenCalled(); expect(boundary.detail).not.toHaveBeenCalled();
  const original = firstWrite(); view.rerender(sheet(false)); view.rerender(sheet()); await view.findByText("还没有评论");
  fireEvent.click(view.getByRole("button", { name: label }));
  await waitFor(() => expect((view.getByRole("textbox", { name: "评论内容" }) as HTMLInputElement).value).toBe(""));
  expect(boundary.create).toHaveBeenCalledTimes(2); expect(boundary.create.mock.calls[1]?.[3]).toBe(original[3]);
  expect(boundary.create.mock.calls[1]?.slice(0, 3)).toEqual([content.id, "保留原评论", null]);
  expect(boundary.create.mock.calls[1]).toEqual(original); expect(boundary.comments).toHaveBeenCalledTimes(1); expect(boundary.detail).toHaveBeenCalledTimes(1);
  expect(view.queryByText("正在加载评论…")).toBeNull(); expect(view.getAllByText("保留原评论")).toHaveLength(1);
  expect(accept).toHaveBeenCalledWith(expect.objectContaining({ metrics: expect.objectContaining({ comments: 1 }) }));
});

it("keeps the last comment presentation during exit but disables its actions and re-reads on reopening", async () => {
  const view = render(sheet()); await view.findByText("还没有评论");
  let finish: ((result: { finished: boolean }) => void) | undefined;
  vi.spyOn(Animated, "timing").mockImplementation((_value, options) => ({
    start(callback) { if (options.toValue === 0) finish = callback; else callback?.({ finished: true }); },
    stop() {}, reset() {},
  }));
  view.rerender(sheet(false));
  expect(view.getByRole("dialog").textContent).toContain("还没有评论");
  expect(view.queryByText("正在加载评论…")).toBeNull();
  expect(boundary.list).toHaveBeenCalledTimes(1);
  act(() => finish?.({ finished: true }));
  expect(view.queryByRole("dialog")).toBeNull();
  const held = deferred<Awaited<ReturnType<PublicContentRepository["listComments"]>>>();
  boundary.list.mockReturnValueOnce(held.promise);
  view.rerender(sheet());
  expect(view.queryByText("还没有评论")).toBeNull();
  expect(boundary.list).toHaveBeenCalledTimes(2);
  await act(async () => held.resolve({ value: { items: [], nextCursor: null }, scope: "public-content-comments", auth: "optional", clientRequestId: "client-B", requestId: "read-B", traceId: null }));
  expect(view.getByText("还没有评论")).toBeDefined();
});

it("ignores an old close completion after a rapid reopen", async () => {
  const closed = vi.fn();
  const tree = (visible: boolean) => <PublicContentCommentsSheet content={content} visible={visible} onClose={vi.fn()} onClosed={closed} onContentChange={accept} />;
  const view = render(tree(true)); await view.findByText("还没有评论");
  let staleFinish: ((result: { finished: boolean }) => void) | undefined;
  vi.spyOn(Animated, "timing").mockImplementation((_value, options) => ({
    start(callback) { if (options.toValue === 0) staleFinish = callback; else callback?.({ finished: true }); },
    stop() {}, reset() {},
  }));
  view.rerender(tree(false));
  view.rerender(tree(true)); await view.findByText("还没有评论");
  act(() => staleFinish?.({ finished: true }));
  expect(closed).not.toHaveBeenCalled();
  expect(view.getByRole("dialog")).toBeDefined();
});

it("does not retain a closing presentation across an account or work replacement", async () => {
  const view = render(sheet()); await view.findByText("还没有评论");
  vi.spyOn(Animated, "timing").mockImplementation(() => ({ start() {}, stop() {}, reset() {} }));
  view.rerender(sheet(false));
  expect(view.getByText("还没有评论")).toBeDefined();
  boundary.session.sessionBinding = "synthetic-account-B";
  view.rerender(sheet(false, { ...content, id: id(2) }));
  expect(view.queryByText("还没有评论")).toBeNull();
  expect(boundary.list).toHaveBeenCalledTimes(1);
});
