import { describe,expect,it,vi } from "vitest";

import { createContentCommunityRoutes } from "../../server/api/routes/content-community-routes.ts";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";

const principal={
  accountId:"90000000-0000-4000-8000-000000000001",subject:"consumer",issuer:"https://identity.example.test",
  email:null,displayName:"Consumer",avatarUrl:null,role:"consumer" as const,assuranceLevel:"aal1" as const,
  authenticationMethods:[],
};

describe("content community idempotency receipts",()=>{
  it("returns the validated idempotency key and replay state as response headers",async()=>{
    const key="90000000-0000-4000-8000-000000000002";
    const setReaction=vi.fn().mockResolvedValue({status:200,item:{kind:"like",active:true},replayed:true});
    const send=vi.fn();
    const setHeader=vi.fn();
    const route=createContentCommunityRoutes({
      service:{setReaction} as never,
      authenticate:vi.fn().mockResolvedValue(principal),
      optionalAuthenticate:vi.fn(),
      readJsonBody:vi.fn().mockResolvedValue({active:true,idempotency_key:key}),
      send,
    });
    const handled=await route({
      req:{method:"PUT",headers:{"idempotency-key":key}} as never,
      res:{setHeader} as never,
      url:new URL("https://api.example.test/api/content/creations/90000000-0000-4000-8000-000000000003/reactions/like"),
    });
    expect(handled).toBe(true);
    expect(setReaction).toHaveBeenCalledWith(principal,"90000000-0000-4000-8000-000000000003","like",{active:true,idempotency_key:key},key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");
    expect(send).toHaveBeenCalledWith(expect.anything(),200,{kind:"like",active:true});
  });

  it("returns idempotency receipts for draft creation and publication writes",async()=>{
    const key="90000000-0000-4000-8000-000000000006";
    const item={id:"90000000-0000-4000-8000-000000000007",publication_status:"draft"};
    const saveCreation=vi.fn().mockResolvedValue({status:201,item,replayed:false});
    const send=vi.fn(),setHeader=vi.fn(),body={title:"真实草稿",payload:{story:"服务端草稿"},idempotency_key:key};
    const route=createContentCommunityRoutes({service:{saveCreation} as never,authenticate:vi.fn().mockResolvedValue(principal),optionalAuthenticate:vi.fn(),readJsonBody:vi.fn().mockResolvedValue(body),send});
    const handled=await route({req:{method:"POST",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL("https://api.example.test/api/creations")});
    expect(handled).toBe(true);
    expect(saveCreation).toHaveBeenCalledWith(principal,body,key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");
    expect(send).toHaveBeenCalledWith(expect.anything(),201,item);
  });

  it("fails before writing when the request header and body keys differ",async()=>{
    const repositorySetReaction=vi.fn();
    const service=createContentCommunityService({
      ensurePrincipal:vi.fn(),dispatchOutbox:vi.fn(),setReaction:repositorySetReaction,
    } as never);
    await expect(service.setReaction(
      principal,"90000000-0000-4000-8000-000000000003","like",
      {active:true,idempotency_key:"90000000-0000-4000-8000-000000000004"},
      "90000000-0000-4000-8000-000000000005",
    )).rejects.toMatchObject({code:"CONTENT_IDEMPOTENCY_KEY_MISMATCH",statusCode:400});
    expect(repositorySetReaction).not.toHaveBeenCalled();
  });

  it("fails draft creation before writing when request keys differ",async()=>{
    const saveCreation=vi.fn();
    const service=createContentCommunityService({ensurePrincipal:vi.fn(),saveCreation} as never);
    await expect(service.saveCreation(principal,{title:"草稿",payload:{story:"内容"},idempotency_key:"90000000-0000-4000-8000-000000000008"},"90000000-0000-4000-8000-000000000009")).rejects.toMatchObject({code:"CONTENT_IDEMPOTENCY_KEY_MISMATCH",statusCode:400});
    expect(saveCreation).not.toHaveBeenCalled();
  });
});
