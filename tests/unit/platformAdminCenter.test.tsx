import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformAdminCenterPage } from "../../src/app/components/PlatformAdminCenterPage";

afterEach(cleanup);

describe("platform admin center", () => {
  it("consolidates platform modules and routes from the overview", async () => {
    const user = userEvent.setup();
    const onSectionChange = vi.fn();
    render(<PlatformAdminCenterPage
      section="overview"
      presentationDemo
      onBack={vi.fn()}
      onRefreshCatalog={vi.fn().mockResolvedValue(undefined)}
      onSectionChange={onSectionChange}
    />);

    expect(screen.getByRole("heading", { name:"平台管理中心" })).toBeInTheDocument();
    expect(screen.getAllByText("商家治理").length).toBeGreaterThan(0);
    expect(screen.getAllByText("订单与售后").length).toBeGreaterThan(0);
    expect(screen.getAllByText("管理员权限").length).toBeGreaterThan(0);
    expect(screen.getByText("双重验证已完成")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name:/待审商家/ }));
    expect(onSectionChange).toHaveBeenCalledWith("merchants");
  });

  it("shows the administrator lifecycle and audit workspace in presentation mode", async () => {
    render(<PlatformAdminCenterPage
      section="roles"
      presentationDemo
      onBack={vi.fn()}
      onRefreshCatalog={vi.fn().mockResolvedValue(undefined)}
      onSectionChange={vi.fn()}
    />);

    expect(await screen.findByRole("heading", { name:"管理员与权限" })).toBeInTheDocument();
    expect(screen.getByText("已载入 2 个有效角色授权")).toBeInTheDocument();
    expect(screen.getByRole("button", { name:"分配管理员角色" })).toBeInTheDocument();
  });

  it("gives auditors an independent searchable workspace and trusted resource jump", async () => {
    const user = userEvent.setup();
    const onSectionChange = vi.fn();
    render(<PlatformAdminCenterPage section="audit" presentationDemo onBack={vi.fn()} onRefreshCatalog={vi.fn().mockResolvedValue(undefined)} onSectionChange={onSectionChange} />);
    expect(await screen.findByRole("heading", { name:"平台审计中心" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name:"查询审计" })).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name:"操作筛选" }), "backup_takeover.arm");
    await user.click(screen.getByRole("button", { name:"查询审计" }));
    expect(await screen.findByRole("heading", { name:"1 条当前结果" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:/backup_takeover.arm/ }));
    expect(screen.getByRole("dialog", { name:"审计事件详情" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name:"1 条当前结果" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:/打开管理员权限/ }));
    expect(onSectionChange).toHaveBeenCalledWith("roles");
  });

  it("shows the pre-authorized backup takeover workflow", async () => {
    const user = userEvent.setup();
    render(<PlatformAdminCenterPage section="roles" presentationDemo onBack={vi.fn()} onRefreshCatalog={vi.fn().mockResolvedValue(undefined)} onSectionChange={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name:"备用接管" }));
    expect(screen.getByRole("heading", { name:"创建预授权接管计划" })).toBeInTheDocument();
    expect(screen.getByText(/数据库只保存凭证摘要/)).toBeInTheDocument();
    expect(screen.getByText("已预授权")).toBeInTheDocument();
  });

  it("shows qualification expiry queues and governance history in presentation mode", async () => {
    const user = userEvent.setup();
    render(<PlatformAdminCenterPage
      section="merchants"
      presentationDemo
      onBack={vi.fn()}
      onRefreshCatalog={vi.fn().mockResolvedValue(undefined)}
      onSectionChange={vi.fn()}
    />);

    expect(await screen.findByRole("heading", { name:"平台商家治理" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"即将到期" }));
    await user.click(await screen.findByRole("button", { name:/NOVA 设计商店/ }));
    expect(screen.getByText("资质生命周期")).toBeInTheDocument();
    expect(screen.getByText("治理历史")).toBeInTheDocument();
    expect(screen.getByText(/年度资质复核通过/)).toBeInTheDocument();
  });

  it("shows content reports, manual review, and appeals in presentation mode", async () => {
    const user = userEvent.setup();
    render(<PlatformAdminCenterPage
      section="content"
      presentationDemo
      onBack={vi.fn()}
      onRefreshCatalog={vi.fn().mockResolvedValue(undefined)}
      onSectionChange={vi.fn()}
    />);

    expect(await screen.findByRole("heading", { name:"内容安全中心" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"待申诉" }));
    await user.click(await screen.findByRole("button", { name:/评论 · 轻量雕塑感斜挎包/ }));
    expect(screen.getByText("发布者申诉")).toBeInTheDocument();
    expect(screen.getByText(/联系方式已经打码/)).toBeInTheDocument();
    expect(screen.getByText("内容治理历史")).toBeInTheDocument();
  });

  it("gives publication rejection appeals a separate adjudication workflow", async () => {
    const user=userEvent.setup();
    render(<PlatformAdminCenterPage section="content" presentationDemo onBack={vi.fn()} onRefreshCatalog={vi.fn().mockResolvedValue(undefined)} onSectionChange={vi.fn()} />);

    await user.click(await screen.findByRole("button",{ name:"待申诉" }));
    await user.click(await screen.findByRole("button",{ name:/极光折线城市风衣/ }));
    expect(screen.getByText("发布审核申诉")).toBeInTheDocument();
    expect(screen.getByText(/私有提示词、素材路径和请求指纹不会进入裁决界面/)).toBeInTheDocument();
    expect(screen.getByRole("button",{ name:"驳回发布申诉" })).toBeDisabled();
    expect(screen.getByRole("button",{ name:"申诉通过并发布" })).toBeDisabled();
  });

  it("shows AI reliability, cost boundaries, safety events, and manual work in presentation mode", async () => {
    const user = userEvent.setup();
    render(<PlatformAdminCenterPage section="ai" presentationDemo onBack={vi.fn()} onRefreshCatalog={vi.fn().mockResolvedValue(undefined)} onSectionChange={vi.fn()} />);
    expect(await screen.findByRole("heading", { name:"AI 运营中心" })).toBeInTheDocument();
    expect(screen.getByText("AI 服务运行正常")).toBeInTheDocument();
    expect(screen.getByText("额度与成本边界")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name:"体验质量" }));
    expect(screen.getByText("体验飞行记录 · 15 分钟窗口")).toBeInTheDocument();
    expect(screen.getByText("不采集账号、原始网址、错误正文、提示词或素材。")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name:"运行红线" })).toBeInTheDocument();
    expect(screen.getByText("全部达标")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name:"告警外送运维轨道" })).toBeInTheDocument();
    expect(screen.getByText("外送恢复操作已锁定")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name:"死信" }));
    await user.click(screen.getByRole("button", { name:/worker_availability/ }));
    expect(screen.getByText("投递轨迹详情")).toBeInTheDocument();
    expect(screen.getByRole("button", { name:"使用原供应商重新排队" })).toBeDisabled();
    const experienceTab=screen.getByRole("tab", { name:"体验质量" });
    experienceTab.focus();
    await user.keyboard("{ArrowRight}");
    const taskTab=screen.getByRole("tab", { name:"人工任务" });
    expect(taskTab).toHaveFocus();
    expect(taskTab).toHaveAttribute("aria-selected","true");
    await user.click(screen.getByRole("button", { name:/生成任务需要人工处理/ }));
    expect(screen.getByText("人工处置")).toBeInTheDocument();
    expect(screen.getByText(/没有重复扣费/)).toBeInTheDocument();
    expect(screen.getByText("运营处理历史")).toBeInTheDocument();
  });
});
