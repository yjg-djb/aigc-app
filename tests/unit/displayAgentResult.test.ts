import { randomUUID } from "node:crypto";
import { afterEach,describe,expect,it,vi } from "vitest";
import { createDisplayAgentArtifactAdapter } from "../../server/integrations/display-agent-artifact-adapter.ts";
import { displayResultWire } from "../fixtures/display-agent-result.ts";
import { displayWire } from "../fixtures/display-agent-submission.ts";

function fixture(){
 const submission={...displayWire().submission,state:"bound" as const,taskId:randomUUID()},wire=displayResultWire(submission);
 const adapter=createDisplayAgentArtifactAdapter({allowedOrigins:["https://assets.example"],retentionMs:3600000,fetcher:wire.fetcher});
 return {...wire,submission,adapter,read:(signal=new AbortController().signal)=>adapter.read(submission,wire.snapshot,signal)};
}
afterEach(()=>vi.useRealTimers());
describe("display output set and reviewed bytes",()=>{
 it("downloads exactly the selected distinct images and preserves primary selection",async()=>{
  const h=fixture(),result=await h.read();
  expect(result.primaryAssetId).toBe(h.result.decision.primary_asset_id);expect(result.assets).toHaveLength(2);
  expect(result.assets.map(a=>Buffer.from(a.bytes))).toEqual([...h.data.values()]);
  expect(result.assets.map(a=>a.kind)).toEqual(["model_display","scene"]);
  expect(h.fetcher.mock.calls.every(([,o])=>o?.redirect==="error"&&o.credentials==="omit"&&!new Headers(o.headers).has("Authorization"))).toBe(true);
 });
 it("delivers complete and correct outputs even when aesthetic and overall scores are low",async()=>{
  const h=fixture();
  for(const review of h.result.reviews){review.score=0.2;review.aesthetic_coherence=0.1;}
  const result=await h.read();
  expect(result.assets).toHaveLength(2);
  expect(h.result.reviews.map(review=>[review.score,review.aesthetic_coherence])).toEqual([[0.2,0.1],[0.2,0.1]]);
 });
 it.each([-0.1,1.1,Number.NaN,Number.POSITIVE_INFINITY])("rejects invalid advisory score %s before downloading",async score=>{
  const h=fixture();h.result.reviews[0]!.aesthetic_coherence=score;
  await expect(h.read()).rejects.toThrow();expect(h.fetcher).not.toHaveBeenCalled();
 });
 it.each(["partial","missing-output","duplicate-output","missing-review","failed-review","unbound-content","wrong-reference","wrong-owner-task","wrong-primary","expired","future","unsafe-origin","unsafe-url","low-score","failed-output"])("rejects %s before image IO",async fault=>{
  const h=fixture();
  if(fault==="partial")h.result.completion_state="partial";
  if(fault==="missing-output")h.result.generated_assets.pop();
  if(fault==="duplicate-output")h.result.generated_assets[1]!.kind="model_display";
  if(fault==="missing-review")h.result.reviews.pop();
  if(fault==="failed-review")h.result.reviews[1]!.passed=false;
  if(fault==="unbound-content")h.result.reviews[1]!.content_sha256="";
  if(fault==="wrong-reference")h.result.reviews[1]!.reference_sha256="a".repeat(64);
  if(fault==="wrong-owner-task")Object.assign(h.snapshot,{taskId:randomUUID()});
  if(fault==="wrong-primary")h.result.decision.primary_asset_id=randomUUID();
  if(fault==="expired")Object.assign(h.snapshot,{updatedAt:new Date(0).toISOString()});
  if(fault==="future")Object.assign(h.snapshot,{updatedAt:new Date(Date.now()+10000).toISOString()});
  if(fault==="unsafe-origin")h.result.generated_assets[1]!.url="https://other.example/image.png";
  if(fault==="unsafe-url")h.result.generated_assets[1]!.url="http://assets.example/image.png";
  if(fault==="low-score")h.result.reviews[1]!.product_fidelity_score=0.2;
  if(fault==="failed-output")Object.assign(h.result,{failed_assets:[{kind:"scene"}]});
  await expect(h.read()).rejects.toThrow();expect(h.fetcher).not.toHaveBeenCalled();
 });
 it("rejects changed downloaded pixels despite a passing quality review",async()=>{
  const h=fixture();h.fetcher.mockResolvedValue(new Response(Buffer.from("changed"),{headers:{"Content-Type":"image/png"}}));
  await expect(h.read()).rejects.toMatchObject({code:"AI_DISPLAY_RESULT_INVALID"});
 });
 it("rejects repeated pixels disguised as distinct display outputs",async()=>{
  const h=fixture(),first=h.result.generated_assets[0]!,second=h.result.generated_assets[1]!;
  second.content_sha256=first.content_sha256;second.byte_length=first.byte_length;h.result.reviews[1]!.content_sha256=first.content_sha256;
  await expect(h.read()).rejects.toThrow();expect(h.fetcher).not.toHaveBeenCalled();
 });
 it("stops an uncooperative image transport on caller cancellation",async()=>{
  const h=fixture(),controller=new AbortController();h.fetcher.mockImplementation(()=>new Promise(()=>{}));
  const result=h.read(controller.signal),checked=expect(result).rejects.toThrow("synthetic stop");
  controller.abort(Error("synthetic stop"));await checked;expect(h.fetcher).toHaveBeenCalledOnce();
 });
 it("bounds an uncooperative image download by its own deadline",async()=>{
  vi.useFakeTimers();const h=fixture();h.fetcher.mockImplementation(()=>new Promise(()=>{}));
  const checked=expect(h.read()).rejects.toMatchObject({code:"AI_DISPLAY_ARTIFACT_TIMEOUT"});
  await vi.advanceTimersByTimeAsync(15001);await checked;expect(h.fetcher).toHaveBeenCalledOnce();
 });
});
