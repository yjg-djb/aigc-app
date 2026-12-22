import { cloneElement, type ReactNode } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OwnedContentPublication } from "../src/shared/content/ownedContentTypes";
const t=vi.hoisted(()=>({
  feedback:{status:"idle"} as Record<string,unknown>,
  items:[] as OwnedContentPublication[],
  readStatus:"auto" as "auto" | "loading" | "authentication-required",
  sessionStatus:"authenticated" as "authenticated" | "signed-out" | "booting",
  renderHistoryHeader:false,
  create:vi.fn(),updateDraft:vi.fn(),publish:vi.fn(),reset:vi.fn(),restore:vi.fn(),saved:vi.fn(),
}));
const mediaId="92000000-0000-4000-8000-000000000001";
vi.mock("../src/features/materials/useCreativeMaterials",()=>({useCreativeMaterials:()=>({
 items:[{id:mediaId,name:"封面",contentType:"image/png",previewUrl:"https://synthetic.invalid/preview"}],busy:false,progress:0,error:"",picker:null,choices:[],canRetry:false,restore:t.restore,
 album:vi.fn(),open:vi.fn(),remove:vi.fn(),retry:vi.fn(),closePicker:vi.fn(),
})}));
vi.mock("../src/features/publication/useOwnedContentPublications",()=>({useOwnedContentPublications:()=>({
 state:t.readStatus==="loading"?{status:"loading"}:t.readStatus==="authentication-required"?{status:"authentication-required",code:"AUTHENTICATION_REQUIRED",message:"请先登录",traceId:null}:{status:t.items.length?"content":"empty",items:t.items,nextCursor:null},
 session:{status:t.sessionStatus,sessionBinding:t.sessionStatus==="authenticated"?"synthetic-publishing-account":null,busy:false,signIn:vi.fn(),traceId:null},
 acceptAuthoritative:vi.fn(),retry:vi.fn(),loadingMore:false,maxLoaded:100,loadMore:vi.fn(),
})}));
vi.mock("../src/features/publication/useOwnedContentMutationController",()=>({useOwnedContentMutationController:()=>({
 feedback:t.feedback,busy:false,payloadLocked:false,createDraft:t.create,updateDraft:t.updateDraft,publish:t.publish,reset:t.reset,retry:vi.fn(),withdraw:vi.fn(),
})}));
vi.mock("../src/features/publication/OwnedPublicationList",()=>({OwnedPublicationList:({header}:{header?:ReactNode})=>t.renderHistoryHeader?(header??null):null}));
vi.mock("../src/shared/ui/AppModal",()=>({AppModal:({visible,children}:{visible?:boolean;children?:unknown})=>visible?children:null,SheetSurface:({children}:{children?:unknown})=>children,SheetKeyboardSurface:({children}:{children?:unknown})=>children}));
import { ContentPublishingScreen } from "../src/features/publication/ContentPublishingScreen";
const id="92000000-0000-4000-8000-000000000002";
const draft:OwnedContentPublication={id,title:"春日作品",body:"我的灵感",kind:"design",creationStatus:"draft",publicationStatus:"draft",moderationStatus:"active",visibility:"private",publicationVersion:0,policyDecision:"allow",reviewNote:null,coverAssetRef:"https://synthetic.invalid/api/ai/materials/"+mediaId+"/public",videoAssetRef:null,relatedProductIds:[],publishedAt:null,createdAt:"2026-10-07",updatedAt:"2026-10-07"};
beforeEach(()=>{t.feedback={status:"idle"};t.items=[];t.readStatus="auto";t.sessionStatus="authenticated";t.renderHistoryHeader=false;t.create.mockReset();t.updateDraft.mockReset();t.publish.mockReset();t.reset.mockReset();t.restore.mockReset();t.saved.mockReset();});
afterEach(()=>{cleanup();vi.useRealTimers();});
function form(){const element=<ContentPublishingScreen onBack={()=>{}} onPublished={t.saved}/>;return{...render(element),element};}
function fill(v:ReturnType<typeof form>){fireEvent.change(v.getByLabelText("作品标题"),{target:{value:"春日作品"}});fireEvent.change(v.getByLabelText("作品说明"),{target:{value:"我的灵感"}});}
it("does not show empty validation on entry, allows body-only publish, and validates only when both title and body are empty",()=>{
 const v=form();expect(v.queryByText("请填写作品说明或标题")).toBeNull();fireEvent.click(v.getByText("发布"));expect(v.getByText("请填写作品说明或标题")).toBeTruthy();expect(t.create).not.toHaveBeenCalled();
 fireEvent.change(v.getByLabelText("作品说明"),{target:{value:"纯正文无标题灵感"}});fireEvent.click(v.getByText("发布"));
 expect(t.create).toHaveBeenCalledWith({title:"",body:"纯正文无标题灵感",materialIds:[mediaId]});
});
it("one publish gesture creates a private draft, then publishes only its authoritative id/version",()=>{
 const v=form();fill(v);fireEvent.click(v.getByText("发布"));
 expect(t.create).toHaveBeenCalledWith({title:"春日作品",body:"我的灵感",materialIds:[mediaId]});expect(t.publish).not.toHaveBeenCalled();
 t.items=[draft];t.feedback={status:"success",operation:"content-draft-create",publicationId:id,requestId:"receipt-draft",message:"已保存"};
 v.rerender(cloneElement(v.element));
 expect(t.publish).toHaveBeenCalledTimes(1);expect(t.publish).toHaveBeenCalledWith({creationId:id,expectedVersion:0,kind:"product",title:"春日作品",body:"我的灵感"});
 v.rerender(cloneElement(v.element));expect(t.publish).toHaveBeenCalledTimes(1);
 t.feedback={status:"success",operation:"content-publication-publish",publicationId:id,requestId:"receipt-publish",message:"已提交审核"};
 v.rerender(cloneElement(v.element));v.rerender(cloneElement(v.element));expect(t.saved).toHaveBeenCalledTimes(1);
});
it("saving a draft does not automatically publish",()=>{
 const v=form();fill(v);fireEvent.click(v.getByText("存草稿"));t.items=[draft];t.feedback={status:"success",operation:"content-draft-create",publicationId:id,requestId:"receipt-save",message:"已保存"};
 v.rerender(cloneElement(v.element));expect(t.publish).not.toHaveBeenCalled();expect((v.getByLabelText("作品标题") as HTMLInputElement).value).toBe("春日作品");
});
it("opening publication records retains unsaved editor text",()=>{
 const v=form();fill(v);fireEvent.click(v.getByText("发布记录"));expect((v.getByLabelText("作品说明") as HTMLInputElement).value).toBe("我的灵感");expect(t.create).not.toHaveBeenCalled();
});

