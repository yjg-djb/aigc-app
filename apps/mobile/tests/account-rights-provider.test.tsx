import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { MobileApiClient } from "../src/platform/network/apiClient.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";

const fixture=vi.hoisted(()=>({client:null as MobileApiClient|null,readSummary:vi.fn()}));
vi.mock("../src/platform/auth/mobileOidcAdapter.ts",()=>({mobileOidcAdapter:{readSummary:fixture.readSummary},describeMobileSessionError:()=>"Synthetic failure"}));
vi.mock("../src/shared/api/mobileApi.ts",()=>({registerMobileApiSessionProvider:vi.fn(),mobileApi:{
  request:(...args:Parameters<MobileApiClient["request"]>)=>fixture.client!.request(...args),
  requestWithMetadata:(...args:Parameters<MobileApiClient["requestWithMetadata"]>)=>fixture.client!.requestWithMetadata(...args),
}}));
import { MobileSessionProvider, useMobileSession } from "../src/platform/auth/MobileSessionProvider.tsx";
afterEach(()=>{cleanup();vi.restoreAllMocks();fixture.client=null;});

it("keeps the real mounted write scope alive through an export and adopts its authoritative record",async()=>{
  const binding="synthetic-rights-provider-account-A",key="d1000000-0000-4000-8000-000000000001",when="2026-10-30T00:00:00.000Z";
  const item={id:key,status:"ready",format:"json",requested_at:when,completed_at:when,expires_at:"2026-10-31T00:00:00.000Z",size_bytes:50,error_code:null};
  const raw={profile:{display_name:"Synthetic provider",bio:null,avatar_url:null,version:1,account_status:"active",updated_at:when},preferences:{auto_save_creations:true,publish_public_by_default:false,personalized_recommendations:false,analytics_consent:false,discoverable_profile:false,version:1,updated_at:when},exports:[] as typeof item[],deletion:null};
  let release!:()=>void;
  const block=new Promise<void>(done=>{release=done;});
  const fetcher=vi.fn(async (_url:RequestInfo|URL,init?:RequestInit)=>{
    if(init?.method==="POST") {await block;raw.exports=[item];}
    return new Response(JSON.stringify(init?.method==="POST"?item:raw),{status:init?.method==="POST"?202:200,headers:{"Content-Type":"application/json","X-Request-Id":"synthetic-provider-request"}});
  });
  fixture.readSummary.mockResolvedValue({present:true,sessionBinding:binding,expiresAt:"2026-11-01T00:00:00Z"});
  fixture.client=createMobileApiClient({configuration:{status:"configured",baseUrl:"https://synthetic.invalid",timeoutMs:1000},metadata:{platform:"ios",version:"synthetic-provider"},sessionProvider:{readAccessSession:async()=>({accessToken:"synthetic-token",sessionBinding:binding}),recoverAccessSession:async()=>null},fetchImplementation:fetcher});
  let session!:ReturnType<typeof useMobileSession>;
  function Probe(){session=useMobileSession();return <output>{session.status}</output>;}
  render(<MobileSessionProvider><Probe/></MobileSessionProvider>);
  await waitFor(()=>expect(session.status).toBe("authenticated"));
  let pending!:ReturnType<typeof session.requestAccountExport>;
  act(()=>{pending=session.requestAccountExport({idempotencyKey:key});});
  await waitFor(()=>expect(session.operation).toBe("request-export"));
  await act(async()=>{release();await pending;});
  expect(session.status).toBe("authenticated");expect(session.operation).toBeNull();expect(session.account?.exports[0]?.id).toBe(key);
  expect(fetcher.mock.calls.filter(([,init])=>init?.method==="POST")).toHaveLength(1);
});
