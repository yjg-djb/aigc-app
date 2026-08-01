import { render,screen,waitFor,within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll,beforeEach,describe,expect,it,vi } from "vitest";

const interactionMocks=vi.hoisted(() => ({
  createContentComment:vi.fn(),
  deleteContentComment:vi.fn(),
  listPublicContentComments:vi.fn(),
  recordContentShare:vi.fn(),
  setContentFollow:vi.fn(),
  setContentReaction:vi.fn(),
}));
const safetyMocks=vi.hoisted(() => ({ submitContentReport:vi.fn() }));
const feedMocks=vi.hoisted(() => ({ loadMappedContentFeed:vi.fn() }));

vi.mock("../../src/app/services/api/contentInteractions",() => interactionMocks);
vi.mock("../../src/app/services/api/contentSafety",() => safetyMocks);
vi.mock("../../src/app/services/contentFeed",() => feedMocks);

import { DiscoverPage } from "../../src/app/pages/DiscoverPage";
import { productById } from "../../src/app/domain/catalog";

const creationId="11111111-1111-4111-8111-111111111111";
const creatorId="22222222-2222-4222-8222-222222222222";
const product={ ...productById(1),remoteId:"33333333-3333-4333-8333-333333333333" };
const story={
  id:creationId,
  kind:"product" as const,
  product,
  title:"公开作品",
  desc:"公开说明",
  creator:"创作者",
  creatorId,
  avatarImg:"/avatar.png",
  cover:product.img,
  tag:"社区作品",
  category:product.type,
  price:product.price,
  likes:9,
  comments:2,
  shares:1,
  height:520,
  viewerLiked:false,
  viewerSaved:false,
  viewerFollowing:false,
};

function renderPage() {
  return render(<DiscoverPage products={[product]} onNavigate={vi.fn()} onDetail={vi.fn()} onCustomize={vi.fn()} onCreatorDetail={vi.fn()} />);
}

