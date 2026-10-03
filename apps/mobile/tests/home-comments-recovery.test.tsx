import { act,cleanup,fireEvent,render,waitFor } from "@testing-library/react";
import { afterEach,beforeEach,expect,it,vi } from "vitest";
import type { PublicContent } from "../src/shared/content/publicContentTypes";
import { MobileApiError } from "../src/platform/network/apiError";
import type { ReactNode } from "react";

const boundary=vi.hoisted(()=>({session:{status:"authenticated",sessionBinding:"synthetic-account-A",busy:false},create:vi.fn(),detail:vi.fn(),comments:vi.fn(),list:vi.fn()}));
vi.mock("react-native",async importOriginal=>({...await importOriginal<Record<string,unknown>>(),
  Modal:({visible,children}:{visible:boolean;children:ReactNode})=>visible?<section role="dialog">{children}</section>:null,
  TextInput:({value,onChangeText,editable,accessibilityLabel}:{value:string;onChangeText:(value:string)=>void;editable:boolean;accessibilityLabel:string})=><input aria-label={accessibilityLabel} value={value} disabled={!editable} onChange={event=>onChangeText(event.target.value)}/>,
}));
vi.mock("../src/platform/auth/MobileSessionProvider",()=>({useMobileSession:()=>boundary.session}));
vi.mock("../src/shared/content/publicContent",()=>({publicContent:{createComment:boundary.create,getContentAuthority:boundary.detail,listCommentsAuthority:boundary.comments,listComments:boundary.list}}));
vi.mock("../src/shared/ui/FigmaIcon",()=>({FigmaIcon:()=>null}));
vi.mock("../src/shared/ui/AppIcon",()=>({AppIcon:()=>null}));
vi.mock("../src/shared/accessibility/useReducedMotion",()=>({useReducedMotion:()=>true}));
import { PublicContentCommentsSheet } from "../src/features/content/PublicContentCommentsSheet";

const content:PublicContent={id:"content-A",kind:"scene",title:"首页作品",body:"介绍",coverUrl:null,videoUrl:null,author:{id:"author-A",name:"作者",avatarUrl:null},relatedProductIds:[],publicationVersion:1,publishedAt:"2026-09-14T00:00:00Z",metrics:{saves: null, likes:0,comments:0,shares:0},viewer:{liked:false,saved:false,followingAuthor:false}};
const comment={id:"comment-A",creationId:content.id,parentId:null,author:content.author,body:"保留原评论",createdAt:"2026-09-14T00:00:00Z",presentationState:"active",viewerCanDelete:false};
const read=(value:unknown,scope:string)=>({value,scope,auth:"optional",clientRequestId:"client-A",requestId:"read-A",traceId:null});
const accept=vi.fn();
function sheet(visible=true,target=content){return <PublicContentCommentsSheet content={target} visible={visible} onClose={vi.fn()} onContentChange={accept}/>;}
beforeEach(()=>{
  vi.clearAllMocks();for(const mock of [boundary.list,boundary.comments,boundary.create,boundary.detail])mock.mockReset();boundary.session.sessionBinding="synthetic-account-A";
  boundary.list.mockResolvedValue(read({items:[],nextCursor:null},"public-content-comments"));
  boundary.comments.mockResolvedValue(read({items:[comment],nextCursor:null},"content-comments"));
  boundary.create.mockResolvedValue({value:comment,requestId:"write-A",traceId:null,replayed:false});
  boundary.detail.mockRejectedValueOnce(new MobileApiError({kind:"network",code:"OFFLINE",message:"结果确认暂时失败",retryable:true}))
    .mockResolvedValue(read({...content,metrics:{...content.metrics,comments:1}},"content-detail"));
});

it("does not show or retry a previous work's mutation after the work changes in the same account",async()=>{
  boundary.detail.mockReset().mockResolvedValue(read(content,"content-detail"));
  let finish!:(value:unknown)=>void;boundary.create.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const view=render(sheet());await view.findByText("还没有评论");
  fireEvent.change(view.getByRole("textbox",{name:"评论内容"}),{target:{value:"旧作品评论"}});fireEvent.click(view.getByRole("button",{name:"提交评论"}));
  view.rerender(sheet(true,{...content,id:"content-B"}));
  fireEvent.change(view.getByRole("textbox",{name:"评论内容"}),{target:{value:"新作品草稿"}});
  await act(async()=>{finish({value:comment,requestId:"old-write",traceId:null,replayed:false});});
  expect((view.getByRole("textbox",{name:"评论内容"}) as HTMLInputElement).value).toBe("新作品草稿");
  expect(view.queryByRole("button",{name:"重试发送评论"})).toBeNull();expect(accept).not.toHaveBeenCalled();
});
afterEach(cleanup);

it.each(["重试发送评论","重试"])("recovers through %s after reopening without duplicating or retaining the sent draft",async(label)=>{
  const view=render(sheet());await view.findByText("还没有评论");
  const input=view.getByRole("textbox",{name:"评论内容"}) as HTMLInputElement;
  fireEvent.change(input,{target:{value:"保留原评论"}});fireEvent.click(view.getByRole("button",{name:"提交评论"}));
  await view.findByText("结果确认暂时失败");expect(input.value).toBe("保留原评论");
  view.rerender(sheet(false));view.rerender(sheet());await view.findByText("还没有评论");
  fireEvent.click(view.getByRole("button",{name:label}));
  await waitFor(()=>expect((view.getByRole("textbox",{name:"评论内容"}) as HTMLInputElement).value).toBe(""));
  expect(boundary.create).toHaveBeenCalledTimes(2);expect(boundary.create.mock.calls[1]![3]).toBe(boundary.create.mock.calls[0]![3]);
  expect(boundary.create.mock.calls[1]!.slice(0,3)).toEqual([content.id,"保留原评论",null]);
  expect(view.queryByText("正在加载评论…")).toBeNull();expect(view.getAllByText("保留原评论")).toHaveLength(1);
  expect(accept).toHaveBeenCalledWith(expect.objectContaining({metrics:expect.objectContaining({comments:1})}));
});

it("clears a draft on account or work replacement and ignores an old successful submission",async()=>{
  let finish!:(value:unknown)=>void;boundary.create.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const view=render(sheet());await view.findByText("还没有评论");
  fireEvent.change(view.getByRole("textbox",{name:"评论内容"}),{target:{value:"账号 A 的草稿"}});fireEvent.click(view.getByRole("button",{name:"提交评论"}));
  boundary.session.sessionBinding="synthetic-account-B";view.rerender(sheet());
  expect((view.getByRole("textbox",{name:"评论内容"}) as HTMLInputElement).value).toBe("");
  fireEvent.change(view.getByRole("textbox",{name:"评论内容"}),{target:{value:"账号 B 的草稿"}});
  await act(async()=>{finish({value:comment,requestId:"old-write",traceId:null,replayed:false});});
  expect((view.getByRole("textbox",{name:"评论内容"}) as HTMLInputElement).value).toBe("账号 B 的草稿");expect(accept).not.toHaveBeenCalled();
  view.rerender(sheet(true,{...content,id:"content-B"}));
  expect((view.getByRole("textbox",{name:"评论内容"}) as HTMLInputElement).value).toBe("");
});
