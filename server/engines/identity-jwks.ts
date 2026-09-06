export interface IdentityJwk extends Record<string,unknown> {
  readonly kid?: string;
  readonly alg?: string;
}

interface IdentityKeySet {
  readonly expiresAt: number;
  readonly keys: readonly IdentityJwk[];
}

const READ_TIMEOUT_MS=5_000;
const MAX_RESPONSE_BYTES=262_144;
const MAX_KEYS=64;

function unavailable():Error {
  return Object.assign(new Error("身份签名密钥暂时不可用"),{statusCode:503,code:"IDENTITY_PROVIDER_UNAVAILABLE",expose:true});
}

async function readKeys(response:Response):Promise<readonly IdentityJwk[]> {
  if(!response.ok || !response.body) throw unavailable();
  const declaredLength=response.headers.get("content-length");
  if(declaredLength && /^\d+$/u.test(declaredLength) && Number(declaredLength)>MAX_RESPONSE_BYTES) throw unavailable();
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];
  let bytes=0;
  try {
    while(true) {
      const result=await reader.read();
      if(result.done) break;
      bytes+=result.value.byteLength;
      if(bytes>MAX_RESPONSE_BYTES) throw unavailable();
      chunks.push(result.value);
    }
  } finally {reader.releaseLock();}
  const payload:unknown=JSON.parse(Buffer.concat(chunks,bytes).toString("utf8"));
  if(!payload || typeof payload!=="object" || Array.isArray(payload) || !("keys" in payload)
    || !Array.isArray(payload.keys) || payload.keys.length===0 || payload.keys.length>MAX_KEYS) throw unavailable();
  const keys:IdentityJwk[]=[];
  for(const value of payload.keys) {
    if(!value || typeof value!=="object" || Array.isArray(value)
      || value.kid!==undefined && (typeof value.kid!=="string" || !value.kid)
      || value.alg!==undefined && typeof value.alg!=="string") throw unavailable();
    keys.push(Object.freeze({...value}));
  }
  return Object.freeze(keys);
}

export function createIdentityKeySetLoader(options:{readonly url:string;readonly fetcher:typeof globalThis.fetch;readonly cacheTtlMs:number}) {
  if(!Number.isSafeInteger(options.cacheTtlMs) || options.cacheTtlMs<0) throw unavailable();
  let cache:IdentityKeySet|null=null;
  let inFlight:Promise<IdentityKeySet>|null=null;

  async function fetchKeySet():Promise<IdentityKeySet> {
    if(inFlight) return inFlight;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>|undefined;
    const deadline=new Promise<never>((_resolve,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(unavailable());},READ_TIMEOUT_MS);
    });
    const reading=(async()=>readKeys(await options.fetcher(options.url,{headers:{Accept:"application/json"},signal:controller.signal})))();
    const work=(async()=>{
      try {
        const keys=await Promise.race([reading,deadline]);
        const snapshot=Object.freeze({keys,expiresAt:Date.now()+options.cacheTtlMs});
        cache=snapshot;
        return snapshot;
      } catch {
        controller.abort();
        throw unavailable();
      } finally {if(timer!==undefined)clearTimeout(timer);}
    })();
    inFlight=work;
    try {return await work;} finally {if(inFlight===work)inFlight=null;}
  }

  return {
    async read():Promise<{readonly snapshot:IdentityKeySet;readonly fromCache:boolean}> {
      if(cache && cache.expiresAt>Date.now()) return {snapshot:cache,fromCache:true};
      return {snapshot:await fetchKeySet(),fromCache:false};
    },
    async refresh(observed:IdentityKeySet):Promise<IdentityKeySet> {
      if(cache && cache!==observed && cache.expiresAt>Date.now()) return cache;
      return fetchKeySet();
    },
  };
}
