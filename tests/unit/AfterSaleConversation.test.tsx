import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AfterSaleConversation } from "../../src/app/components/AfterSaleConversation";
import { ApiRequestError, type ApiAfterSaleMessage } from "../../src/app/services/api";

const api = vi.hoisted(() => ({
  listAfterSaleConversation:vi.fn(),
  markAfterSaleConversationRead:vi.fn(),
  sendAfterSaleMessage:vi.fn(),
}));

vi.mock("../../src/app/services/api", async importOriginal => ({
  ...(await importOriginal<typeof import("../../src/app/services/api")>()),
  ...api,
}));

const requestId = "11111111-1111-4111-8111-111111111111";
const firstMessage: ApiAfterSaleMessage = {
  id:"22222222-2222-4222-8222-222222222222",
  request_id:requestId,
  sender_role:"merchant",
  audience:"participants",
  body:"我们已经收到材料，正在核对。",
  attachments:[],
  created_at:"2026-07-31T03:20:00.000Z",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AfterSaleConversation", () => {
  it("loads participant-visible messages and marks the latest high-water mark", async () => {
    api.listAfterSaleConversation.mockResolvedValue({
      items:[firstMessage],
      next_cursor:null,
      unread_count:1,
    });
    api.markAfterSaleConversationRead.mockResolvedValue({ unread_count:0 });
    render(<AfterSaleConversation requestId={requestId} viewerRole="consumer" />);

    const toggle = screen.getByRole("button", { name:/售后沟通/ });
    fireEvent.click(toggle);

    expect(await screen.findByText(firstMessage.body)).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-controls");
    expect(screen.getByRole("region", { name:"售后沟通记录与回复" })).toBeInTheDocument();
    expect(screen.getByRole("log", { name:"售后消息" })).toBeInTheDocument();
    await waitFor(() => expect(api.markAfterSaleConversationRead).toHaveBeenCalledWith(
      requestId,
      "consumer",
      firstMessage.id,
    ));
    expect(screen.getByText("仅售后参与方可见")).toBeInTheDocument();
  });

  it("reuses the same idempotency key after response loss and keeps the draft recoverable", async () => {
    const created: ApiAfterSaleMessage = {
      ...firstMessage,
      id:"33333333-3333-4333-8333-333333333333",
      sender_role:"consumer",
      body:"请问预计什么时候完成核对？",
      created_at:"2026-07-31T03:21:00.000Z",
    };
    api.listAfterSaleConversation.mockResolvedValue({
      items:[],
      next_cursor:null,
      unread_count:0,
    });
    api.markAfterSaleConversationRead.mockResolvedValue({ unread_count:0 });
    api.sendAfterSaleMessage
      .mockRejectedValueOnce(new ApiRequestError(
        "响应丢失",
        0,
        { code:"NETWORK_ERROR", retryable:true },
      ))
      .mockResolvedValueOnce(created);
    render(<AfterSaleConversation requestId={requestId} viewerRole="consumer" />);

    fireEvent.click(screen.getByRole("button", { name:/售后沟通/ }));
    const composer = await screen.findByPlaceholderText("补充问题或询问处理进度");
    expect(composer).toHaveAttribute("maxLength", "1000");
    expect(composer).toHaveAccessibleName("补充售后问题或询问处理进度");
    expect(composer).toHaveAccessibleDescription("0/1000 · 公开给售后参与方");
    fireEvent.change(composer, { target:{ value:created.body } });
    fireEvent.click(screen.getByRole("button", { name:"发送" }));
    await waitFor(() => expect(api.sendAfterSaleMessage).toHaveBeenCalledTimes(1));
    expect(composer).toHaveValue(created.body);
    expect(screen.getByRole("status")).toHaveTextContent(
      "响应丢失；草稿已保留，再次发送会核对原消息",
    );

    fireEvent.click(screen.getByRole("button", { name:"发送" }));
    await waitFor(() => expect(api.sendAfterSaleMessage).toHaveBeenCalledTimes(2));
    const firstKey = api.sendAfterSaleMessage.mock.calls[0][2].idempotencyKey;
    const retryKey = api.sendAfterSaleMessage.mock.calls[1][2].idempotencyKey;
    expect(retryKey).toBe(firstKey);
    expect(await screen.findByText(created.body)).toBeInTheDocument();
    expect(composer).toHaveValue("");
  });

  it("always sends public participant messages from role workbenches", async () => {
    api.listAfterSaleConversation.mockResolvedValue({
      items:[],
      next_cursor:null,
      unread_count:0,
    });
    api.markAfterSaleConversationRead.mockResolvedValue({ unread_count:0 });
    api.sendAfterSaleMessage.mockResolvedValue({
      ...firstMessage,
      id:"44444444-4444-4444-8444-444444444444",
      sender_role:"platform",
      body:"平台已收到申诉，预计今天完成复核。",
    });
    render(<AfterSaleConversation requestId={requestId} viewerRole="platform" />);

    fireEvent.click(screen.getByRole("button", { name:/售后沟通/ }));
    const composer = await screen.findByPlaceholderText("回复买家；内部处理信息请不要写在这里");
    fireEvent.change(composer, { target:{ value:"平台已收到申诉，预计今天完成复核。" } });
    fireEvent.click(screen.getByRole("button", { name:"发送" }));

    await waitFor(() => expect(api.sendAfterSaleMessage).toHaveBeenCalledWith(
      requestId,
      "platform",
      expect.objectContaining({ audience:"participants" }),
    ));
  });
});
