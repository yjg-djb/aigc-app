import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";

import {
  apiRequest,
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
});
