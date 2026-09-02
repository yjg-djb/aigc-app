import { beforeEach,describe,expect,it,vi } from "vitest";

const {request,requestWithMetadata}=vi.hoisted(()=>({request:vi.fn(),requestWithMetadata:vi.fn()}));
vi.mock("../../src/app/services/httpClient",()=>({apiRequest:request,apiRequestWithMetadata:requestWithMetadata}));

import { listCreationPage,saveCreation } from "../../src/app/features/creations/api";
import { listFavoritePage,setFavorite } from "../../src/app/features/favorites/api";

const creationId="91000000-0000-4000-8000-000000000001",productId="92000000-0000-4000-8000-000000000001",key="93000000-0000-4000-8000-000000000001";
const creation={id:creationId,payload:{story:"private"},updated_at:"2026-09-02T01:00:00.000001Z"};
const favorite={product_id:productId,active:true,created_at:"2026-09-02T02:00:00.000001Z"};

describe("Web private collection API authority",()=>{
  beforeEach(()=>{request.mockReset();requestWithMetadata.mockReset();});

  it("decodes bounded creation and favorite continuation pages",async()=>{
    request.mockResolvedValueOnce({items:[creation],next_cursor:"bmV4dA",has_more:true}).mockResolvedValueOnce({items:[favorite],next_cursor:null,has_more:false});
    await expect(listCreationPage("Y3VycmVudA",17)).resolves.toEqual({items:[creation],nextCursor:"bmV4dA"});
    await expect(listFavoritePage(null,19)).resolves.toEqual({items:[favorite],nextCursor:null});
    expect(request.mock.calls[0]?.[0]).toBe("/api/creations?limit=17&cursor=Y3VycmVudA");
    expect(request.mock.calls[1]?.[0]).toBe("/api/favorites?limit=19");
  });

  it("requires a matching creation receipt before exact authoritative reread",async()=>{
    requestWithMetadata.mockResolvedValue({data:creation,idempotencyKey:key,idempotencyReplayed:false,requestId:"request",traceId:null});request.mockResolvedValue(creation);
    await expect(saveCreation(creation.payload,key)).resolves.toEqual(creation);
    expect(requestWithMetadata.mock.calls[0]?.[1]).toMatchObject({method:"POST",headers:{"Idempotency-Key":key}});
    expect(request).toHaveBeenCalledWith(`/api/creations/${creationId}`);
    requestWithMetadata.mockResolvedValueOnce({data:creation,idempotencyKey:null,idempotencyReplayed:null});
    await expect(saveCreation(creation.payload,key)).rejects.toThrow("幂等回执");
  });

  it("requires favorite receipt equality and exact authoritative reread",async()=>{
    requestWithMetadata.mockResolvedValue({data:favorite,idempotencyKey:key,idempotencyReplayed:true});request.mockResolvedValue(favorite);
    await expect(setFavorite(productId,true,key)).resolves.toEqual(favorite);
    expect(requestWithMetadata.mock.calls[0]?.[1]).toMatchObject({method:"POST",headers:{"Idempotency-Key":key}});
    expect(request).toHaveBeenCalledWith(`/api/favorites/${productId}`);
    requestWithMetadata.mockResolvedValueOnce({data:{...favorite,active:false,created_at:null},idempotencyKey:key,idempotencyReplayed:false});
    await expect(setFavorite(productId,true,key)).rejects.toThrow("当前意图不一致");
  });
});
