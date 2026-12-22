import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiExperienceSettings } from "../../src/app/features/management/AiExperienceSettings";
import { suggestedExperiencePolicy, type ExperienceTransport } from "../../src/app/features/management/ai-experience-client";
import type { ExperienceSnapshot } from "../../shared/ai-experience-policy.ts";

const initial: ExperienceSnapshot = {
  revision: 0,
  draft: null,
  current: null,
  scheduled: null,
  history: [],
  checkedAt: "2026-11-07T00:00:00.000Z",
  application: "configuration_only",
};

afterEach(cleanup);

describe("admin experience settings", () => {
  it("removes the ignored daily.total input and disabled tier buttons, and links to the single daily quota panel", async () => {
    const client: ExperienceTransport = { read: async () => initial, update: vi.fn() };
    render(<AiExperienceSettings client={client} canEdit={false} canPublish={false} />);
    expect(await screen.findByLabelText(/每日恢复时间/)).toBeDisabled();
    expect(screen.queryByLabelText(/每人每日 AI 次数/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "普通用户" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "等级用户" })).not.toBeInTheDocument();
    const quotaLink = screen.getByRole("link", { name: /前往调整每日免费额度/ });
    expect(quotaLink).toHaveAttribute("href", "/manage/platform/ai-operations#daily-quota");
    expect(screen.getAllByText(/新注册用户 \/ 已实名用户 \/ 已下单买家 \/ 认证创作者/).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/L1|L2|L3|L4/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "保存草稿" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "核对并发布" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "权限说明" }));
    expect(screen.getByText(/当前权限：仅查看/)).toBeInTheDocument();
  });

  it("keeps purchase bonuses read-only for a publisher", async () => {
    render(<AiExperienceSettings client={{ read: async () => initial, update: vi.fn() }} canEdit canPublish />);
    expect(await screen.findByLabelText(/每日恢复时间/)).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "购买赠送" }));
    expect(screen.getByRole("checkbox", { name: "购买赠送规则" })).toBeDisabled();
    expect(screen.getByLabelText(/最低实付商品金额/)).toBeDisabled();
  });

  it("validates inputs and preserves values after a failed save", async () => {
    const update = vi.fn().mockRejectedValue(new Error("配置已被其他管理员修改，请刷新后重新核对"));
    render(<AiExperienceSettings client={{ read: async () => initial, update }} canEdit canPublish />);
    const input = await screen.findByLabelText(/每日恢复时间/);
    fireEvent.change(screen.getByLabelText("变更原因"), { target: { value: "依据近期反馈调整" } });
    fireEvent.change(input, { target: { value: "25" } });
    expect(screen.getByRole("button", { name: "保存草稿" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("配置已被其他管理员修改");
    expect(input).toHaveValue(6);
    expect(screen.queryByText("草稿已保存。")).not.toBeInTheDocument();
  });

  it("reuses the same intent on uncertain retry and rereads the saved draft", async () => {
    let state = initial;
    const update = vi.fn<ExperienceTransport["update"]>()
      .mockRejectedValueOnce(new Error("连接中断，请重试"))
      .mockImplementation(async command => {
        if (command.action !== "save_draft") throw Error("unexpected");
        state = { ...initial, revision: 1, draft: command.policy };
        return { replayed: false, snapshot: state };
      });
    render(<AiExperienceSettings client={{ read: async () => state, update }} canEdit canPublish={false} />);
    await screen.findByLabelText(/每日恢复时间/);
    fireEvent.change(screen.getByLabelText("变更原因"), { target: { value: "设置初始体验规则" } });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("草稿已保存"));
    expect(update.mock.calls[0][0].idempotencyKey).toBe(update.mock.calls[1][0].idempotencyKey);
    expect(state.draft).toEqual(suggestedExperiencePolicy);
  });

  it("does not fabricate saved success when the verification read fails", async () => {
    const read = vi.fn().mockResolvedValueOnce(initial).mockRejectedValueOnce(new Error("读取失败"));
    render(
      <AiExperienceSettings
        client={{ read, update: async () => ({ replayed: false, snapshot: { ...initial, revision: 1 } }) }}
        canEdit
        canPublish
      />,
    );
    await screen.findByLabelText(/每日恢复时间/);
    fireEvent.change(screen.getByLabelText("变更原因"), { target: { value: "保存后回读验证" } });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("读取失败");
    expect(screen.queryByText("草稿已保存。")).not.toBeInTheDocument();
  });
});
