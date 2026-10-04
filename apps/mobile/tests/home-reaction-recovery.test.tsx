import { act, cleanup, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MobileApiError } from "../src/platform/network/apiError";
import { createMobileApiClient, type MobileApiClient, type MobileApiRequestOptions } from "../src/platform/network/apiClient";
import type { PublicContent } from "../src/shared/content/publicContentTypes";

const boundary = vi.hoisted(() => ({
  session: { status: "authenticated", sessionBinding: "synthetic-account-A", busy: false },
  client: null as MobileApiClient | null,
  reaction: vi.fn<(id: string, kind: "like" | "save", active: boolean, key: string) => Promise<typeof receipt>>(),
  follow: vi.fn<(id: string, active: boolean, key: string) => Promise<typeof receipt>>(),
  detail: vi.fn<(id: string) => Promise<ReturnType<typeof read>>>(),
}));
vi.mock("react-native", async importOriginal => ({ ...await importOriginal<Record<string, unknown>>(),
  Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <section role="dialog">{children}</section> : null,
}));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => boundary.session }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: {
  request<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing synthetic typed client"); return boundary.client.request<T>(path, options); },
  requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing synthetic typed client"); return boundary.client.requestWithMetadata<T>(path, options); },
} }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 } }));
vi.mock("../src/shared/ui/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("../src/shared/ui/FigmaIcon", () => ({ FigmaIcon: () => null }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/features/content/PublicContentCommentsSheet", () => ({ PublicContentCommentsSheet: () => null }));
vi.mock("../src/features/content/PublicEntityDetailScreen", () => ({ PublicEntityDetailScreen: () => null, contentAuthorSummary: (value: unknown) => value }));
vi.mock("../src/shared/ui/ShareSheet", () => ({ ShareSheet: () => null }));
vi.mock("../src/features/content/ContentRelatedProducts", () => ({ ContentRelatedProducts: () => null }));
vi.mock("../src/features/content/usePublicContentDetail", () => ({ usePublicContentDetail: () => {
  const [current, setCurrent] = useState(content);
  return { state: { status: "content", data: { content: current } }, acceptAuthoritative: setCurrent, retry: vi.fn() };
} }));
import { PublicStoryPage } from "../src/features/discover/PublicStoryPage";
import { PublicContentDetailScreen } from "../src/features/content/PublicContentDetailScreen";
import { usePublicContentActions } from "../src/features/content/usePublicContentActions";

const content: PublicContent = { id: "47000000-0000-4000-8000-000000000001", kind: "scene", title: "首页作品", body: "介绍", coverUrl: null, videoUrl: null,
  author: { id: "47000000-0000-4000-8000-000000000008", name: "作者", avatarUrl: null }, relatedProductIds: [], publicationVersion: 1,
  publishedAt: "2026-09-14T00:00:00Z", metrics: { saves: null, likes: 7, comments: 0, shares: 0 },
  viewer: { liked: false, saved: false, followingAuthor: false } };
