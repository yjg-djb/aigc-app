import { act,cleanup,renderHook,waitFor } from "@testing-library/react";
import { afterEach,beforeEach,expect,it,vi } from "vitest";
import type { PublicContent } from "../src/shared/content/publicContentTypes";
const state=vi.hoisted(()=>({active:true,revision:0,client:{},list:vi.fn(),following:vi.fn(),binding:"synthetic-account-A"}));
vi.mock("../src/platform/auth/MobileSessionProvider",()=>({useMobileSession:()=>({status:"authenticated",sessionBinding:state.binding,accountRead:{status:"ready"}})}));
vi.mock("../src/platform/navigation/ScreenFocus",()=>({useScreenRequestGate:()=>({active:state.active,revision:state.revision,client:state.client,isActive:()=>state.active})}));
vi.mock("../src/shared/config/mobileRuntime",()=>({mobileApiConfiguration:{status:"configured",baseUrl:"https://synthetic.invalid"}}));
vi.mock("../src/shared/api/runtimeReadinessRepository",()=>({createRuntimeReadinessRepository:()=>({getSnapshots:async()=>[]}),assessRuntimeReadiness:()=>({status:"ready"})}));
vi.mock("../src/shared/content/publicContentRepository",()=>({createPublicContentRepository:()=>({listRecommended:state.list,listFollowing:state.following})}));
import { usePublicContentFeed } from "../src/features/content/usePublicContentFeed";
const content=(id:number):PublicContent=>({id:String(id),kind:"scene",title:`作品${id}`,body:"",coverUrl:null,videoUrl:null,author:{id:"author-A",name:"作者",avatarUrl:null},relatedProductIds:[],publicationVersion:1,publishedAt:"2026-09-14T00:00:00Z",metrics:{saves: null, likes:0,comments:0,shares:0},viewer:{liked:false,saved:false,followingAuthor:true}});
const read=(start:number,nextCursor:string|null)=>({value:{items:Array.from({length:20},(_,i)=>content(start+i)),nextCursor},auth:"optional",scope:"public-content-feed-recommend",clientRequestId:"client",requestId:`read-${start}`,traceId:null});
beforeEach(()=>{state.active=true;state.revision=0;state.binding="synthetic-account-A";state.list.mockReset();state.following.mockReset();});
afterEach(cleanup);
it("returns to a later work using fresh pages and never fetches while hidden",async()=>{
  state.list.mockImplementation(({cursor}:{cursor?:string})=>Promise.resolve(cursor?read(21,null):read(1,"page-2")));
  const hook=renderHook(()=>usePublicContentFeed("recommend",0,"25"));
  await waitFor(()=>expect(hook.result.current.state.status).toBe("content"));expect(state.list).toHaveBeenCalledTimes(2);
  // Hidden: nothing is fetched; the feed it showed stays (no blank loading screen on return, iOS 32 2026-11-09), marked as revalidating.
  state.active=false;state.revision+=1;hook.rerender();expect(hook.result.current.state.status).toBe("content");expect(hook.result.current.revalidating).toBe(true);expect(state.list).toHaveBeenCalledTimes(2);
  state.active=true;state.revision+=1;hook.rerender();await waitFor(()=>expect(state.list).toHaveBeenCalledTimes(4));
  await waitFor(()=>expect(hook.result.current.revalidating).toBe(false));
  const current=hook.result.current.state;if(current.status!=="content")throw new Error("missing fresh feed");expect(current.data.items[24]?.id).toBe("25");
});
it("bounds a missing or removed return target to five reads and 100 current works",async()=>{
  state.list.mockImplementation(({cursor}:{cursor?:string})=>{const page=Number(cursor??0);return Promise.resolve(read(page*20+1,String(page+1)));});
  const hook=renderHook(()=>usePublicContentFeed("recommend",0,"removed-work"));await waitFor(()=>expect(hook.result.current.state.status).toBe("content"));
  const current=hook.result.current.state;if(current.status!=="content")throw new Error("missing feed");expect(current.data.items).toHaveLength(100);expect(current.data.capped).toBe(true);expect(state.list).toHaveBeenCalledTimes(5);
});
it("accepts follow changes for all current author rows and fences an old scope callback",async()=>{
  state.list.mockResolvedValue(read(1,null));const hook=renderHook(()=>usePublicContentFeed("recommend"));await waitFor(()=>expect(hook.result.current.state.status).toBe("content"));
  const acceptOld=hook.result.current.acceptAuthoritative;
  act(()=>hook.result.current.acceptAuthoritative({...content(1),viewer:{liked:false,saved:false,followingAuthor:false}}));
  const current=hook.result.current.state;if(current.status!=="content")throw new Error("missing feed");expect(current.data.items.every(item=>!item.viewer.followingAuthor)).toBe(true);
  state.binding="synthetic-account-B";hook.rerender();await waitFor(()=>expect(hook.result.current.state.status).toBe("content"));
  act(()=>acceptOld({...content(1),title:"旧账号的迟到结果"}));
  expect(JSON.stringify(hook.result.current.state)).not.toContain("旧账号的迟到结果");
});
