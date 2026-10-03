import { act, cleanup, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MobileApiError } from "../src/platform/network/apiError";
import type { PublicContent } from "../src/shared/content/publicContentTypes";

const boundary = vi.hoisted(() => ({
  session: { status: "authenticated", sessionBinding: "synthetic-account-A", busy: false },
  reaction: vi.fn(), follow: vi.fn(), detail: vi.fn(),
}));
vi.mock("react-native", async importOriginal => ({ ...await importOriginal<Record<string, unknown>>(),
  Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <section role="dialog">{children}</section> : null,
}));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => boundary.session }));
vi.mock("../src/shared/content/publicContent", () => ({ publicContent: {
  setReaction: boundary.reaction, setFollow: boundary.follow, getContentAuthority: boundary.detail,
} }));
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

const content: PublicContent = { id: "content-A", kind: "scene", title: "首页作品", body: "介绍", coverUrl: null, videoUrl: null,
  author: { id: "author-A", name: "作者", avatarUrl: null }, relatedProductIds: [], publicationVersion: 1,
  publishedAt: "2026-09-14T00:00:00Z", metrics: { saves: null, likes: 7, comments: 0, shares: 0 },
  viewer: { liked: false, saved: false, followingAuthor: false } };
const receipt = { value: true, requestId: "write-A", traceId: null, replayed: false };
const read = (value: PublicContent) => ({ value, scope: "content-detail", clientRequestId: "client-A", requestId: "read-A", traceId: null });
const offline = () => new MobileApiError({ kind: "network", code: "OFFLINE", message: "暂时无法确认", retryable: true });
function HomeWork() {
  const [current, setCurrent] = useState(content);
  return <PublicStoryPage content={current} height={700} onContentChange={setCurrent} onOpenContent={vi.fn()}
    relatedProductsMode={null} onChangeRelatedMode={vi.fn()} onCloseRelatedProducts={vi.fn()} onOpenProduct={vi.fn()} onOpenAccount={vi.fn()} />;
}
beforeEach(() => {
  for (const mock of [boundary.reaction, boundary.follow, boundary.detail]) mock.mockReset();
  boundary.session.sessionBinding = "synthetic-account-A";
  boundary.reaction.mockResolvedValue(receipt); boundary.follow.mockResolvedValue(receipt);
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
  expect(boundary[service]).toHaveBeenCalledTimes(2);
  expect(boundary[service].mock.calls[1]).toEqual(boundary[service].mock.calls[0]);
  expect(view.queryByText(pending)).toBeNull();
});

it("recovers from the inline notice and allows a subsequent cancellation with a new key", async () => {
  boundary.detail.mockRejectedValueOnce(offline()).mockResolvedValueOnce(read({ ...content, viewer: { ...content.viewer, liked: true }, metrics: { ...content.metrics, likes: 8 } }))
    .mockResolvedValueOnce(read(content));
  boundary.reaction.mockResolvedValueOnce(receipt).mockResolvedValueOnce({ ...receipt, replayed: true }).mockResolvedValueOnce({ ...receipt, value: false });
  const view = render(<HomeWork />);
  fireEvent.click(view.getByRole("button", { name: "点赞，7" }));
  fireEvent.click(await view.findByRole("button", { name: "点赞结果待确认，点此重试" }));
  fireEvent.click(await view.findByRole("button", { name: "取消点赞，8" }));
  await view.findByRole("button", { name: "点赞，7" });
  expect(view.queryByText("已取消点赞")).toBeNull();
  expect(boundary.reaction.mock.calls[1]).toEqual(boundary.reaction.mock.calls[0]);
  expect(boundary.reaction.mock.calls[2]?.slice(0, 3)).toEqual([content.id, "like", false]);
  expect(boundary.reaction.mock.calls[2]?.[3]).not.toBe(boundary.reaction.mock.calls[0]?.[3]);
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
  expect(boundary[service]).toHaveBeenCalledTimes(2);
  expect(boundary[service].mock.calls[1]).toEqual(boundary[service].mock.calls[0]);
  expect(view.queryByText("操作结果待确认，请重试。")).toBeNull();
});

it("keeps the unresolved action even when another hook action is called directly", async () => {
  boundary.detail.mockRejectedValueOnce(offline()).mockResolvedValue(read({ ...content, viewer: { ...content.viewer, liked: true } }));
  const { result } = renderHook(() => usePublicContentActions(content, vi.fn()));
  await act(async () => { await result.current.toggleLike(); });
  await act(async () => { await result.current.toggleSave(); await result.current.toggleFollow(); });
  expect(boundary.reaction).toHaveBeenCalledTimes(1); expect(boundary.follow).not.toHaveBeenCalled();
  await act(async () => { await result.current.toggleLike(); });
  expect(boundary.reaction.mock.calls[1]).toEqual(boundary.reaction.mock.calls[0]);
});

it("does not show or execute the previous work's retry after its ID changes", async () => {
  boundary.detail.mockRejectedValueOnce(offline());
  const { result, rerender } = renderHook(({ target }) => usePublicContentActions(target, vi.fn()), { initialProps: { target: content } });
  await act(async () => { await result.current.toggleLike(); });
  const oldRetry = result.current.mutation.retry;
  rerender({ target: { ...content, id: "content-B" } });
  expect(result.current.mutation.feedback.status).toBe("idle");
  await act(async () => { await oldRetry(); await result.current.mutation.retry(); });
  expect(boundary.reaction).toHaveBeenCalledTimes(1);
});

it("keeps the original desired state when a newer work read arrives before retry", async () => {
  const liked = { ...content, viewer: { ...content.viewer, liked: true } };
  boundary.detail.mockRejectedValueOnce(offline()).mockResolvedValue(read(liked));
  const { result, rerender } = renderHook(({ target }) => usePublicContentActions(target, vi.fn()), { initialProps: { target: content } });
  await act(async () => { await result.current.toggleLike(); });
  rerender({ target: liked });
  await act(async () => { await result.current.toggleLike(); });
  expect(boundary.reaction).toHaveBeenCalledTimes(2);
  expect(boundary.reaction.mock.calls[1]).toEqual(boundary.reaction.mock.calls[0]);
  expect(boundary.reaction.mock.calls[1]?.[2]).toBe(true);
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
