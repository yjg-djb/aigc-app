import { generateKeyPairSync,sign } from "node:crypto";
import { describe,expect,it,vi } from "vitest";

import { createJwtIdentityProvider } from "../../server/engines/identity-provider.ts";

type SyntheticFetch=(_input:unknown,options?:{readonly signal?:AbortSignal|null})=>Promise<Response>;
const issuer="https://identity.example.test",audience="authenticated";
function identity(kid:string) {
  const pair=generateKeyPairSync("ec",{namedCurve:"P-256"});
  return {
    jwk:{...pair.publicKey.export({format:"jwk"}),kid,alg:"ES256",use:"sig"},
    token() {
      const prefix=[{alg:"ES256",kid},{sub:"jwks-contract-user",iss:issuer,aud:audience,exp:Math.floor(Date.now()/1000)+600}].map(value=>Buffer.from(JSON.stringify(value)).toString("base64url")).join(".");
      return `Bearer ${prefix}.${sign("sha256",Buffer.from(prefix),{key:pair.privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url")}`;
    },
  };
}
const oldIdentity=identity("old-key"),newIdentity=identity("new-key");
function response(keys=[oldIdentity.jwk]) {return new Response(JSON.stringify({keys}));}
function deferred<T>() {
  let resolve!:(value:T)=>void,reject!:(error:Error)=>void;
  const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
}
async function fakeClock(operation:()=>Promise<void>) {
  vi.useFakeTimers({toFake:["Date","setTimeout","clearTimeout"]});
  vi.setSystemTime(1_800_000_000_000);
  try {await operation();} finally {vi.useRealTimers();}
}

