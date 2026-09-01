import { describe,expect,it,vi } from "vitest";

import { createObservabilityRoutes } from "../../server/api/routes/observability-routes.ts";

const principal={accountId:"b0000000-0000-4000-8000-000000000010",subject:"observability-admin",issuer:"test",email:null,displayName:"Observability Admin",avatarUrl:null,role:"admin" as const,assuranceLevel:"aal2" as const,authenticationMethods:[]};

describe("observability routes",()=>{
  it("returns the exact caller-owned requeue receipt headers",async()=>{const jobId="b5000000-0000-4000-8000-000000000005",idempotencyKey="b5000000-0000-4000-8000-000000000006",body={reason:"Provider recovery independently verified",idempotency_key:idempotencyKey,expected_updated_at:"2026-09-01T00:00:00.000Z"},requeue=vi.fn().mockResolvedValue({item:{id:jobId,status:"queued"},idempotencyKey,replayed:true}),send=vi.fn(),setHeader=vi.fn(),route=createObservabilityRoutes({service:{requeue} as never,authenticate:vi.fn().mockResolvedValue(principal),readJsonBody:vi.fn().mockResolvedValue(body),send}),handled=await route({req:{method:"POST",headers:{"idempotency-key":idempotencyKey}} as never,res:{setHeader} as never,url:new URL(`https://api.example.test/api/admin/operations/alert-delivery/jobs/${jobId}/requeue`)});expect(handled).toBe(true);expect(requeue).toHaveBeenCalledWith(principal,jobId,body,idempotencyKey);expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key",idempotencyKey);expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");expect(send).toHaveBeenCalledWith(expect.anything(),200,{id:jobId,status:"queued"});});
});
