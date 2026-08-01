import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const contentSafetyMocks = vi.hoisted(() => ({
  listContentSafetyCases:vi.fn(),
  listContentSafetyCaseEvents:vi.fn(),
  moderateContentCase:vi.fn(),
}));

vi.mock("../../src/app/services/api/contentSafety", () => contentSafetyMocks);
vi.mock("../../src/app/services/api/contentPublication", () => ({
  reviewContentPublication:vi.fn(),
  reviewContentPublicationAppeal:vi.fn(),
}));

import { PlatformContentSafetyPage } from "../../src/app/components/PlatformContentSafetyPage";

function makeEvent(index:number) {
  return {
    id:`content-event-${index}`,
    resource_type:"creation" as const,
    resource_id:"content-case-1",
    actor_role:"platform" as const,
    action:"start_review" as const,
    from_status:"active",
    to_status:"reviewing",
    reason:`治理记录 ${String(index).padStart(2,"0")}`,
    created_at:"2026-07-31T09:00:00.000Z",
  };
}

function makeCase(index:number) {
  const id=`content-case-${index}`;
  return {
    id:`creation:${id}`,
    resource_type:"creation" as const,
    resource_id:id,
    owner_id:"creator-pagination",
    title:`内容案件 ${String(index).padStart(2,"0")}`,
    body:"用于验证内容安全队列采用有界渲染。",
    image_url:`https://example.com/content-${index}.webp`,
    publication_status:"published",
    moderation_status:"active",
    moderation_reason:null,
    created_at:"2026-07-31T09:00:00.000Z",
    reports:[{
      id:`report-${index}`,
      resource_type:"creation" as const,
      resource_id:id,
      category:"infringement" as const,
      details:"测试举报证据",
      status:"pending" as const,
      resolution:null,
      created_at:"2026-07-31T09:00:00.000Z",
      updated_at:"2026-07-31T09:00:00.000Z",
      resolved_at:null,
    }],
    appeals:[],
    events:[],
    active_report:{
      id:`report-${index}`,
      resource_type:"creation" as const,
      resource_id:id,
      category:"infringement" as const,
      details:"测试举报证据",
      status:"pending" as const,
      resolution:null,
      created_at:"2026-07-31T09:00:00.000Z",
      updated_at:"2026-07-31T09:00:00.000Z",
      resolved_at:null,
    },
    active_appeal:null,
  };
}

afterEach(cleanup);

describe("platform content safety bounded rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const cases=Array.from({ length:45 }, (_, index) => makeCase(index + 1));
    contentSafetyMocks.listContentSafetyCases.mockImplementation(async (_queue, _type, options) => {
      if (options?.cursor === "content-cursor-40") return { items:cases.slice(40),has_more:false,next_cursor:null };
      if (options?.cursor === "content-cursor-20") return { items:cases.slice(20,40),has_more:true,next_cursor:"content-cursor-40" };
      return { items:cases.slice(0,20),has_more:true,next_cursor:"content-cursor-20" };
    });
    const events=Array.from({ length:45 }, (_, index) => makeEvent(index + 1));
    contentSafetyMocks.listContentSafetyCaseEvents.mockImplementation(async (_resourceType, _resourceId, options) => {
      if (options?.cursor === "event-cursor-40") return { items:events.slice(40),has_more:false,next_cursor:null };
      if (options?.cursor === "event-cursor-20") return { items:events.slice(20,40),has_more:true,next_cursor:"event-cursor-40" };
      return { items:events.slice(0,20),has_more:true,next_cursor:"event-cursor-20" };
    });
  });

  it("renders content cases in batches of twenty", async () => {
    const user = userEvent.setup();
    render(<PlatformContentSafetyPage onBack={vi.fn()} />);

    await screen.findByText("内容案件 01");
    expect(screen.getAllByTestId("platform-content-case-card")).toHaveLength(20);
    expect(screen.queryByText("内容案件 21")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name:"加载更多内容案件（已显示 20）" }));
    expect(screen.getAllByTestId("platform-content-case-card")).toHaveLength(40);

    await user.click(screen.getByRole("button", { name:"加载更多内容案件（已显示 40）" }));
    expect(screen.getAllByTestId("platform-content-case-card")).toHaveLength(45);
    expect(screen.queryByRole("button", { name:/加载更多内容案件/ })).not.toBeInTheDocument();
  });

  it("keeps a long governance history bounded until requested", async () => {
    const user = userEvent.setup();
    render(<PlatformContentSafetyPage onBack={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name:/内容案件 01/ }));
    expect(screen.getByText("治理记录 20", { exact:false })).toBeInTheDocument();
    expect(screen.queryByText("治理记录 21", { exact:false })).not.toBeInTheDocument();

    expect(contentSafetyMocks.listContentSafetyCaseEvents).toHaveBeenCalledWith("creation","content-case-1",{ limit:20 });
    await user.click(screen.getByRole("button", { name:"加载更多治理历史（已显示 20）" }));
    expect(screen.getByText("治理记录 40", { exact:false })).toBeInTheDocument();
    expect(screen.queryByText("治理记录 41", { exact:false })).not.toBeInTheDocument();
    expect(contentSafetyMocks.listContentSafetyCaseEvents).toHaveBeenLastCalledWith("creation","content-case-1",{ cursor:"event-cursor-20",limit:20 });
  });

  it("keeps the case detail visible and can retry a failed history read", async () => {
    contentSafetyMocks.listContentSafetyCaseEvents
      .mockReset()
      .mockRejectedValueOnce(new Error("network unavailable"))
      .mockResolvedValueOnce({ items:[makeEvent(1)],has_more:false,next_cursor:null });
    const user=userEvent.setup();
    render(<PlatformContentSafetyPage onBack={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name:/内容案件 01/ }));
    expect(await screen.findByText("无法读取内容治理历史")).toBeInTheDocument();
    expect(screen.getByText("内容案件 01")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name:"重新读取治理历史" }));
    expect(await screen.findByText("治理记录 01", { exact:false })).toBeInTheDocument();
    expect(contentSafetyMocks.listContentSafetyCaseEvents).toHaveBeenCalledTimes(2);
  });

  it("refreshes the first queue page after a moderation state change", async () => {
    const cases=Array.from({ length:21 }, (_, index) => makeCase(index + 1));
    const updated={
      ...cases[0],
      moderation_status:"reviewing" as const,
      active_report:{ ...cases[0].active_report!,status:"under_review" as const },
      events:[],
    };
    contentSafetyMocks.listContentSafetyCases
      .mockReset()
      .mockResolvedValueOnce({ items:cases.slice(0,20),has_more:true,next_cursor:"reported-cursor" })
      .mockResolvedValueOnce({ items:cases.slice(1,21),has_more:false,next_cursor:null });
    contentSafetyMocks.moderateContentCase.mockResolvedValue(updated);
    const user=userEvent.setup();
    render(<PlatformContentSafetyPage onBack={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name:/内容案件 01/ }));
    await user.type(screen.getByPlaceholderText("填写证据判断、处理结论或申诉复核说明，至少 4 个字符"),"证据已经完成复核");
    await user.click(screen.getByRole("button", { name:"进入人工复核" }));
    expect(await screen.findByText("案件已进入人工复核")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name:"返回内容队列" }));
    await waitFor(() => expect(contentSafetyMocks.listContentSafetyCases).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("内容案件 01")).not.toBeInTheDocument();
    expect(screen.getByText("内容案件 21")).toBeInTheDocument();
    expect(contentSafetyMocks.listContentSafetyCases).toHaveBeenLastCalledWith("reported","all",{ limit:20 });
  });
});
