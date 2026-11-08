import { designerOrderLedger } from "./designer-order-ledger.ts";
import { captureDesignerOrderIdentityConfiguration,loadDesignerOrderResourceConfiguration,type DesignerOrderResourceConfiguration } from "./designer-order-configuration.ts";
import { createDesignerOrderRuntimeCandidate, type DesignerOrderRuntimeResources } from "./designer-order-runtime.ts";
import { assertPrivateStorageIdentity, ossPrivateStorageIdentity, privateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { createPostgresDatabase } from "../storage/postgres/database.ts";
import { createJwtIdentityProvider } from "../engines/identity-provider.ts";
import { createIdentityKeySetLoader } from "../engines/identity-jwks.ts";
import { selectIdentityVerificationKey } from "../engines/identity-verification-key.ts";
import { createPrivateResultStorage } from "../engines/ai-private-result-storage.ts";
import { createOssPrivateResultStorage } from "../engines/oss-private-result-storage.ts";

type Configuration = DesignerOrderResourceConfiguration;
export interface DesignerOrderResourceOptions {
  readonly configuration: Configuration;
  /** Test transports only; defaults use existing HTTPS/S3 adapters. */
  readonly transports?: {readonly identity?:typeof fetch;readonly oss?:typeof fetch;readonly storage?:Parameters<typeof createPrivateResultStorage>[1]};
}
const unavailable=()=>Object.assign(Error("设计订单运行条件未满足"),{code:"AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE",statusCode:503});

/** Explicit server-only inputs. No Agent credentials, account provisioning or migrations. */
export function createDesignerOrderResourceFactory(options:DesignerOrderResourceOptions) {
  let input:Configuration;
  try {
    const raw=options.configuration;
    const databaseUrl=new URL(raw.databaseUrl);
    if(raw.databaseUrl!==raw.databaseUrl.trim()||!["postgres:","postgresql:"].includes(databaseUrl.protocol)||!databaseUrl.hostname||!databaseUrl.username||!databaseUrl.password||databaseUrl.pathname.length<2||databaseUrl.hash)throw unavailable();
    const identity=captureDesignerOrderIdentityConfiguration(raw.identity);
    if(raw.storage.provider!=="s3"&&raw.storage.provider!=="aliyun-oss")throw unavailable();
    input=Object.freeze({databaseUrl:raw.databaseUrl,identity,storage:Object.freeze({...raw.storage,credentials:Object.freeze({...raw.storage.credentials})})});
  }catch{throw unavailable();}
  const transports=Object.freeze({...options.transports});
  return async (configuration:Parameters<Parameters<typeof createDesignerOrderRuntimeCandidate>[0]["openResources"]>[0]):Promise<DesignerOrderRuntimeResources>=>{
    let storage:ReturnType<typeof createPrivateResultStorage>|ReturnType<typeof createOssPrivateResultStorage>|undefined;
    let database:ReturnType<typeof createPostgresDatabase>|undefined;
    try {
      designerOrderLedger(configuration.schema);
      assertPrivateStorageIdentity(configuration.storageIdentity,input.storage.provider==="aliyun-oss"?ossPrivateStorageIdentity(input.storage):privateStorageIdentity(input.storage));
      const identityFetch:typeof fetch=(url,init)=>(transports.identity??fetch)(url,{...init,redirect:"error"});
      const identity=createJwtIdentityProvider({...input.identity,fetch:identityFetch});
      // Separate loader has the same captured issuer/JWKS configuration; a usable
      // key is readiness evidence, not proof a user's token will authenticate.
      const keys=createIdentityKeySetLoader({url:input.identity.jwksUrl,fetcher:identityFetch,cacheTtlMs:300000});
      storage=input.storage.provider==="aliyun-oss"?createOssPrivateResultStorage(input.storage,transports.oss):createPrivateResultStorage(input.storage,transports.storage);
      database=createPostgresDatabase({connectionString:input.databaseUrl,connectionTimeoutMs:5000,maxConnections:10,idleTimeoutMs:30000});
      const ownedDatabase=database,ownedStorage=storage;
      let closePromise:Promise<void>|undefined;
      return Object.freeze<DesignerOrderRuntimeResources>({database:ownedDatabase,reader:ownedStorage,deliveryStorage:ownedStorage,
        async authenticate(request){
          const principal=await identity.authenticate(request.headers.authorization);
          if(principal.role!=="consumer"||(principal.accountDomain!==undefined&&principal.accountDomain!=="consumer"))throw Object.assign(Error("消费者身份必需"),{code:"AI_DESIGNER_ORDER_CONSUMER_REQUIRED",statusCode:403});
          return {...principal,accountDomain:"consumer" as const};
        },
        async preflight(signal){
          signal.throwIfAborted();
          const outcomes=await Promise.allSettled([
            (async()=>{const {snapshot}=await keys.read();
              if(!snapshot.keys.some(key=>typeof key.kid==="string"&&["RS256","ES256","EdDSA"].some(alg=>{try{return selectIdentityVerificationKey(snapshot.keys,key.kid!,alg)!==null;}catch{return false;}})))throw unavailable();
            })(),
            ownedStorage.preflight(signal),
          ]);
          if(outcomes.some(result=>result.status==="rejected"))throw unavailable();
          signal.throwIfAborted();
        },
        close(){return closePromise??=(async()=>{try{await ownedDatabase.close();}finally{ownedStorage.close();}})();},
      });
    }catch{
      // Attempt both cleanups; neither cleanup exception may expose credentials.
      await Promise.allSettled([Promise.resolve().then(()=>database?.close()),Promise.resolve().then(()=>storage?.close())]);
      throw unavailable();
    }
  };
}

/** Disabled calls neither parse resource configuration nor construct adapters. */
export function createConfiguredDesignerOrderRuntime(options:DesignerOrderResourceOptions&{readonly environment:Readonly<Record<string,string|undefined>>}) {
  const environment=Object.freeze({...options.environment});
  return createDesignerOrderRuntimeCandidate({environment,openResources:configuration=>createDesignerOrderResourceFactory(options)(configuration)});
}

/** One explicit snapshot for gates and resource parsing; disabled remains inert. */
export function createDesignerOrderRuntimeFromEnvironment(options:{readonly environment:Readonly<Record<string,string|undefined>>;readonly transports?:DesignerOrderResourceOptions["transports"]}) {
  const environment=Object.freeze({...options.environment}),transports=Object.freeze({...options.transports});
  return createDesignerOrderRuntimeCandidate({environment,openResources:configuration=>createDesignerOrderResourceFactory({configuration:loadDesignerOrderResourceConfiguration(environment),transports})(configuration)});
}
