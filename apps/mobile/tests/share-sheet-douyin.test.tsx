import type { ReactNode } from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  sessionStatus: "authenticated" as "authenticated" | "anonymous",
  sessionBinding: "synthetic-share-sheet-binding-0001" as string | null,
  publicWebBaseUrl: "https://web.fcztcx.com" as string | null,
  inbox: vi.fn(),
  context: vi.fn(),
  open: vi.fn(),
  send: vi.fn(),
  createDraft: vi.fn(),
  publish: vi.fn(),
  getPublication: vi.fn(),
  recordShare: vi.fn(),
  reportRecommendation: vi.fn(),
  nativeShare: vi.fn(),
  refreshMessages: vi.fn(),
}));

vi.mock("react-native", async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(),
  Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <section role="dialog">{children}</section> : null,
  Share: {
    sharedAction: "sharedAction",
    dismissedAction: "dismissedAction",
    share: h.nativeShare,
  },
}));

vi.mock("../src/platform/auth/mobileSessionContext.ts", () => ({
  useOptionalMobileSession: () => ({
    status: h.sessionStatus,
    sessionBinding: h.sessionStatus === "authenticated" ? h.sessionBinding : null,
    busy: false,
    signIn: vi.fn(),
    verify: vi.fn(),
  }),
}));

vi.mock("../src/features/messages/messageCenterContext.ts", () => ({
  useOptionalMessageCenter: () => ({ refresh: h.refreshMessages }),
}));

vi.mock("../src/shared/messages/messageCenterRepository.ts", () => ({
  createMessageCenterRepository: () => ({
    inbox: h.inbox,
    context: h.context,
    open: h.open,
    send: h.send,
  }),
}));

vi.mock("../src/shared/content/ownedContent.ts", () => ({
  ownedContent: {
    createDraft: h.createDraft,
    publish: h.publish,
    getPublication: h.getPublication,
  },
}));

vi.mock("../src/shared/content/publicContent.ts", () => ({
  publicContent: {
    recordShare: h.recordShare,
  },
}));

vi.mock("../src/shared/content/recommendationFeedback.ts", () => ({
  recommendationFeedback: {
    report: h.reportRecommendation,
  },
}));

vi.mock("../src/shared/config/mobileRuntime.ts", () => ({
  mobileApiConfiguration: { status: "configured", baseUrl: "https://api.fcztcx.com", timeoutMs: 12000 },
  get mobilePublicWebBaseUrl() { return h.publicWebBaseUrl; },
}));

vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/shared/accessibility/useReducedMotion.ts", () => ({ useReducedMotion: () => true }));

import { ShareSheet } from "../src/shared/ui/ShareSheet.tsx";
import { resolvePublicShareUrl } from "../src/platform/sharing/useShareFlow.ts";

beforeEach(() => {
  vi.clearAllMocks();
  h.sessionStatus = "authenticated";
  h.sessionBinding = "synthetic-share-sheet-binding-0001";
  h.publicWebBaseUrl = "https://web.fcztcx.com";
  h.inbox.mockResolvedValue({
    items: [
      { id: "conv-1", peerId: "97000000-0000-4000-8000-000000000071", kind: "conversation", category: "conversation", title: "林风", preview: "你好", role: "创作者", unread: 0, updatedAt: "2026-12-06T00:00:00Z" },
    ],
    nextCursor: null,
    summary: { total: 0, conversation: 0, interaction: 0, notification: 0 },
  });
  h.context.mockResolvedValue({
    target: { kind: "content", id: "97000000-0000-4000-8000-000000000001" },
    title: "雪峰白滑雪服",
    imageUrl: null,
    contacts: [{ id: "97000000-0000-4000-8000-000000000099", name: "雪线工作室", role: "creator" }],
  });
  h.open.mockResolvedValue({ id: "conv-opened" });
  h.send.mockResolvedValue({ id: "msg-1", conversationId: "conv-1", sequence: 1, mine: true, body: "sent", createdAt: "2026-12-06T00:00:00Z" });
  h.createDraft.mockResolvedValue({ publication: { id: "97000000-0000-4000-8000-000000000123", publicationVersion: 1, publicationStatus: "draft" } });
  h.publish.mockResolvedValue({ publication: { id: "97000000-0000-4000-8000-000000000123", publicationVersion: 2, publicationStatus: "published" } });
  h.recordShare.mockResolvedValue({ recorded: true, channel: "system_share" });
  h.nativeShare.mockResolvedValue({ action: "sharedAction" });
});

afterEach(cleanup);

