import type { ReactNode } from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  sessionStatus: "authenticated" as "authenticated" | "anonymous",
  inbox: vi.fn(),
  context: vi.fn(),
  open: vi.fn(),
  send: vi.fn(),
  createDraft: vi.fn(),
  publish: vi.fn(),
  recordShare: vi.fn(),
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
    sessionBinding: h.sessionStatus === "authenticated" ? "synthetic-share-sheet-binding-0001" : null,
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
  },
}));

vi.mock("../src/shared/content/publicContent.ts", () => ({
  publicContent: {
    recordShare: h.recordShare,
  },
}));

vi.mock("../src/shared/config/mobileRuntime.ts", () => ({
  mobileApiConfiguration: { status: "configured", baseUrl: "https://api.fcztcx.com", timeoutMs: 12000 },
}));

vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/shared/accessibility/useReducedMotion.ts", () => ({ useReducedMotion: () => true }));

import { ShareSheet } from "../src/shared/ui/ShareSheet.tsx";

beforeEach(() => {
  vi.clearAllMocks();
  h.sessionStatus = "authenticated";
  h.inbox.mockResolvedValue({
    items: [
      { id: "conv-1", kind: "conversation", category: "conversation", title: "林风", preview: "你好", role: "创作者", unread: 0, updatedAt: "2026-12-06T00:00:00Z" },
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

    // Recommend calls real recordShare and toggles active label.
    fireEvent.click(view.getByRole("button", { name: "推荐" }));
    await waitFor(() => expect(view.getByText("已推荐")).toBeDefined());

    // Copy link shows honest public URL card, and Poster opens real preview card.
    fireEvent.click(view.getByRole("button", { name: "复制链接" }));
    expect(await view.findByText("https://api.fcztcx.com/content/97000000-0000-4000-8000-000000000001")).toBeDefined();

    fireEvent.click(view.getByRole("button", { name: "生成海报" }));
    expect(view.getByText("精选分享")).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "关闭海报" }));

    // Native system share invokes React Native Share.share.
    fireEvent.click(view.getByRole("button", { name: "系统分享" }));
    await waitFor(() => expect(h.nativeShare).toHaveBeenCalledWith(expect.objectContaining({
      title: "雪峰白滑雪服",
      url: "https://api.fcztcx.com/content/97000000-0000-4000-8000-000000000001",
    })));
  });
});
