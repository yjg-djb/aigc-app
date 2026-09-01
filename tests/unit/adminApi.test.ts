import { beforeEach,describe,expect,it,vi } from "vitest";

const {apiRequest,apiRequestWithMetadata}=vi.hoisted(()=>({apiRequest:vi.fn(),apiRequestWithMetadata:vi.fn()}));
vi.mock("../../src/app/services/httpClient",()=>({apiRequest,apiRequestWithMetadata}));

import { requeueAlertDelivery } from "../../src/app/features/admin/api";

describe("admin observability API",()=>{
  beforeEach(()=>{apiRequest.mockReset();apiRequestWithMetadata.mockReset();});

  it("sends one caller-owned requeue key in both transport bindings and accepts its exact receipt",async()=>{const jobId="b5000000-0000-4000-8000-000000000005",idempotencyKey="b5000000-0000-4000-8000-000000000006",expectedUpdatedAt="2026-09-01T00:00:00.000Z";apiRequestWithMetadata.mockResolvedValue({data:{id:jobId,status:"queued"},requestId:"request-1",idempotencyKey,idempotencyReplayed:false});await expect(requeueAlertDelivery(jobId,expectedUpdatedAt,idempotencyKey)).resolves.toEqual({id:jobId,status:"queued"});expect(apiRequestWithMetadata).toHaveBeenCalledWith(`/api/admin/operations/alert-delivery/jobs/${jobId}/requeue`,{method:"POST",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({reason:"Operator verified provider recovery",expected_updated_at:expectedUpdatedAt,idempotency_key:idempotencyKey})});});

  it("fails explicitly when the requeue receipt is missing or belongs to another intent",async()=>{const jobId="b5000000-0000-4000-8000-000000000005",idempotencyKey="b5000000-0000-4000-8000-000000000006",metadata={data:{id:jobId,status:"queued"},requestId:"request-1"};for(const receipt of [{...metadata,idempotencyKey:null,idempotencyReplayed:false},{...metadata,idempotencyKey:"b5000000-0000-4000-8000-000000000007",idempotencyReplayed:false},{...metadata,idempotencyKey,idempotencyReplayed:null}]){apiRequestWithMetadata.mockResolvedValueOnce(receipt);await expect(requeueAlertDelivery(jobId,"2026-09-01T00:00:00.000Z",idempotencyKey)).rejects.toThrow("告警重排回执无效");}});
});
