import { beforeEach,describe,expect,it,vi } from "vitest";
const http=vi.hoisted(()=>({apiRequest:vi.fn(),apiRequestWithMetadata:vi.fn()}));
vi.mock("../../src/app/services/httpClient",()=>http);
import { getStoreGovernanceDetail,reviewStoreApplication } from "../../src/app/features/merchant/api";

describe("store review snapshot transport",()=>{
  beforeEach(()=>vi.resetAllMocks());
  it("sends the viewed revision with the caller's unchanged idempotency key",async()=>{
    const revision="a".repeat(64),key="synthetic-key";
    http.apiRequestWithMetadata.mockResolvedValue({data:{id:"store",status:"rejected"},idempotencyKey:key,idempotencyReplayed:false});
    await reviewStoreApplication("store","reject","资料需要修正",key,revision);
    expect(http.apiRequestWithMetadata).toHaveBeenCalledWith("/api/admin/store-applications/store",{
      method:"PATCH",headers:{"Idempotency-Key":key},body:JSON.stringify({decision:"reject",reason:"资料需要修正",idempotency_key:key,expected_revision:revision}),
    });
  });
  it("does not expose a reviewable detail without a valid snapshot",async()=>{
    http.apiRequest.mockResolvedValue({id:"store",status:"pending"});
    await expect(getStoreGovernanceDetail("store")).rejects.toThrow("版本缺失");
  });
  it("preserves the server snapshot exactly",async()=>{
    const detail={id:"store",review_revision:"b".repeat(64)};
    http.apiRequest.mockResolvedValue(detail);
    expect(await getStoreGovernanceDetail("store")).toEqual(detail);
  });
});
