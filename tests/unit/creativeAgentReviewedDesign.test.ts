import type { TestFetch } from "../fixtures/fetch.ts";
import { createHash,randomUUID } from "node:crypto";
import { describe,expect,it,vi } from "vitest";
import { captureAgentSubmission,type AgentSubmission } from "../../server/context/creative-agent-submission.ts";
import { captureAgentPrivateBinding } from "../../server/context/creative-agent-private-result.ts";
import { captureReviewedDesignSource } from "../../server/context/creative-agent-reviewed-design.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import { createCreativeAgentDesignIngestionService } from "../../server/orchestration/creative-agent-design-ingestion-service.ts";
import { reviewedDesignWire } from "../fixtures/creative-agent-reviewed-design.ts";
import { createCreativeAgentArtifactAdapter } from "../../server/integrations/creative-agent-artifact-adapter.ts";

function fixture(){
  const bytes=Buffer.from("synthetic-image-content");
  const userId=randomUUID(),projectId=randomUUID(),generationId=randomUUID(),scope="a".repeat(64);
  const submission:AgentSubmission={...captureAgentSubmission(scope,userId,{project_id:projectId,idempotency_key:randomUUID(),creative:{text:"蓝色滑雪服"}}),
    userId,projectId,generationId,state:"bound",taskId:randomUUID(),dispatchToken:randomUUID(),createdAt:"2026-09-09T00:00:00Z",updatedAt:"2026-09-09T00:00:00Z"};
  const receipt={...captureAgentPrivateBinding(submission),artifactId:randomUUID(),providerRequestId:"provider-request",reviewId:"content-safety-review",reviewPolicy:"synthetic-safety-v1",sha256:createHash("sha256").update(bytes).digest("hex"),byteLength:bytes.length,contentType:"image/png" as const,expiresAt:"2027-01-01T00:00:00Z"};
  const wire=reviewedDesignWire(receipt);
  const task:CreativeAgentTask={taskId:submission.taskId!,taskVersion:4,status:"completed",providerStatus:"completed",result:wire.result,error:null,createdAt:null,updatedAt:null};
  return {submission,receipt,wire,task,bytes};
}
describe("original Agent reviewed design ingestion",()=>{
  it("uses the actual task version, selected image hash and individual quality review ID",()=>{
    const h=fixture(),source=captureReviewedDesignSource(h.submission,h.task,h.receipt);
    expect(source).toMatchObject({taskVersion:4,assetSha256:h.receipt.sha256,qualityReviewId:h.wire.reviewId});
    expect(JSON.parse(source.briefJson)).toEqual(h.wire.brief);
    expect(source.qualityReviewId).not.toBe(h.receipt.reviewId);
  });
  it.each(["missing-version","wrong-task","unbound","wrong-asset","reference-changed","bytes-changed","no-pixel-binding","unreviewed","quality-failed","missing-record"])("refuses %s",fault=>{
    const h=fixture();
    if(fault==="missing-version")delete (h.task as {taskVersion?:number}).taskVersion;
    if(fault==="wrong-task")h.task={...h.task,taskId:randomUUID()};
    if(fault==="unbound")h.submission={...h.submission,state:"outcome_unknown",taskId:null};
    if(fault==="wrong-asset")h.receipt.artifactId=randomUUID();
    if(fault==="reference-changed")h.wire.result.image_agent.images[0]!.url="https://synthetic.invalid/replaced";
    if(fault==="bytes-changed")h.wire.result.image_agent.images[0]!.content_sha256="c".repeat(64);
    if(fault==="no-pixel-binding")h.wire.result.image_agent.asset_reviews[0]!.content_sha256="";
    if(fault==="unreviewed")h.wire.result.image_agent.asset_reviews[0]!.visual_review.reviewed=false;
    if(fault==="quality-failed")h.wire.result.image_agent.asset_reviews[0]!.quality.passed=false;
    if(fault==="missing-record")h.wire.result.image_agent.asset_reviews=[];
    expect(()=>captureReviewedDesignSource(h.submission,h.task,h.receipt)).toThrow();
  });
  it("queries only the bound task, then stores validated metadata",async()=>{
    const h=fixture(),query=vi.fn(async()=>h.task),register=vi.fn(async()=>({identitySha256:"a".repeat(64),replayed:false}));
    const service=createCreativeAgentDesignIngestionService({submissions:{find:async()=>h.submission},receipts:{find:async()=>h.receipt},
      agent:{submissionScope:h.submission.scopeHash,task:query},designs:{registerReviewedSource:register}});
    await expect(service.ingest(h.submission.userId,h.submission.generationId)).resolves.toMatchObject({replayed:false});
    expect(query).toHaveBeenCalledWith(h.task.taskId,undefined);expect(register).toHaveBeenCalledOnce();
  });
  it("does no upstream work for foreign owners or a stopped caller",async()=>{
    const h=fixture(),query=vi.fn(async()=>h.task),register=vi.fn(async()=>({identitySha256:"a".repeat(64),replayed:false}));
    const service=createCreativeAgentDesignIngestionService({submissions:{find:async()=>h.submission},receipts:{find:async()=>h.receipt},
      agent:{submissionScope:h.submission.scopeHash,task:query},designs:{registerReviewedSource:register}});
    await expect(service.ingest(randomUUID(),h.submission.generationId)).rejects.toThrow();
    await expect(service.ingest(h.submission.userId,h.submission.generationId,AbortSignal.abort())).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();expect(register).not.toHaveBeenCalled();
  });
});