describe("Douyin Scheme A ShareSheet", () => {
  it("loads real recent friends, sends DM share, reposts to daily, recommends, shows poster, and invokes native share", async () => {
    const view = render(
      <ShareSheet
        title="雪峰白滑雪服"
        authorName="雪线工作室"
        coverUrl="https://assets.example/snow.webp"
        target={{ kind: "content", id: "97000000-0000-4000-8000-000000000001", title: "雪峰白滑雪服" }}
        visible
        onClose={vi.fn()}
      />,
    );

    // Dead WeChat/Moments entries are removed; Douyin two-row structure is rendered.
    expect(view.getByText("分享给")).toBeDefined();
    expect(view.queryByText("微信好友")).toBeNull();
    expect(view.queryByText("朋友圈")).toBeNull();

    // Row 1 loads real contacts (creator + recent DM peer) and sends real private message.
    const friendBtn = await view.findByRole("button", { name: "私信分享给林风" });
    fireEvent.click(friendBtn);
    fireEvent.change(view.getByRole("textbox", { name: "私信附言" }), { target: { value: "挺好看的" } });
    fireEvent.click(view.getByRole("button", { name: "确认发送私信" }));
    await waitFor(() => expect(h.send).toHaveBeenCalledWith(
      "conv-1",
      expect.stringContaining("挺好看的"),
      expect.any(String),
    ));
    expect(view.getByText("已私信分享给 林风")).toBeDefined();

    // Repost to daily runs real createDraft + publish pipeline.
    fireEvent.click(view.getByRole("button", { name: "转发到日常" }));
    fireEvent.change(view.getByRole("textbox", { name: "转发日常附言" }), { target: { value: "冬日推荐" } });
    fireEvent.click(view.getByRole("button", { name: "立即发布日常" }));
    await waitFor(() => expect(h.createDraft).toHaveBeenCalledOnce());
    await waitFor(() => expect(h.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        creationId: "97000000-0000-4000-8000-000000000123",
        kind: "scene",
      }),
      expect.any(String),
    ));
    expect(view.getByText("已转发到日常动态")).toBeDefined();

    // Recommend calls ONLY real recordShare("recommend") and NEVER fabricates 120s watch/product_opened feedback (#23).
    fireEvent.click(view.getByRole("button", { name: "推荐" }));
    await waitFor(() => expect(view.getByText("已推荐")).toBeDefined());
    expect(h.recordShare).toHaveBeenCalledWith(
      "97000000-0000-4000-8000-000000000001",
      "recommend",
      expect.any(String),
    );
    expect(h.reportRecommendation).not.toHaveBeenCalled();

    // Copy link shows explicit configured public web URL (never guesses API domain), and Poster has honest screenshot + share-link copy (#28).
    fireEvent.click(view.getByRole("button", { name: "复制链接" }));
    expect(await view.findByText("https://web.fcztcx.com/content/97000000-0000-4000-8000-000000000001")).toBeDefined();

    fireEvent.click(view.getByRole("button", { name: "生成海报" }));
    expect(view.getByText("精选分享")).toBeDefined();
    expect(view.getByText("截屏可保存海报图片；下方按钮将调起系统分享公开链接")).toBeDefined();
    expect(view.getByRole("button", { name: "分享公开链接" })).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "关闭海报" }));

    // Native system share invokes React Native Share.share with configured public web URL.
    fireEvent.click(view.getByRole("button", { name: "系统分享" }));
    await waitFor(() => expect(h.nativeShare).toHaveBeenCalledWith(expect.objectContaining({
      title: "雪峰白滑雪服",
      url: "https://web.fcztcx.com/content/97000000-0000-4000-8000-000000000001",
    })));
  });

  it("never merges same-named distinct peers and delivers DM strictly to the chosen peer (#18)", async () => {
    h.inbox.mockResolvedValue({
      items: [
        { id: "conv-A", peerId: "97000000-0000-4000-8000-0000000000a1", kind: "conversation", category: "conversation", title: "林风", preview: "最近对话", role: "好友", unread: 0, updatedAt: "2026-12-06T00:00:00Z" },
      ],
      nextCursor: null,
      summary: { total: 0, conversation: 0, interaction: 0, notification: 0 },
    });
    h.context.mockResolvedValue({
      target: { kind: "content", id: "97000000-0000-4000-8000-000000000001" },
      title: "雪峰白滑雪服",
      imageUrl: null,
      contacts: [{ id: "97000000-0000-4000-8000-0000000000b2", name: "林风", role: "creator" }],
    });
    h.open.mockResolvedValue({ id: "conv-B-opened" });

    const view = render(
      <ShareSheet
        title="雪峰白滑雪服"
        target={{ kind: "content", id: "97000000-0000-4000-8000-000000000001", title: "雪峰白滑雪服" }}
        visible
        onClose={vi.fn()}
      />,
    );

    // Both same-named peers must remain distinct entries (2 buttons, never merged by name)
    const buttons = await view.findAllByRole("button", { name: "私信分享给林风" });
    expect(buttons).toHaveLength(2);

    // Selecting the creator entry (peer B) must open peer B's conversation and NEVER send into conv-A
    fireEvent.click(buttons[0]!);
    fireEvent.click(view.getByRole("button", { name: "确认发送私信" }));
    await waitFor(() => expect(h.open).toHaveBeenCalledWith(
      { kind: "content", id: "97000000-0000-4000-8000-000000000001" },
      "97000000-0000-4000-8000-0000000000b2",
      expect.any(String),
    ));
    await waitFor(() => expect(h.send).toHaveBeenCalledWith("conv-B-opened", expect.any(String), expect.any(String)));
    expect(h.send).not.toHaveBeenCalledWith("conv-A", expect.anything(), expect.anything());
  });

  it("reuses exact idempotency keys, openedConversationId, and draftId across DM and repost retries (#22)", async () => {
    h.open.mockResolvedValue({ id: "conv-opened-once" });
    h.send
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce({ id: "msg-1", conversationId: "conv-opened-once", sequence: 1, mine: true, body: "sent", createdAt: "2026-12-06T00:00:00Z" });
    h.publish
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce({ publication: { id: "97000000-0000-4000-8000-000000000123", publicationVersion: 2, publicationStatus: "published" } });

    const view = render(
      <ShareSheet
        title="雪峰白滑雪服"
        target={{ kind: "content", id: "97000000-0000-4000-8000-000000000001", title: "雪峰白滑雪服" }}
        visible
        onClose={vi.fn()}
      />,
    );

    // DM failure then retry: open called ONCE, send retried with identical idempotency key
    const creatorBtn = await view.findByRole("button", { name: "私信分享给雪线工作室" });
    fireEvent.click(creatorBtn);
    fireEvent.click(view.getByRole("button", { name: "确认发送私信" }));
    await waitFor(() => expect(h.send).toHaveBeenCalledTimes(1));
    const firstSendKey = h.send.mock.calls[0]![2];
    fireEvent.click(view.getByRole("button", { name: "确认发送私信" }));
    await waitFor(() => expect(h.send).toHaveBeenCalledTimes(2));
    expect(h.open).toHaveBeenCalledTimes(1);
    expect(h.send.mock.calls[1]![2]).toBe(firstSendKey);

    // Repost createDraft succeeds, publish fails then retries: createDraft called ONCE, publish reuses draftId + same key
    fireEvent.click(view.getByRole("button", { name: "转发到日常" }));
    fireEvent.click(view.getByRole("button", { name: "立即发布日常" }));
    await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
    const firstPublishKey = h.publish.mock.calls[0]![1];
    fireEvent.click(view.getByRole("button", { name: "立即发布日常" }));
    await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(2));
    expect(h.createDraft).toHaveBeenCalledTimes(1);
    expect(h.publish.mock.calls[1]![1]).toBe(firstPublishKey);
  });

  it("blocks private targets across all share channels, resets state on close/reopen, and resolves crowdfunding/unconfigured public URLs honestly (#27 2A, #28 3A)", () => {
    // #28: Explicit public web base URL required; never guess API origin; crowdfunding routes to /crowdfunding/:id
    expect(resolvePublicShareUrl({ kind: "crowdfunding", id: "cf-1", title: "众筹" }, "https://web.fcztcx.com")).toEqual({
      url: "https://web.fcztcx.com/crowdfunding/cf-1",
      reason: null,
    });
    expect(resolvePublicShareUrl({ kind: "content", id: "c-1", title: "作品" }, null).url).toBeNull();

    // #27 (2A): Private target shows honest notice and never opens DM/repost/poster/share
    const view = render(
      <ShareSheet
        title="未公开草稿"
        target={{ kind: "private", title: "未公开草稿" }}
        visible
        onClose={vi.fn()}
      />,
    );
    expect(view.getByText("该作品仅自己可见")).toBeDefined();
    expect(view.getByText("未公开发布的作品不可通过私信、转发或链接对外分享，公开后可随时分享给好友。")).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "转发到日常" }));
    fireEvent.click(view.getByRole("button", { name: "生成海报" }));
    fireEvent.click(view.getByRole("button", { name: "系统分享" }));
    expect(h.createDraft).not.toHaveBeenCalled();
    expect(h.nativeShare).not.toHaveBeenCalled();
    expect(view.queryByText("精选分享")).toBeNull();

    // Reopen resets sub-mode cleanly
    view.rerender(<ShareSheet title="公开作品" target={{ kind: "content", id: "97000000-0000-4000-8000-000000000001", title: "公开作品" }} visible onClose={vi.fn()} />);
    fireEvent.click(view.getByRole("button", { name: "转发到日常" }));
    expect(view.getByRole("button", { name: "立即发布日常" })).toBeDefined();
    view.rerender(<ShareSheet title="公开作品" target={{ kind: "content", id: "97000000-0000-4000-8000-000000000001", title: "公开作品" }} visible={false} onClose={vi.fn()} />);
    view.rerender(<ShareSheet title="公开作品" target={{ kind: "content", id: "97000000-0000-4000-8000-000000000001", title: "公开作品" }} visible onClose={vi.fn()} />);
    expect(view.queryByRole("button", { name: "立即发布日常" })).toBeNull();
  });
});
