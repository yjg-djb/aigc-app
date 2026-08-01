import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const publicationApi = vi.hoisted(() => ({
  create:vi.fn(),
  delete:vi.fn(),
  list:vi.fn(),
  appeal:vi.fn(),
  update:vi.fn(),
}));
vi.mock("../../src/app/services/api/contentPublication",() => ({
  createContentPublication:publicationApi.create,
  deleteContentPublication:publicationApi.delete,
  listMyContentPublications:publicationApi.list,
  submitContentPublicationAppeal:publicationApi.appeal,
  updateContentPublication:publicationApi.update,
}));

import { ConsumerContentPublicationPanel } from "../../src/app/components/ConsumerContentPublicationPanel";

const item = {
  id:"11111111-1111-4111-8111-111111111111",
  title:"矿砂城市短夹克",
  body:"从标准试穿素材出发",
  kind:"product" as const,
  creation_status:"completed",
  publication_status:"private" as const,
  publication_version:0,
  policy_decision:"allow" as const,
  moderation_status:"active" as const,
  review_note:null,
  published_at:null,
  updated_at:"2026-07-30T05:00:00.000Z",
};

afterEach(cleanup);

describe("consumer content publication panel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    publicationApi.list.mockResolvedValue([item,{ ...item,id:"22222222-2222-4222-8222-222222222222",title:"未完成草稿",creation_status:"draft" }]);
    publicationApi.create.mockResolvedValue({ ...item,publication_status:"published",publication_version:1 });
    publicationApi.appeal.mockResolvedValue({ id:"appeal-1",creation_id:item.id,publication_version:1,reason:"作品为原创并已补充源文件时间线",status:"pending",created_at:"2026-07-30T06:00:00.000Z",updated_at:"2026-07-30T06:00:00.000Z" });
  });

  it("shows only completed private works and publishes explicit public copy", async () => {
    const onPublished=vi.fn();
    const user=userEvent.setup();
    render(<ConsumerContentPublicationPanel onCreate={vi.fn()} onPublished={onPublished} />);

    expect(await screen.findByText(/矿砂城市短夹克 · 未发布/)).toBeInTheDocument();
    expect(screen.queryByText(/未完成草稿/)).not.toBeInTheDocument();
    expect(screen.getByText(/AI 提示词、制造参数及私人创作历史不会进入内容流/)).toBeInTheDocument();

    await user.click(screen.getByRole("button",{ name:"提交发布" }));
    await waitFor(() => expect(publicationApi.create).toHaveBeenCalled());
    expect(publicationApi.create.mock.calls[0][0]).toMatchObject({
      creation_id:item.id,
      title:item.title,
      body:item.body,
      expected_version:0,
    });
    expect(publicationApi.create.mock.calls[0][1]).toEqual(expect.any(String));
    expect(onPublished).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("作品已发布到真实内容流")).toBeInTheDocument();
  });

  it("submits one appeal for the current rejected publication version", async () => {
    publicationApi.list.mockResolvedValue([{ ...item,publication_status:"rejected",publication_version:1,review_note:"缺少原创过程或授权依据",publication_appeal:null }]);
    const user=userEvent.setup();
    render(<ConsumerContentPublicationPanel onCreate={vi.fn()} onPublished={vi.fn()} />);

    expect(await screen.findByText("缺少原创过程或授权依据")).toBeInTheDocument();
    await user.type(screen.getByRole("textbox",{ name:"发布申诉理由" }),"作品为原创并已补充源文件时间线");
    await user.click(screen.getByRole("button",{ name:"提交发布申诉" }));
    await waitFor(() => expect(publicationApi.appeal).toHaveBeenCalledWith(item.id,1,"作品为原创并已补充源文件时间线",expect.any(String)));
    expect(await screen.findByText("发布申诉待裁决")).toBeInTheDocument();
    expect(screen.queryByRole("button",{ name:"提交发布申诉" })).not.toBeInTheDocument();
  });

  it("does not offer another appeal after the same version was decided", async () => {
    publicationApi.list.mockResolvedValue([{ ...item,publication_status:"rejected",publication_version:1,review_note:"缺少原创过程或授权依据",publication_appeal:{ id:"appeal-1",creation_id:item.id,publication_version:1,reason:"作品为原创",status:"rejected",resolution_note:"补充材料仍不足",reviewed_at:"2026-07-30T07:00:00.000Z",created_at:"2026-07-30T06:00:00.000Z",updated_at:"2026-07-30T07:00:00.000Z" } }]);
    render(<ConsumerContentPublicationPanel onCreate={vi.fn()} onPublished={vi.fn()} />);

    expect(await screen.findByText("本版本申诉未通过")).toBeInTheDocument();
    expect(screen.getByText("裁决结论：补充材料仍不足")).toBeInTheDocument();
    expect(screen.queryByRole("button",{ name:"提交发布申诉" })).not.toBeInTheDocument();
    expect(screen.getByRole("button",{ name:"修改后重新提交" })).toBeInTheDocument();
  });
});