describe("original Agent reviewed image download",()=>{
  function setup(){
    const h=fixture();h.task={...h.task,updatedAt:new Date().toISOString()};
    const fetcher=vi.fn<TestFetch>(async()=>new Response(h.bytes,{headers:{"content-type":"image/png"}}));
    const port=createCreativeAgentArtifactAdapter({scopeHash:h.submission.scopeHash,allowedOrigins:["https://synthetic.invalid"],retentionMs:3600000,fetcher});
    return {...h,fetcher,port};
  }
  it("downloads exact reviewed bytes and retains a stable expiry on replay",async()=>{
    const h=setup(),first=await h.port.read(h.submission,h.task,new AbortController().signal),second=await h.port.read(h.submission,h.task,new AbortController().signal);
    expect(first.bytes).toEqual(h.bytes);expect(first.sha256).toBe(h.receipt.sha256);expect(second.expiresAt).toBe(first.expiresAt);
    expect(first.providerRequestId).toBe(h.task.taskId);
    expect(h.fetcher).toHaveBeenCalledWith(h.wire.result.image_agent.images[0]!.url,expect.objectContaining({redirect:"error",credentials:"omit",cache:"no-store"}));
    expect(new Headers(h.fetcher.mock.calls[0]![1]?.headers).has("Authorization")).toBe(false);
  });
  it.each(["changed-bytes","extra-bytes","mime","redirect","wrong-length"])("rejects %s",fault=>{
    const h=setup();h.fetcher.mockImplementation(async()=>new Response(fault==="changed-bytes"?Buffer.alloc(h.bytes.length):fault==="extra-bytes"?Buffer.concat([h.bytes,Buffer.from("x")]):h.bytes,
      {status:fault==="redirect"?302:200,headers:{"content-type":fault==="mime"?"text/html":"image/png",...(fault==="wrong-length"?{"content-length":"1"}:{})}}));
    return expect(h.port.read(h.submission,h.task,new AbortController().signal)).rejects.toThrow();
  });
  it.each(["foreign-origin","unbound","legacy-version","multiple-assets"])("rejects %s without downloading",async fault=>{
    const h=setup();
    if(fault==="foreign-origin")h.wire.result.image_agent.images[0]!.url="https://foreign.invalid/image";
    if(fault==="unbound")h.submission={...h.submission,state:"outcome_unknown",taskId:null};
    if(fault==="legacy-version")h.task={...h.task,taskVersion:undefined};
    if(fault==="multiple-assets")h.wire.result.image_agent.images.push({...h.wire.result.image_agent.images[0]!,asset_id:randomUUID()});
    await expect(h.port.read(h.submission,h.task,new AbortController().signal)).rejects.toThrow();expect(h.fetcher).not.toHaveBeenCalled();
  });
  it("stops promptly even if the transport never acknowledges cancellation",async()=>{
    const h=setup(),controller=new AbortController();h.fetcher.mockImplementation(()=>new Promise(()=>{}));
    const pending=h.port.read(h.submission,h.task,controller.signal);controller.abort();
    await expect(pending).rejects.toThrow();
  });
});