const receipt = { value: true, requestId: "write-A", traceId: null, replayed: false };
const read = (value: PublicContent) => ({ value, scope: "content-detail", clientRequestId: "client-A", requestId: "read-A", traceId: null });
const offline = () => new MobileApiError({ kind: "network", code: "OFFLINE", message: "暂时无法确认", retryable: true });
function wire(value: PublicContent) {
  return { id: value.id, kind: value.kind, title: value.title, body: value.body, cover_url: value.coverUrl, video_url: value.videoUrl,
    author: { id: value.author.id, name: value.author.name, avatar_url: value.author.avatarUrl }, related_product_ids: value.relatedProductIds,
    publication_version: value.publicationVersion, published_at: value.publishedAt, like_count: value.metrics.likes,
    ...(value.metrics.saves === null ? {} : { save_count: value.metrics.saves }), comment_count: value.metrics.comments, share_count: value.metrics.shares,
    viewer_liked: value.viewer.liked, viewer_saved: value.viewer.saved, viewer_following: value.viewer.followingAuthor };
}
// Keep the existing presentation fixtures; exercise mutations through the real bound repository and typed HTTP client.
const fetcher = vi.fn<typeof fetch>(async (url, options) => {
  const path = new URL(String(url)).pathname;
  if (options?.method === "GET") {
    const match = /^\/api\/content\/creations\/([^/]+)$/u.exec(path);
    if (!match?.[1]) throw Error(`Unexpected authority route: ${path}`);
    const result = await boundary.detail(match[1]);
    return new Response(JSON.stringify(wire(result.value)), { status: 200, headers: { "Content-Type": "application/json", "X-Request-Id": result.requestId } });
  }
  if (options?.method !== "PUT") throw Error(`Unexpected method: ${options?.method}`);
  const raw: unknown = JSON.parse(String(options.body));
  if (!raw || typeof raw !== "object" || !("active" in raw) || typeof raw.active !== "boolean" || !("idempotency_key" in raw)) throw Error("Invalid synthetic write input");
  const key = new Headers(options.headers).get("Idempotency-Key");
  if (!key || raw.idempotency_key !== key) throw Error("The typed request must bind its body and header key");
  const reaction = /^\/api\/content\/creations\/([^/]+)\/reactions\/(like|save)$/u.exec(path);
  const follow = /^\/api\/content\/creators\/([^/]+)\/follow$/u.exec(path);
  const kind = reaction?.[2];
  const result = reaction?.[1] && (kind === "like" || kind === "save")
    ? await boundary.reaction(reaction[1], kind, raw.active, key)
    : follow?.[1] ? await boundary.follow(follow[1], raw.active, key) : null;
  if (!result) throw Error(`Unexpected mutation route: ${path}`);
  return new Response(JSON.stringify({ ...(reaction ? { kind } : {}), active: result.value }), { status: 200, headers: {
    "Content-Type": "application/json", "X-Request-Id": result.requestId, "X-Idempotency-Key": key, "X-Idempotency-Replayed": String(result.replayed),
  } });
});
function HomeWork() {
  const [current, setCurrent] = useState(content);
  return <PublicStoryPage content={current} height={700} onContentChange={setCurrent} onOpenContent={vi.fn()}
    relatedProductsMode={null} onChangeRelatedMode={vi.fn()} onCloseRelatedProducts={vi.fn()} onOpenProduct={vi.fn()} onOpenAccount={vi.fn()} />;
}
beforeEach(() => {
  for (const mock of [boundary.reaction, boundary.follow, boundary.detail]) mock.mockReset();
  fetcher.mockClear();
  boundary.session.sessionBinding = "synthetic-account-A";
  boundary.reaction.mockResolvedValue(receipt); boundary.follow.mockResolvedValue(receipt);
  boundary.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 },
    metadata: { platform: "ios", version: "synthetic-phase47" }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: "synthetic-token", sessionBinding: boundary.session.sessionBinding }), recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
});
afterEach(cleanup);