it("keeps an existing private draft private on save via updateDraft and requires explicit confirmation before publishing (#01)",()=>{
 t.items=[draft];
 const v=form();
 // Simulate saved draft already selected by editing an existing draft through save flow:
 fill(v);
 fireEvent.click(v.getByText("存草稿"));
 t.feedback={status:"success",operation:"content-draft-create",publicationId:id,requestId:"receipt-save",message:"已保存"};
 v.rerender(cloneElement(v.element));
 // Editing the existing private draft saves privately via updateDraft, never publish
 fireEvent.change(v.getByLabelText("作品标题"),{target:{value:"私密草稿二次修改"}});
 fireEvent.click(v.getByRole("button",{name:"保存私密草稿"}));
 expect(t.updateDraft).toHaveBeenCalledWith({creationId:id,expectedVersion:0,title:"私密草稿二次修改",body:"我的灵感",relatedProductIds:[]});
 expect(t.publish).not.toHaveBeenCalled();

 // Explicitly toggling visibility to public requires a confirmation step before calling publish
 fireEvent.click(v.getByRole("button",{name:"可见范围，仅自己可见"}));
 fireEvent.click(v.getByText("公开 · 所有人可见"));
 fireEvent.click(v.getByRole("button",{name:/发布$/}));
 expect(t.publish).not.toHaveBeenCalled();
 expect(v.getByText("确认转为公开作品")).toBeDefined();
 fireEvent.click(v.getByRole("button",{name:"确认公开并发布"}));
 expect(t.publish).toHaveBeenCalledTimes(1);
});

it("renders the composer immediately at 0ms when authenticated even while owned publications are loading, and delays history loading by 250ms",()=>{
 vi.useFakeTimers();
 t.readStatus="loading";
 t.renderHistoryHeader=true;
 const v=form();
 // Compose view opens immediately without a loading banner blocking it.
 expect(v.getByLabelText("作品标题")).toBeTruthy();
 expect(v.queryByText("正在读取个人作品")).toBeNull();
 // Even after 300ms on compose view, no loading banner flashes.
 act(()=>{vi.advanceTimersByTime(300);});
 expect(v.queryByText("正在读取个人作品")).toBeNull();
 // Switching to 发布记录 suppresses loading flash before 250ms, then shows loading at 250ms.
 fireEvent.click(v.getByText("发布记录"));
 expect(v.queryByText("正在读取个人作品")).toBeNull();
 act(()=>{vi.advanceTimersByTime(249);});
 expect(v.queryByText("正在读取个人作品")).toBeNull();
 act(()=>{vi.advanceTimersByTime(1);});
 expect(v.getByText("正在读取个人作品")).toBeTruthy();
});

it("keeps authentication-required sign-in prompt instead of composer when signed out",()=>{
 t.readStatus="authentication-required";
 t.sessionStatus="signed-out";
 const v=form();
 expect(v.queryByLabelText("作品标题")).toBeNull();
 expect(v.getByText("需要安全登录")).toBeTruthy();
});
