import { beforeEach,describe,expect,it,vi } from "vitest";
const http=vi.hoisted(()=>({apiRequest:vi.fn(),apiRequestWithMetadata:vi.fn()}));
vi.mock("../../src/app/services/httpClient",()=>http);
import { getStoreGovernanceDetail,reviewStoreApplication,updateStoreQualification } from "../../src/app/features/merchant/api";

describe("store review snapshot transport",()=>{
  beforeEach(()=>vi.resetAllMocks());
  it("sends the viewed revision with qualification edits",async()=>{
    const revision="b".repeat(64),key="qualification-key",input={qualification_type:"经营资质",qualification_number:"QUAL-001",qualification_expires_at:"2027-01-01T00:00:00Z",reason:"核验资质资料"};
    http.apiRequestWithMetadata.mockResolvedValue({data:{id:"store"},idempotencyKey:key,idempotencyReplayed:false});
    await updateStoreQualification("store",input,key,revision);
    expect(http.apiRequestWithMetadata).toHaveBeenCalledWith("/api/admin/store-applications/store/qualification",{method:"PATCH",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,idempotency_key:key,expected_revision:revision})});
  });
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