describe("discover real account interactions",() => {
  beforeAll(() => {
    Object.defineProperty(HTMLMediaElement.prototype,"play",{ configurable:true,value:vi.fn().mockResolvedValue(undefined) });
    Object.defineProperty(HTMLMediaElement.prototype,"pause",{ configurable:true,value:vi.fn() });
  });

  beforeEach(() => {
    Object.values(interactionMocks).forEach(mock => mock.mockReset());
    safetyMocks.submitContentReport.mockReset().mockResolvedValue({ id:"report-1",status:"pending" });
    feedMocks.loadMappedContentFeed.mockReset().mockResolvedValue({ items:[story],nextCursor:null });
    interactionMocks.listPublicContentComments.mockResolvedValue({ items:[],next_cursor:null });
  });

  it("rolls back an optimistic like when the server rejects it",async () => {
    interactionMocks.setContentReaction.mockRejectedValue(new Error("offline"));
    const user=userEvent.setup();
    renderPage();
    const likeButton=await screen.findByRole("button",{ name:"点赞" });
    expect(within(likeButton).getByText("9")).toBeInTheDocument();

    await user.click(likeButton);
    await waitFor(() => expect(interactionMocks.setContentReaction).toHaveBeenCalledWith(creationId,"like",true,expect.any(String)));
    await waitFor(() => expect(likeButton).toHaveAttribute("aria-pressed","false"));
    expect(within(likeButton).getByText("9")).toBeInTheDocument();
  });

  it("restores a rejected comment draft and removes its optimistic count",async () => {
    interactionMocks.createContentComment.mockRejectedValue(new Error("offline"));
    const user=userEvent.setup();
    renderPage();
    const commentsButton=await screen.findByRole("button",{ name:"查看评论" });
    expect(within(commentsButton).getByText("2")).toBeInTheDocument();
    await user.click(commentsButton);
    const input=await screen.findByPlaceholderText("说说你对这个场景的想法");
    await user.type(input,"保留这条评论");
    await user.click(screen.getByRole("button",{ name:"发布" }));

    await waitFor(() => expect(interactionMocks.createContentComment).toHaveBeenCalledWith(creationId,"保留这条评论",null,expect.any(String)));
    await waitFor(() => expect(input).toHaveValue("保留这条评论"));
    expect(within(commentsButton).getByText("2")).toBeInTheDocument();
  });

  it("replies to a specific comment and preserves its parent relationship",async () => {
    const sourceComment={ id:"44444444-4444-4444-8444-444444444444",creation_id:creationId,parent_id:null,author:{ id:"55555555-5555-4555-8555-555555555555",name:"Mina",avatar_url:null },parent_author:null,body:"想看更多细节",moderation_status:"active" as const,presentation_state:"active" as const,viewer_can_delete:false,created_at:"2026-07-30T08:00:00.000Z" };
    interactionMocks.listPublicContentComments.mockResolvedValue({ items:[sourceComment],next_cursor:null });
    interactionMocks.createContentComment.mockResolvedValue({ ...sourceComment,id:"66666666-6666-4666-8666-666666666666",parent_id:sourceComment.id,parent_author:{ id:sourceComment.author.id,name:sourceComment.author.name },author:{ id:"current",name:"我",avatar_url:null },body:"这里补充说明" });
    const user=userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button",{ name:"查看评论" }));
    await user.click(await screen.findByRole("button",{ name:"回复 Mina" }));
    const input=screen.getByPlaceholderText("回复 @Mina");
    await user.type(input,"这里补充说明");
    await user.click(screen.getByRole("button",{ name:"回复" }));
    await waitFor(() => expect(interactionMocks.createContentComment).toHaveBeenCalledWith(creationId,"这里补充说明",sourceComment.id,expect.any(String)));
  });

  it("confirms author deletion and rolls the public count forward",async () => {
    const ownComment={ id:"44444444-4444-4444-8444-444444444444",creation_id:creationId,parent_id:null,author:{ id:"current",name:"我",avatar_url:null },parent_author:null,body:"准备删除",moderation_status:"active" as const,presentation_state:"active" as const,viewer_can_delete:true,created_at:"2026-07-30T08:00:00.000Z" };
    interactionMocks.listPublicContentComments.mockResolvedValue({ items:[ownComment],next_cursor:null });
    interactionMocks.deleteContentComment.mockResolvedValue({ id:ownComment.id,creation_id:creationId,status:"deleted" });
    const user=userEvent.setup();
    renderPage();
    const commentsButton=await screen.findByRole("button",{ name:"查看评论" });
    await user.click(commentsButton);
    await user.click(await screen.findByRole("button",{ name:"删除 我的评论" }));
    await user.click(screen.getByRole("button",{ name:"确认删除" }));
    await waitFor(() => expect(interactionMocks.deleteContentComment).toHaveBeenCalledWith(ownComment.id,expect.any(String)));
    expect(await screen.findByText("该评论已删除")).toBeInTheDocument();
    expect(within(commentsButton).getByText("1")).toBeInTheDocument();
  });

  it("submits a privacy-minimized comment report",async () => {
    const target={ id:"44444444-4444-4444-8444-444444444444",creation_id:creationId,parent_id:null,author:{ id:"55555555-5555-4555-8555-555555555555",name:"Mina",avatar_url:null },parent_author:null,body:"需要举报的内容",moderation_status:"active" as const,presentation_state:"active" as const,viewer_can_delete:false,created_at:"2026-07-30T08:00:00.000Z" };
    interactionMocks.listPublicContentComments.mockResolvedValue({ items:[target],next_cursor:null });
    const user=userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button",{ name:"查看评论" }));
    await user.click(await screen.findByRole("button",{ name:"举报 Mina的评论" }));
    await user.click(screen.getByRole("button",{ name:"辱骂攻击" }));
    await user.type(screen.getByPlaceholderText("补充说明（选填）"),"存在人身攻击");
    await user.click(screen.getByRole("button",{ name:"提交举报" }));
    await waitFor(() => expect(safetyMocks.submitContentReport).toHaveBeenCalledWith({ resource_type:"comment",resource_id:target.id,category:"abuse",details:"存在人身攻击" },expect.any(String)));
  });
});
