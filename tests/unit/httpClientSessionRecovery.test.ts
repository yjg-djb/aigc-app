import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";

import {
  ApiRequestError,
  apiRequest,
  apiRequestWithMetadata,
  setApiAccessTokenProvider,
  setApiSessionRecoveryProvider,
} from "../../src/app/services/httpClient";

describe("API session recovery",()=>{
  beforeEach(()=>{
    setApiAccessTokenProvider(()=>"expired-token");
    setApiSessionRecoveryProvider(null);
  });
  afterEach(()=>vi.unstubAllGlobals());

  it("refreshes once after a 401 and retries with the recovered token",async()=>{
    const recover=vi.fn(async()=>"fresh-token");
    setApiSessionRecoveryProvider(recover);
    const fetcher=vi.fn(async(_url: string | URL | Request,init?: RequestInit)=>{
      const authorization=(init?.headers as Record<string,string>)?.Authorization;
      return authorization==="Bearer fresh-token"
        ? new Response(JSON.stringify({ ok:true }),{ status:200 })
        : new Response(JSON.stringify({ message:"expired" }),{ status:401 });
    });
    vi.stubGlobal("fetch",fetcher);
    await expect(apiRequest<{ ok:boolean }>("/api/account")).resolves.toEqual({ ok:true });
    expect(recover).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("returns HTTP status, request and idempotency receipt metadata without changing the payload",async()=>{const idempotencyKey="b5000000-0000-4000-8000-000000000006";vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(JSON.stringify({id:"job",status:"queued"}),{status:200,headers:{"X-Request-Id":"request-1","X-Idempotency-Key":idempotencyKey,"X-Idempotency-Replayed":"false"}})));await expect(apiRequestWithMetadata<{id:string;status:string}>("/api/requeue")).resolves.toEqual({data:{id:"job",status:"queued"},status:200,requestId:"request-1",idempotencyKey,idempotencyReplayed:false});});

  it("keeps the server trace id visible on an explicit API failure",async()=>{
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(JSON.stringify({message:"治理队列读取失败",code:"STORE_QUEUE_UNAVAILABLE"}),{status:503,headers:{"X-Request-Id":"store-queue-trace-1"}})));
    const failure=await apiRequest("/api/admin/store-applications").catch((caught:unknown)=>caught);
    expect(failure).toBeInstanceOf(ApiRequestError);
    expect(failure).toMatchObject({status:503,code:"STORE_QUEUE_UNAVAILABLE",traceId:"store-queue-trace-1",message:"治理队列读取失败（Trace ID：store-queue-trace-1）"});
  });
});
