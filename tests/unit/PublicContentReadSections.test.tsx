import { fireEvent,render,screen,waitFor } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const {createContentComment,usePublicContentComments}=vi.hoisted(()=>({createContentComment:vi.fn(),usePublicContentComments:vi.fn()}));
vi.mock("../../src/app/features/content/api",()=>({createContentComment}));
vi.mock("../../src/app/features/content/usePublicContentComments",()=>({usePublicContentComments}));

import { PublicContentCommentsSheet } from "../../src/app/features/discover/PublicContentReadSections";
import type { ShareItem } from "../../src/app/features/discover/DiscoverPage";
import type { ContentComment } from "../../src/app/features/content/types";

const creationId="92000000-0000-4000-8000-000000000001",commentId="92000000-0000-4000-8000-000000000002",authorId="92000000-0000-4000-8000-000000000003";
const item={id:creationId,kind:"scene",product:{id:1,title:"商品",img:"/product.webp",price:"¥99",type:"戒指",story:"商品故事"},title:"真实作品",desc:"作品说明",creator:"作者",creatorId:authorId,avatarImg:"/avatar.webp",cover:"/cover.webp",tag:"场景",category:"戒指",price:"¥99",likes:1,comments:1,height:300} as ShareItem;
const created:ContentComment={id:commentId,creation_id:creationId,parent_id:null,author:{id:authorId,name:"评论用户"},body:"保持同一评论意图",moderation_status:"active",presentation_state:"active",viewer_can_delete:true,created_at:"2026-09-05T00:00:00.123456Z"};
const authorityContent={id:creationId,kind:"scene",title:"真实作品",body:"作品说明",cover_url:"/cover.webp",author:{id:authorId,name:"作者"},related_product_ids:[],publication_version:1,published_at:"2026-09-05T00:00:00.123456Z",like_count:1,comment_count:2,share_count:0,viewer_liked:false,viewer_saved:false,viewer_following:false};

function controller(overrides:Readonly<Record<string,unknown>>={}){
  return{items:[],nextCursor:null,loading:false,pageBusy:false,failure:null,pageFailure:null,evidence:[],capped:false,reload:vi.fn(),loadMore:vi.fn(),acceptCreated:vi.fn(),...overrides};
}

describe("public content read sections",()=>{
  beforeEach(()=>{createContentComment.mockReset();usePublicContentComments.mockReset();usePublicContentComments.mockReturnValue(controller());});

  it("announces a first-page comment failure with trace evidence and an explicit retry",()=>{
    const reload=vi.fn();
    usePublicContentComments.mockReturnValue(controller({failure:{code:"CONTENT_COMMENT_CURSOR_INVALID",message:"评论范围已变化",traceId:"comment-trace"},reload}));
    render(<PublicContentCommentsSheet item={item} localComments={[]} onClose={vi.fn()} onLocalComment={vi.fn()} onRemoteCreated={vi.fn()} readScope="account-a" remote commentSamples={[]}/>);
    expect(screen.getByRole("alert")).toHaveTextContent("评论范围已变化");
    expect(screen.getByRole("alert")).toHaveTextContent("CONTENT_COMMENT_CURSOR_INVALID");
    expect(screen.getByRole("alert")).toHaveTextContent("comment-trace");
    fireEvent.click(screen.getByRole("button",{name:"重试评论首屏"}));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("keeps one caller-owned comment key after an ambiguous failure and exposes the failure",async()=>{
    const acceptCreated=vi.fn(),onRemoteCreated=vi.fn();
    usePublicContentComments.mockReturnValue(controller({acceptCreated}));
    createContentComment.mockRejectedValueOnce(Object.assign(new Error("提交结果未知"),{code:"COMMENT_WRITE_UNKNOWN",traceId:"write-trace"})).mockResolvedValueOnce({comment:created,content:authorityContent});
    render(<PublicContentCommentsSheet item={item} localComments={[]} onClose={vi.fn()} onLocalComment={vi.fn()} onRemoteCreated={onRemoteCreated} readScope="account-a" remote commentSamples={[]}/>);
    fireEvent.change(screen.getByRole("textbox",{name:"评论内容"}),{target:{value:"保持同一评论意图"}});
    fireEvent.click(screen.getByRole("button",{name:"发布"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("提交结果未知");
    const firstKey=createContentComment.mock.calls[0]?.[3];
    fireEvent.click(screen.getByRole("button",{name:"发布"}));
    await waitFor(()=>expect(createContentComment).toHaveBeenCalledTimes(2));
    expect(createContentComment.mock.calls[1]?.[3]).toBe(firstKey);
    expect(acceptCreated).toHaveBeenCalledWith(created);
    expect(onRemoteCreated).toHaveBeenCalledWith(authorityContent);
  });
});