describe("bounded shared identity key-set reads",()=>{
  it("shares one cold load across concurrent authenticators and reuses its valid cache",async()=>{
    const gate=deferred<Response>(),fetcher=vi.fn(()=>gate.promise);
    const provider=createJwtIdentityProvider({issuer,audience,fetch:fetcher});
    const pending=Array.from({length:16},()=>provider.authenticate(oldIdentity.token()));
    expect(fetcher).toHaveBeenCalledTimes(1);
    gate.resolve(response());
    expect(await Promise.all(pending)).toHaveLength(16);
    await provider.authenticate(oldIdentity.token());
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("shares one observed-cache rotation across concurrent new-key requests",async()=>{
    const gate=deferred<Response>(),entered=deferred<void>();
    const fetcher=vi.fn<SyntheticFetch>().mockImplementationOnce(async()=>response()).mockImplementationOnce(()=>{entered.resolve();return gate.promise;});
    const provider=createJwtIdentityProvider({issuer,audience,fetch:fetcher});
    await provider.authenticate(oldIdentity.token());
    const pending=Array.from({length:16},()=>provider.authenticate(newIdentity.token()));
    await entered.promise;expect(fetcher).toHaveBeenCalledTimes(2);
    gate.resolve(response([newIdentity.jwk]));
    expect(await Promise.all(pending)).toHaveLength(16);
    await provider.authenticate(newIdentity.token());
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not immediately fetch the same cold snapshot again for an unknown key",async()=>{
    const fetcher=vi.fn(async()=>response()),provider=createJwtIdentityProvider({issuer,audience,fetch:fetcher});
    await expect(provider.authenticate(newIdentity.token())).rejects.toMatchObject({statusCode:401,code:"AUTHENTICATION_REQUIRED"});
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(provider.authenticate(newIdentity.token())).rejects.toMatchObject({statusCode:401});
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not fall back to expired keys after failure and permits a later clean load",async()=>fakeClock(async()=>{
    const fetcher=vi.fn<SyntheticFetch>().mockImplementationOnce(async()=>response()).mockRejectedValueOnce(new Error("synthetic upstream failure")).mockImplementationOnce(async()=>response());
    const provider=createJwtIdentityProvider({issuer,audience,fetch:fetcher,cacheTtlMs:1000});
    await provider.authenticate(oldIdentity.token());
    await vi.advanceTimersByTimeAsync(1000);
    await expect(provider.authenticate(oldIdentity.token())).rejects.toMatchObject({statusCode:503,code:"IDENTITY_PROVIDER_UNAVAILABLE"});
    await provider.authenticate(oldIdentity.token());
    expect(fetcher).toHaveBeenCalledTimes(3);expect(vi.getTimerCount()).toBe(0);
  }));

  it("propagates a shared failure to every observer without poisoning subsequent attempts",async()=>{
    const gate=deferred<Response>();
    const fetcher=vi.fn<SyntheticFetch>().mockImplementationOnce(()=>gate.promise).mockImplementationOnce(async()=>response());
    const provider=createJwtIdentityProvider({issuer,audience,fetch:fetcher});
    const pending=Promise.allSettled(Array.from({length:8},()=>provider.authenticate(oldIdentity.token())));
    gate.reject(new Error("synthetic internal details"));
    const outcomes=await pending;
    expect(outcomes.every(item=>item.status==="rejected")).toBe(true);
    for(const item of outcomes) {
      expect(item).toMatchObject({status:"rejected",reason:{statusCode:503,code:"IDENTITY_PROVIDER_UNAVAILABLE"}});
      if(item.status==="rejected")expect(String(item.reason)).not.toContain("synthetic internal details");
    }
    await provider.authenticate(oldIdentity.token());expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["fetch","body"] as const)("bounds the whole %s wait and prevents its late result replacing a newer key set",async phase=>fakeClock(async()=>{
    const gate=deferred<Response>();
    let bodyController:ReadableStreamDefaultController<Uint8Array>|undefined;
    let signal:AbortSignal|null|undefined;
    const heldBody=new Response(new ReadableStream<Uint8Array>({start(controller){bodyController=controller;}}));
    const fetcher=vi.fn<SyntheticFetch>().mockImplementationOnce((_url,options)=>{signal=options?.signal;return phase==="fetch"?gate.promise:Promise.resolve(heldBody);}).mockImplementationOnce(async()=>response([newIdentity.jwk]));
    const provider=createJwtIdentityProvider({issuer,audience,fetch:fetcher});
    const pending=provider.authenticate(oldIdentity.token());
    const rejected=expect(pending).rejects.toMatchObject({statusCode:503,code:"IDENTITY_PROVIDER_UNAVAILABLE"});
    let finished=false;
    void pending.then(()=>{finished=true;},()=>{finished=true;});
    await vi.advanceTimersByTimeAsync(4999);expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);await rejected;
    expect(signal?.aborted).toBe(true);expect(vi.getTimerCount()).toBe(0);
    await provider.authenticate(newIdentity.token());
    if(phase==="fetch") {gate.resolve(response());bodyController?.close();}
    else {bodyController?.enqueue(new TextEncoder().encode(JSON.stringify({keys:[oldIdentity.jwk]})));bodyController?.close();}
    await vi.advanceTimersByTimeAsync(0);
    await provider.authenticate(newIdentity.token());
    expect(fetcher).toHaveBeenCalledTimes(2);expect(vi.getTimerCount()).toBe(0);
  }));

  it("observes a late rejected fetch after timeout without leaking rejection or restoring a failed cache",async()=>fakeClock(async()=>{
    const gate=deferred<Response>(),fetcher=vi.fn<SyntheticFetch>().mockImplementationOnce(()=>gate.promise).mockImplementationOnce(async()=>response());
    const provider=createJwtIdentityProvider({issuer,audience,fetch:fetcher});
    const rejected=expect(provider.authenticate(oldIdentity.token())).rejects.toMatchObject({code:"IDENTITY_PROVIDER_UNAVAILABLE"});
    await vi.advanceTimersByTimeAsync(5000);await rejected;
    gate.reject(new Error("late synthetic rejection"));await vi.advanceTimersByTimeAsync(0);
    await provider.authenticate(oldIdentity.token());expect(fetcher).toHaveBeenCalledTimes(2);
  }));

  it.each([null,{},[],{keys:[]},{keys:[null]},{keys:[{kid:3}]},{keys:[{kid:"x",alg:42}]},{keys:Array.from({length:65},()=>oldIdentity.jwk)}])("rejects malformed or excessive key-set payload %# and does not cache it",async payload=>{
    const fetcher=vi.fn<SyntheticFetch>().mockImplementationOnce(async()=>new Response(JSON.stringify(payload))).mockImplementationOnce(async()=>response());
    const provider=createJwtIdentityProvider({issuer,audience,fetch:fetcher});
    await expect(provider.authenticate(oldIdentity.token())).rejects.toMatchObject({statusCode:503,code:"IDENTITY_PROVIDER_UNAVAILABLE"});
    await provider.authenticate(oldIdentity.token());expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["declared","hidden","misdeclared"] as const)("enforces the response byte limit when size is %s",async kind=>{
    const huge=JSON.stringify({keys:[oldIdentity.jwk],padding:"x".repeat(262_144)});
    const fetcher=vi.fn(async()=>new Response(kind==="declared"?JSON.stringify({keys:[oldIdentity.jwk]}):huge,{headers:kind==="hidden"?{}:{"Content-Length":kind==="declared"?"262145":"1"}}));
    const provider=createJwtIdentityProvider({issuer,audience,fetch:fetcher});
    await expect(provider.authenticate(oldIdentity.token())).rejects.toMatchObject({statusCode:503,code:"IDENTITY_PROVIDER_UNAVAILABLE"});
  });

  it.each(["http","json","stream"] as const)("maps %s failures to an observable provider-unavailable error",async kind=>{
    const fetcher=vi.fn(async()=>kind==="http"?new Response("unavailable",{status:503}):kind==="json"?new Response("not JSON"):new Response(new ReadableStream({start(controller){controller.error(new Error("synthetic body failure"));}})));
    const provider=createJwtIdentityProvider({issuer,audience,fetch:fetcher});
    await expect(provider.authenticate(oldIdentity.token())).rejects.toMatchObject({statusCode:503,code:"IDENTITY_PROVIDER_UNAVAILABLE"});
  });
});
