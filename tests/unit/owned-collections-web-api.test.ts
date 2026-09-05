import { beforeEach,describe,expect,it,vi } from "vitest";

const {ApiRequestError,request,requestWithMetadata}=vi.hoisted(()=>({ApiRequestError:class ApiRequestError extends Error{status:number;code:string|null;traceId:string|null;constructor(message:string,status:number,code:string|null,traceId:string|null){super(message);this.status=status;this.code=code;this.traceId=traceId;}},request:vi.fn(),requestWithMetadata:vi.fn()}));
vi.mock("../../src/app/services/httpClient",()=>({ApiRequestError,apiRequest:request,apiRequestWithMetadata:requestWithMetadata}));

import { listCreationPage,saveCreation } from "../../src/app/features/creations/api";
import { listFavoritePage,setFavorite } from "../../src/app/features/favorites/api";

const creationId="91000000-0000-4000-8000-000000000001",productId="92000000-0000-4000-8000-000000000001",key="93000000-0000-4000-8000-000000000001";
const creation={id:creationId,payload:{story:"private"},updated_at:"2026-09-02T01:00:00.000001Z"};
const favorite={product_id:productId,active:true,created_at:"2026-09-02T02:00:00.000001Z"};

describe("Web private collection API authority",()=>{
  beforeEach(()=>{request.mockReset();requestWithMetadata.mockReset();});

  it("decodes bounded creation and favorite continuation pages",async()=>{
    requestWithMetadata.mockResolvedValueOnce({data:{items:[creation],next_cursor:"bmV4dA",has_more:true},status:200,requestId:"creation-page",idempotencyKey:null,idempotencyReplayed:null});request.mockResolvedValueOnce({items:[favorite],next_cursor:null,has_more:false});
    await expect(listCreationPage("Y3VycmVudA",1)).resolves.toEqual({items:[creation],nextCursor:"bmV4dA",evidence:{auth:"required",scope:"owned-creation-page",requestId:"creation-page"}});
    await expect(listFavoritePage(null,19)).resolves.toEqual({items:[favorite],nextCursor:null});
    expect(requestWithMetadata.mock.calls[0]?.[0]).toBe("/api/creations?limit=1&cursor=Y3VycmVudA");
    expect(request.mock.calls[0]?.[0]).toBe("/api/favorites?limit=19");
  });

  it("requires a matching creation receipt before exact authoritative reread",async()=>{
    requestWithMetadata.mockResolvedValueOnce({data:creation,status:201,idempotencyKey:key,idempotencyReplayed:false,requestId:"creation-write"}).mockResolvedValueOnce({data:creation,status:200,idempotencyKey:null,idempotencyReplayed:null,requestId:"creation-authority"});
    await expect(saveCreation(creation.payload,key)).resolves.toEqual({creation,receipt:{idempotencyKey:key,replayed:false,requestId:"creation-write"},authorityRequestId:"creation-authority"});
    expect(requestWithMetadata.mock.calls[0]?.[1]).toMatchObject({method:"POST",headers:{"Idempotency-Key":key}});
    expect(requestWithMetadata).toHaveBeenNthCalledWith(2,`/api/creations/${creationId}`);
    requestWithMetadata.mockReset();requestWithMetadata.mockResolvedValueOnce({data:creation,status:201,idempotencyKey:null,idempotencyReplayed:null,requestId:"missing-key"});
    await expect(saveCreation(creation.payload,key)).rejects.toMatchObject({code:"CREATION_MUTATION_RECEIPT_INVALID",traceId:"missing-key"});
  });

  it("rejects creation pages and writes without exact HTTP or Request-ID evidence",async()=>{
    requestWithMetadata.mockResolvedValueOnce({data:{items:[],next_cursor:null,has_more:false},status:206,requestId:"partial-page",idempotencyKey:null,idempotencyReplayed:null});
    await expect(listCreationPage()).rejects.toMatchObject({code:"CREATION_PAGE_READ_EVIDENCE_INVALID",traceId:"partial-page"});
    requestWithMetadata.mockResolvedValueOnce({data:creation,status:201,requestId:null,idempotencyKey:key,idempotencyReplayed:false});
    await expect(saveCreation(creation.payload,key)).rejects.toMatchObject({code:"CREATION_MUTATION_RECEIPT_INVALID"});
  });

  it("rejects a creation authority payload that differs from the caller intent",async()=>{
    requestWithMetadata.mockResolvedValueOnce({data:creation,status:201,requestId:"creation-write",idempotencyKey:key,idempotencyReplayed:false}).mockResolvedValueOnce({data:{...creation,payload:{story:"changed"}},status:200,requestId:"creation-authority",idempotencyKey:null,idempotencyReplayed:null});
    await expect(saveCreation(creation.payload,key)).rejects.toMatchObject({code:"CREATION_MUTATION_AUTHORITY_MISMATCH",traceId:"creation-authority"});
  });

  it("requires favorite receipt equality and exact authoritative reread",async()=>{
    requestWithMetadata.mockResolvedValueOnce({data:favorite,status:201,requestId:"favorite-write",idempotencyKey:key,idempotencyReplayed:true}).mockResolvedValueOnce({data:favorite,status:200,requestId:"favorite-authority",idempotencyKey:null,idempotencyReplayed:null});
    await expect(setFavorite(productId,true,key)).resolves.toEqual({favorite,receipt:{idempotencyKey:key,replayed:true,requestId:"favorite-write"},authorityRequestId:"favorite-authority"});
    expect(requestWithMetadata.mock.calls[0]?.[1]).toMatchObject({method:"POST",headers:{"Idempotency-Key":key}});
    expect(requestWithMetadata).toHaveBeenNthCalledWith(2,`/api/favorites/${productId}`);
    requestWithMetadata.mockReset();requestWithMetadata.mockResolvedValueOnce({data:{...favorite,active:false,created_at:null},status:201,requestId:"favorite-target",idempotencyKey:key,idempotencyReplayed:false});
    await expect(setFavorite(productId,true,key)).rejects.toMatchObject({code:"FAVORITE_MUTATION_TARGET_MISMATCH",traceId:"favorite-target"});
  });

  it("rejects missing favorite HTTP and Request-ID evidence before authority",async()=>{
    requestWithMetadata.mockResolvedValueOnce({data:favorite,status:200,requestId:null,idempotencyKey:key,idempotencyReplayed:false});
    await expect(setFavorite(productId,true,key)).rejects.toMatchObject({code:"FAVORITE_MUTATION_RECEIPT_INVALID",status:200});
    expect(requestWithMetadata).toHaveBeenCalledTimes(1);
  });

  it("requires HTTP 200 plus exact authority when removing a favorite",async()=>{
    const removed={...favorite,active:false,created_at:null};requestWithMetadata.mockResolvedValueOnce({data:removed,status:200,requestId:"favorite-delete",idempotencyKey:key,idempotencyReplayed:false}).mockResolvedValueOnce({data:removed,status:200,requestId:"favorite-delete-authority",idempotencyKey:null,idempotencyReplayed:null});
    await expect(setFavorite(productId,false,key)).resolves.toMatchObject({favorite:removed,receipt:{idempotencyKey:key,replayed:false,requestId:"favorite-delete"},authorityRequestId:"favorite-delete-authority"});expect(requestWithMetadata).toHaveBeenNthCalledWith(1,`/api/favorites/${productId}`,{method:"DELETE",headers:{"Idempotency-Key":key},body:JSON.stringify({product_id:productId,idempotency_key:key})});
  });
});