it.each([
  ["点赞，7", "取消点赞，8", "点赞结果待确认，点此重试", "liked", "reaction"],
  ["收藏，—", "取消收藏，—", "收藏结果待确认，点此重试", "saved", "reaction"],
  ["关注", "已关注", "关注结果待确认，点此重试", "followingAuthor", "follow"],
] as const)("retries %s through its original button and unlocks other interactions only after authority", async (label, confirmed, pending, field, service) => {
  const current = { ...content, viewer: { ...content.viewer, [field]: true }, metrics: { ...content.metrics, likes: field === "liked" ? 8 : 7 } };
  boundary.detail.mockRejectedValueOnce(offline()).mockResolvedValue(read(current));
  const view = render(<HomeWork />);
  fireEvent.click(view.getByRole("button", { name: label }));
  await view.findByText(pending);
  expect(view.queryByRole("dialog")).toBeNull();
  for (const other of ["点赞，7", "收藏，—", "关注"].filter(value => value !== label)) {
    expect((view.getByRole("button", { name: other }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(view.getByRole("button", { name: other }));
  }
  expect(boundary.reaction.mock.calls.length + boundary.follow.mock.calls.length).toBe(1);
  fireEvent.click(view.getByRole("button", { name: label }));
  await waitFor(() => expect((view.getByRole("button", { name: confirmed }) as HTMLButtonElement).disabled).toBe(false));
  // A validated receipt is retained: the original button retries only the authority GET.
  expect(boundary[service]).toHaveBeenCalledTimes(1);
  expect(boundary.detail.mock.calls).toEqual([[content.id], [content.id]]);
  expect(view.queryByText(pending)).toBeNull();
});

it("recovers from the inline notice and allows a subsequent cancellation with a new key", async () => {
  boundary.detail.mockRejectedValueOnce(offline()).mockResolvedValueOnce(read({ ...content, viewer: { ...content.viewer, liked: true }, metrics: { ...content.metrics, likes: 8 } }))
    .mockResolvedValueOnce(read(content));
  boundary.reaction.mockResolvedValueOnce(receipt).mockResolvedValueOnce({ ...receipt, value: false });
  const view = render(<HomeWork />);
  fireEvent.click(view.getByRole("button", { name: "点赞，7" }));
  fireEvent.click(await view.findByRole("button", { name: "点赞结果待确认，点此重试" }));
  fireEvent.click(await view.findByRole("button", { name: "取消点赞，8" }));
  await view.findByRole("button", { name: "点赞，7" });
  expect(view.queryByText("已取消点赞")).toBeNull();
  expect(boundary.reaction).toHaveBeenCalledTimes(2);
  expect(boundary.detail.mock.calls).toEqual([[content.id], [content.id], [content.id]]);
  expect(boundary.reaction.mock.calls[1]?.slice(0, 3)).toEqual([content.id, "like", false]);
  expect(boundary.reaction.mock.calls[1]?.[3]).not.toBe(boundary.reaction.mock.calls[0]?.[3]);
});

it.each([
  ["点赞，7", "取消点赞，8", "liked", "reaction", "已点赞"],
  ["收藏作品", "取消收藏", "saved", "reaction", "已收藏"],
  ["关注创作者", "取消关注创作者", "followingAuthor", "follow", "已关注创作者"],
] as const)("keeps pending detail %s recoverable and blocks the other two actions", async (label, confirmed, field, service, success) => {
  boundary.detail.mockRejectedValueOnce(offline()).mockResolvedValueOnce(read({ ...content,
    viewer: { ...content.viewer, [field]: true }, metrics: { ...content.metrics, likes: field === "liked" ? 8 : 7 },
  }));
  const view = render(<PublicContentDetailScreen contentId={content.id} onBack={vi.fn()} onOpenContent={vi.fn()} onOpenProduct={vi.fn()} onContentChange={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: label }));
  await view.findByText("操作结果待确认，请重试。");
  for (const other of ["点赞，7", "收藏作品", "关注创作者"].filter(value => value !== label)) {
    expect((view.getByRole("button", { name: other }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(view.getByRole("button", { name: other }));
  }
  expect((view.getByRole("button", { name: label }) as HTMLButtonElement).disabled).toBe(false);
  expect((view.getByRole("button", { name: "返回" }) as HTMLButtonElement).disabled).toBe(false);
  expect((view.getByRole("button", { name: "查看评论，0" }) as HTMLButtonElement).disabled).toBe(false);
  expect(boundary.reaction.mock.calls.length + boundary.follow.mock.calls.length).toBe(1);
  // Cover both the original action and the existing explicit recovery button.
  fireEvent.click(view.getByRole("button", { name: field === "saved" ? "重试" : label }));
  await waitFor(() => expect(view.queryByText("操作结果待确认，请重试。")).toBeNull());
  expect(view.queryAllByText(success)).toHaveLength(field === "saved" ? 1 : 0);
  expect((view.getByRole("button", { name: confirmed }) as HTMLButtonElement).disabled).toBe(false);
  for (const other of ["点赞，7", "收藏作品", "关注创作者"].filter(value => value !== label)) {
    expect((view.getByRole("button", { name: other }) as HTMLButtonElement).disabled).toBe(false);
  }
  expect(boundary[service]).toHaveBeenCalledTimes(1);
  expect(boundary.detail.mock.calls).toEqual([[content.id], [content.id]]);
  expect(view.queryByText("操作结果待确认，请重试。")).toBeNull();
});

it("keeps the unresolved action even when another hook action is called directly", async () => {
  boundary.reaction.mockRejectedValueOnce(offline());
  boundary.detail.mockResolvedValue(read({ ...content, viewer: { ...content.viewer, liked: true } }));
  const { result } = renderHook(() => usePublicContentActions(content, vi.fn()));
  await act(async () => { await result.current.toggleLike(); });
  await act(async () => { await result.current.toggleSave(); await result.current.toggleFollow(); });
  expect(boundary.reaction).toHaveBeenCalledTimes(1); expect(boundary.follow).not.toHaveBeenCalled();
  expect(boundary.detail).not.toHaveBeenCalled();
  await act(async () => { await result.current.toggleLike(); });
  expect(boundary.reaction).toHaveBeenCalledTimes(2);
  expect(boundary.reaction.mock.calls[1]).toEqual(boundary.reaction.mock.calls[0]);
  const writes = fetcher.mock.calls.filter(([, options]) => options?.method === "PUT");
  expect(writes[1]?.[1]?.body).toBe(writes[0]?.[1]?.body);
});

it("does not show or execute the previous work's retry after its ID changes", async () => {
  boundary.detail.mockRejectedValueOnce(offline());
  const { result, rerender } = renderHook(({ target }) => usePublicContentActions(target, vi.fn()), { initialProps: { target: content } });
  await act(async () => { await result.current.toggleLike(); });
  const oldRetry = result.current.mutation.retry;
  rerender({ target: { ...content, id: "47000000-0000-4000-8000-000000000002" } });
  expect(result.current.mutation.feedback.status).toBe("idle");
  await act(async () => { await oldRetry(); await result.current.mutation.retry(); });
  expect(boundary.reaction).toHaveBeenCalledTimes(1);
});

it("keeps the original desired state when a newer work read arrives before retry", async () => {
  const liked = { ...content, viewer: { ...content.viewer, liked: true } };
  // No receipt exists for the first write; a newer presentation must not replace its desired value or key.
  boundary.reaction.mockRejectedValueOnce(offline());
  boundary.detail.mockResolvedValue(read(liked));
  const { result, rerender } = renderHook(({ target }) => usePublicContentActions(target, vi.fn()), { initialProps: { target: content } });
  await act(async () => { await result.current.toggleLike(); });
  expect(boundary.detail).not.toHaveBeenCalled();
  rerender({ target: liked });
  await act(async () => { await result.current.toggleLike(); });
  expect(boundary.reaction).toHaveBeenCalledTimes(2);
  expect(boundary.reaction.mock.calls[1]).toEqual(boundary.reaction.mock.calls[0]);
  expect(boundary.reaction.mock.calls[1]?.[2]).toBe(true);
  const writes = fetcher.mock.calls.filter(([, options]) => options?.method === "PUT");
  expect(writes[1]?.[1]?.body).toBe(writes[0]?.[1]?.body);
});


it("displays the authoritative save aggregate after saving and cancellation, never local increments", async () => {
  let finish!: (value: ReturnType<typeof read>) => void;
  boundary.detail.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<HomeWork />);
  fireEvent.click(view.getByRole("button", { name: "收藏，—" }));
  await waitFor(() => expect(boundary.detail).toHaveBeenCalledOnce());
  expect(view.queryByRole("button", { name: "取消收藏，1" })).toBeNull();
  await act(async () => finish(read({ ...content, metrics: { ...content.metrics, saves: 18 }, viewer: { ...content.viewer, saved: true } })));
  boundary.reaction.mockResolvedValue({ ...receipt, value: false });
  boundary.detail.mockResolvedValue(read({ ...content, metrics: { ...content.metrics, saves: 23 } }));
  fireEvent.click(await view.findByRole("button", { name: "取消收藏，18" }));
  await view.findByRole("button", { name: "收藏，23" });
});
