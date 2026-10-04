import type { TestFetch } from "../fixtures/fetch.ts";
import { randomUUID } from "node:crypto";
import { describe,expect,it,vi } from "vitest";
import { captureAgentSubmission,type AgentSubmission } from "../../server/context/creative-agent-submission.ts";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";
import { createCreativeAgentSubmissionReconciliationService } from "../../server/orchestration/creative-agent-submission-reconciliation-service.ts";

function harness(){
  const user=randomUUID(),project=randomUUID(),generation=randomUUID(),key=randomUUID(),taskId=randomUUID();
  const manifest={contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false,
    creative_submission_lookup:{version:"1.0.0",durable:true,request_digest:"sha256_raw_http_body"}};
  const task={task_id:taskId,task_version:3,status:"completed",context:{task_id:taskId,user_id:user,project_id:project},result:{}};
  let row:AgentSubmission;
  const reply={user_id:user,project_id:project,operation:"production.create",idempotency_key:key,request_sha256:"",task};
  const fetcher=vi.fn<TestFetch>(async url=>new Response(JSON.stringify(String(url).endsWith("manifest")?manifest:reply)));
  const adapter=createAiEngineStagingAdapter({AI_ENGINE_ENABLED:"true",AI_ENGINE_BASE_URL:"https://synthetic.invalid/api/v1",AI_ENGINE_API_TOKEN:"synthetic-only-token",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false"},fetcher);
  row={...captureAgentSubmission(adapter.submissionScope!,user,{project_id:project,idempotency_key:key,creative:{text:"blue jacket"},skip_presentation:true}),
    userId:user,projectId:project,generationId:generation,state:"outcome_unknown",taskId:null,dispatchToken:randomUUID(),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  reply.request_sha256=row.requestFingerprint;
  const find=vi.fn(async()=>({...row}));
  const bind=vi.fn(async(_user:string,_generation:string,_token:string,id:string)=>{row={...row,state:"bound",taskId:id};return row;});
  const service=createCreativeAgentSubmissionReconciliationService({find,bind},adapter);
  return {user,project,generation,key,taskId,task,reply,manifest,fetcher,adapter,find,bind,service,
    row:()=>row,change:(patch:Partial<AgentSubmission>)=>{row={...row,...patch};}};
}

describe("original Agent lost submission receipt reconciliation",()=>{
  it("queries the exact original key and fingerprint, then binds without posting again",async()=>{
    const h=harness();
    const result=await h.service.reconcile(h.user,h.generation);
    expect(result).toMatchObject({matched:true,submission:{state:"bound",taskId:h.taskId}});
    expect(h.bind).toHaveBeenCalledWith(h.user,h.generation,h.row().dispatchToken,h.taskId);
    const address=new URL(String(h.fetcher.mock.calls[1]![0]));
    expect(address.pathname).toBe(`/api/v1/production/submissions/${h.key}`);
    expect(address.searchParams.get("user_id")).toBe(h.user);expect(address.searchParams.get("project_id")).toBe(h.project);
    expect(h.fetcher.mock.calls.every(([,init])=>!init?.method||init.method==="GET")).toBe(true);
    expect(new Headers(h.fetcher.mock.calls[1]![1]?.headers).has("Authorization")).toBe(true);
    await h.service.reconcile(h.user,h.generation);expect(h.fetcher).toHaveBeenCalledTimes(2);
  });
  it("leaves a missing original submission unknown and never resends",async()=>{
    const h=harness();h.fetcher.mockImplementation(async url=>String(url).endsWith("manifest")?new Response(JSON.stringify(h.manifest)):new Response(null,{status:404}));
    expect(await h.service.reconcile(h.user,h.generation)).toMatchObject({matched:false,submission:{state:"outcome_unknown"}});
    expect(h.bind).not.toHaveBeenCalled();
  });
  it.each(["digest","user","project","key","operation","context","version"])("refuses a mismatched %s",async fault=>{
    const h=harness();
    if(fault==="digest")h.reply.request_sha256="0".repeat(64);
    if(fault==="user")h.reply.user_id=randomUUID();
    if(fault==="project")h.reply.project_id=randomUUID();
    if(fault==="key")h.reply.idempotency_key=randomUUID();
    if(fault==="operation")h.reply.operation="tasks.create";
    if(fault==="context")h.task.context.user_id=randomUUID();
    if(fault==="version")h.task.task_version=0;
    await expect(h.service.reconcile(h.user,h.generation)).rejects.toThrow();expect(h.bind).not.toHaveBeenCalled();
  });
  it("does not query unadvertised or non-durable upstreams",async()=>{
    const h=harness();h.manifest.creative_submission_lookup.durable=false;
    await expect(h.service.reconcile(h.user,h.generation)).rejects.toMatchObject({code:"AI_ENGINE_CAPABILITY_UNAVAILABLE"});
    expect(h.fetcher).toHaveBeenCalledOnce();expect(h.bind).not.toHaveBeenCalled();
  });
  it("does no upstream work for another owner, corrupt commands, or prepared submissions",async()=>{
    const h=harness();
    await expect(h.service.reconcile(randomUUID(),h.generation)).rejects.toThrow();
    h.change({requestFingerprint:"a".repeat(64)});
    await expect(h.service.reconcile(h.user,h.generation)).rejects.toThrow();expect(h.fetcher).not.toHaveBeenCalled();
    const prepared=harness();prepared.change({state:"prepared",dispatchToken:null});
    expect(await prepared.service.reconcile(prepared.user,prepared.generation)).toMatchObject({matched:false});
    expect(prepared.fetcher).not.toHaveBeenCalled();
  });
  it("refuses command rotation while the lookup is in flight",async()=>{
    const h=harness();
    h.find.mockImplementationOnce(async()=>({...h.row()})).mockImplementationOnce(async()=>({...h.row(),dispatchToken:randomUUID()}));
    await expect(h.service.reconcile(h.user,h.generation)).rejects.toMatchObject({code:"AI_AGENT_BINDING_CONFLICT"});
    expect(h.bind).not.toHaveBeenCalled();
  });
  it("rejects inconsistent local binding states before any query",async()=>{
    for(const patch of [{state:"bound" as const,taskId:null},{state:"prepared" as const},{taskId:randomUUID()}]){
      const h=harness();h.change(patch);
      await expect(h.service.reconcile(h.user,h.generation)).rejects.toThrow();expect(h.fetcher).not.toHaveBeenCalled();
    }
  });
  it("does not bind if the caller stops before the write, but preserves a started write",async()=>{
    const h=harness(),stop=new AbortController();
    h.find.mockImplementationOnce(async()=>{stop.abort();return {...h.row()};});
    await expect(h.service.reconcile(h.user,h.generation,stop.signal)).rejects.toThrow();expect(h.bind).not.toHaveBeenCalled();
    const started=harness(),late=new AbortController();
    started.bind.mockImplementation(async()=>{late.abort();return {...started.row(),state:"bound",taskId:started.taskId};});
    await expect(started.service.reconcile(started.user,started.generation,late.signal)).resolves.toMatchObject({matched:true});
  });
});
