import { fireEvent,render,screen,waitFor } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const {setContentFollow,setContentReaction}=vi.hoisted(()=>({setContentFollow:vi.fn(),setContentReaction:vi.fn()}));
vi.mock("../../src/app/features/content/api",()=>({setContentFollow,setContentReaction}));

import { usePublicContentInteractions } from "../../src/app/features/content/usePublicContentInteractions";
import { PublicContentInteractionFeedback } from "../../src/app/features/discover/PublicContentInteractionFeedback";
import type { ContentFeedItem } from "../../src/app/features/content/types";

const creationId="95000000-0000-4000-8000-000000000001",authorId="95000000-0000-4000-8000-000000000002";
const authority:ContentFeedItem={id:creationId,kind:"scene",title:"权威作品",body:"作品说明",cover_url:"/cover.webp",author:{id:authorId,name:"作者"},related_product_ids:[],publication_version:1,published_at:"2026-09-05T01:00:00.123456Z",like_count:2,comment_count:0,share_count:0,viewer_liked:true,viewer_saved:false,viewer_following:false};

function result(){return{content:authority,receipt:{idempotencyKey:"server-overridden-by-test",replayed:false,requestId:"interaction-write"},authorityEvidence:[{auth:"optional" as const,scope:"public-content-detail" as const,requestId:"interaction-authority"}]};}
function Harness({scope}:{readonly scope:string}){
  const interactions=usePublicContentInteractions({readScope:scope}),liked=interactions.authorityFor(creationId)?.viewer_liked??false;
  return <><button type="button" aria-label="互动点赞" aria-pressed={liked} disabled={interactions.isBusy("like",creationId)} onClick={()=>void interactions.react(creationId,"like",!liked)}>点赞</button><PublicContentInteractionFeedback status={interactions.latest} onRetry={()=>void interactions.retryLatest()}/></>;
}

describe("public content interaction authority",()=>{
  beforeEach(()=>{setContentFollow.mockReset();setContentReaction.mockReset();});

  it("retries an ambiguous write with the same caller-owned key and accepts only authority",async()=>{
    setContentReaction.mockRejectedValueOnce(Object.assign(new Error("互动结果未知"),{code:"INTERACTION_UNKNOWN",traceId:"write-trace"})).mockImplementationOnce(async(_id:string,_kind:string,_active:boolean,key:string)=>({...result(),receipt:{...result().receipt,idempotencyKey:key}}));
    render(<Harness scope="account-a"/>);
    fireEvent.click(screen.getByRole("button",{name:"互动点赞"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("互动结果未知");
    expect(screen.getByRole("button",{name:"互动点赞"})).toHaveAttribute("aria-pressed","false");
    const firstKey=setContentReaction.mock.calls[0]?.[3];
    fireEvent.click(screen.getByRole("button",{name:"使用同一幂等意图重试"}));
    await waitFor(()=>expect(setContentReaction).toHaveBeenCalledTimes(2));
    expect(setContentReaction.mock.calls[1]?.[3]).toBe(firstKey);
    await waitFor(()=>expect(screen.getByRole("button",{name:"互动点赞"})).toHaveAttribute("aria-pressed","true"));
    expect(screen.getByText(/已获服务端权威确认/u)).toBeInTheDocument();
  });

  it("drops a late mutation result after the account scope changes",async()=>{
    let resolveResult:(value:ReturnType<typeof result>)=>void=()=>undefined;
    setContentReaction.mockReturnValueOnce(new Promise(resolve=>{resolveResult=resolve;}));
    const view=render(<Harness scope="account-a"/>);
    fireEvent.click(screen.getByRole("button",{name:"互动点赞"}));
    expect(screen.getByRole("status")).toHaveTextContent("权威重读");
    view.rerender(<Harness scope="account-b"/>);resolveResult(result());
    await waitFor(()=>expect(screen.queryByText(/已获服务端权威确认/u)).not.toBeInTheDocument());
    expect(screen.getByRole("button",{name:"互动点赞"})).toHaveAttribute("aria-pressed","false");
  });
});
