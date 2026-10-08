import { describe,expect,it,vi } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createProductGovernanceService } from "../../server/orchestration/product-governance-service.ts";
import { createMemoryProductGovernanceRepository } from "../../server/storage/memory/product-governance-repository.ts";

const merchant:IdentityPrincipal={accountId:"fa100000-0000-4000-8000-000000000001",subject:"merchant",issuer:"test",email:null,displayName:"Merchant",avatarUrl:null,role:"merchant",assuranceLevel:"aal1",authenticationMethods:[]};
const reader:IdentityPrincipal={...merchant,accountId:"fa200000-0000-4000-8000-000000000002",subject:"reader",role:"consumer",assuranceLevel:"aal2"};
const reviewer:IdentityPrincipal={...merchant,accountId:"fa300000-0000-4000-8000-000000000003",subject:"reviewer",role:"consumer",assuranceLevel:"aal2"};
const unassignedAdmin:IdentityPrincipal={...merchant,accountId:"fa400000-0000-4000-8000-000000000004",subject:"unassigned",role:"admin",assuranceLevel:"aal2"};
const key="fa500000-0000-4000-8000-000000000005";
const store={id:"fa600000-0000-4000-8000-000000000006",owner_id:merchant.accountId,name:"Catalog store",status:"active" as const};
const category={id:"fa650000-0000-4000-8000-000000000006",name:"Authority category",status:"active" as const,allows_products:true};

function platform(){return{ensurePrincipal:vi.fn(),access:vi.fn(async(userId:string)=>({userId,roles:userId===reader.accountId?["auditor"]:userId===reviewer.accountId?["catalog_reviewer"]:[],permissions:userId===reader.accountId?["platform.catalog.read"]:userId===reviewer.accountId?["platform.catalog.read","platform.catalog.review"]:[],source:"postgres" as const}))};}

describe("product governance platform authorization",()=>{
  it("uses exact database permissions, AAL2, and caller-owned review receipts",async()=>{
    const repository=createMemoryProductGovernanceRepository({stores:[store],categories:[category]}),service=createProductGovernanceService(repository,platform() as never),created=await service.createProduct(merchant,{name:"Governed product",category:"Accessory",category_id:category.id,base_price:99,description:"Exact database review authority",cover_url:"https://example.test/governed-product.webp",status:"pending_review",idempotency_key:"fa700000-0000-4000-8000-000000000007"}),body={decision:"approve",reason:"Evidence verified",review_version_id:created.current_review_version_id,idempotency_key:key};
    await expect(service.listReviewQueue(reader,"pending_review",null,"20")).resolves.toMatchObject({items:expect.any(Array)});
    await expect(service.reviewProduct(reader,created.id,body,key)).rejects.toMatchObject({code:"PLATFORM_PERMISSION_DENIED",statusCode:403});
    await expect(service.listReviewQueue(unassignedAdmin,"pending_review",null,"20")).rejects.toMatchObject({code:"PLATFORM_PERMISSION_DENIED",statusCode:403});
    await expect(service.reviewProduct({...reviewer,assuranceLevel:"aal1"},created.id,body,key)).rejects.toMatchObject({code:"AAL2_REQUIRED",statusCode:403});
    await expect(service.reviewProduct(reviewer,created.id,body,"fa800000-0000-4000-8000-000000000008")).rejects.toMatchObject({code:"PRODUCT_REVIEW_IDEMPOTENCY_KEY_MISMATCH",statusCode:400});
    await expect(service.reviewProduct(reviewer,created.id,body,key)).resolves.toMatchObject({item:{status:"active"},key,replayed:false});
    await expect(service.reviewProduct(reviewer,created.id,body,key)).resolves.toMatchObject({item:{status:"active"},key,replayed:true});
  });
});

it("lets only the owning merchant edit the surcharge through the reviewed product mutation", async () => {
  const other = { ...merchant, accountId: "fa900000-0000-4000-8000-000000000009", subject: "other" };
  const repository = createMemoryProductGovernanceRepository({ stores: [store, { ...store, id: "fab00000-0000-4000-8000-000000000010", owner_id: other.accountId }], categories: [category] });
  const service = createProductGovernanceService(repository, platform() as never);
  const created = await service.createProduct(merchant, { name: "店铺定制商品", category: "Accessory", category_id: category.id, base_price: 99, idempotency_key: key });
  const change = { status: "draft", idempotency_key: "fac00000-0000-4000-8000-000000000011", expected_updated_at: created.updated_at,
    customization_schema: { commerce_rules: { version: 1, mode: "fixed", fee_minor: 500, scope: "单面印花" } } };
  await expect(service.updateProduct(other, created.id, change)).rejects.toMatchObject({ code: "MERCHANT_PRODUCT_NOT_FOUND" });
  await expect(service.updateProduct(reader, created.id, change)).rejects.toMatchObject({ statusCode: 403 });
  await expect(service.updateProduct(merchant, created.id, change)).resolves.toMatchObject({ status: "draft", customization_schema: change.customization_schema });
});
