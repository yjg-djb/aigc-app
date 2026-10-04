import type { TestFetch } from "../fixtures/fetch.ts";
import { describe,expect,it,vi } from "vitest";
import { createDisplayAgentStagingAdapter } from "../../server/integrations/display-agent-staging-adapter.ts";
import { validateDisplaySubmission } from "../../server/context/display-agent-submission.ts";
import { displayManifest,displayTransport,displayWire } from "../fixtures/display-agent-submission.ts";

describe("independent DisplayAgent HTTP contract",()=>{
 it("posts only to presentations, preserves committed bytes/key, verifies durable digest and hides output URLs",async()=>{
  const h=displayTransport(),wire=displayWire(),s={...wire.submission,scopeHash:h.agent.submissionScope!};
  await h.agent.preflightSubmission();const result=await h.agent.createTask(s);
  expect(result).toEqual({taskId:h.taskId,taskVersion:3,status:"completed"});
  const posts=h.fetcher.mock.calls.filter(([,o])=>o?.method==="POST");expect(posts).toHaveLength(1);
  expect(String(posts[0]![0])).toBe("https://display.synthetic.invalid/api/v1/presentations");
  expect(posts[0]![1]?.body).toBe(s.requestBody);expect(new Headers(posts[0]![1]?.headers).get("Idempotency-Key")).toBe(s.idempotencyKey);
  expect(new Headers(posts[0]![1]?.headers).get("Authorization")).toBe(`Bearer ${h.environment.AI_ENGINE_API_TOKEN}`);
  expect(h.fetcher.mock.calls.every(([url])=>!String(url).includes("/production/"))).toBe(true);
 });
 it.each(["user_id","project_id","idempotency_key","operation","request_sha256","task-owner","task-version","task-id","task-status"])("rejects mismatched %s in original receipt",async field=>{
  const h=displayTransport(),s={...displayWire().submission,scopeHash:h.agent.submissionScope!};
  await h.agent.createTask(s);
  const wrapped=vi.fn<TestFetch>(async(a,o)=>{
   const response=await h.fetcher(a,o);if(String(a).endsWith("manifest"))return response;
   const body=await response.json() as Record<string,unknown>,task=body.task as Record<string,unknown>;
   if(field==="task-owner")(task.request as Record<string,unknown>).user_id="other";
   else if(field==="task-version")task.task_version=0;
   else if(field==="task-id")task.task_id="not-a-uuid";
   else if(field==="task-status")task.status="cancelled";
   else body[field]="wrong";
   return Response.json(body);
  });
  const agent=createDisplayAgentStagingAdapter(h.environment,wrapped);
  await expect(agent.findSubmission(s)).rejects.toThrow();
 });
 it.each(["durability","digest","traffic","scope"])("refuses incompatible %s before submission",async fault=>{
  const h=displayTransport(),manifest=structuredClone(displayManifest);
  if(fault==="durability")manifest.presentation_submission_lookup.durable=false;
  if(fault==="digest")manifest.presentation_submission_lookup.request_digest="unknown";
  if(fault==="traffic")manifest.real_user_traffic_allowed=true;
  if(fault==="scope")manifest.release_scope="production";
  const fetcher=vi.fn<TestFetch>(async()=>Response.json(manifest));
  await expect(createDisplayAgentStagingAdapter(h.environment,fetcher).preflightSubmission()).rejects.toMatchObject({code:"AI_ENGINE_CONTRACT_MISMATCH"});
  expect(fetcher).toHaveBeenCalledOnce();
 });
 it("404 reconciliation never creates a replacement task",async()=>{
  const h=displayTransport(),s={...displayWire().submission,scopeHash:h.agent.submissionScope!};
  expect(await h.agent.findSubmission(s)).toBeNull();
  expect(h.fetcher.mock.calls.every(([,options])=>options?.method!=="POST")).toBe(true);
 });
 it("rejects expired references and corrupt stored bytes before POST",async()=>{
  const h=displayTransport(),s={...displayWire().submission,scopeHash:h.agent.submissionScope!};
  await expect(h.agent.createTask({...s,designReferenceExpiresAt:new Date(0).toISOString()})).rejects.toThrow();
  expect(()=>validateDisplaySubmission({...s,requestBody:s.requestBody+" "},s.userId)).toThrow();
  expect(h.fetcher).not.toHaveBeenCalled();
 });
 it("fails a stopped lookup without HTTP",async()=>{
  const h=displayTransport(),s={...displayWire().submission,scopeHash:h.agent.submissionScope!};
  const controller=new AbortController();controller.abort(new Error("synthetic stop"));
  await expect(h.agent.findSubmission(s,controller.signal)).rejects.toThrow("synthetic stop");expect(h.fetcher).not.toHaveBeenCalled();
 });
 it("requires service authentication and forbids real traffic",()=>{
  const h=displayTransport();
  expect(()=>createDisplayAgentStagingAdapter({...h.environment,AI_ENGINE_API_TOKEN:""})).toThrow();
  expect(()=>createDisplayAgentStagingAdapter({...h.environment,AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"true"})).toThrow();
 });
});
