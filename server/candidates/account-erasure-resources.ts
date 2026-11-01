import {AccountErasureError} from "../context/account-erasure.ts";
import {createPostgresDatabase} from "../storage/postgres/database.ts";
import {createFileAccountErasureJournal} from "../storage/account-erasure-journal.ts";
import {createKeycloakAccountEraser} from "../integrations/keycloak-account-erasure.ts";
import {createOssPrivateResultStorage,type OssPrivateResultStorageConfig} from "../engines/oss-private-result-storage.ts";
import {createMaterialOssStore} from "../engines/creative-material-oss.ts";
import {createAccountErasureRuntime} from "../orchestration/account-erasure-runtime.ts";
export interface AccountErasureResourceConfiguration{
 readonly format:"ido-account-erasure-resources-v1";
 readonly databaseUrl:string;
 readonly journal:{readonly directory:string;readonly sourceId:string;readonly signingKeyBase64:string;readonly expectedUid:number;readonly maximumBackupDays:number};
 readonly identity:{readonly baseUrl:string;readonly realm:string;readonly clientId:string;readonly clientSecret:string};
 /** Every historical original bucket is explicit. Unknown bindings stop preparation. */
 readonly stores:readonly {readonly identity:string;readonly configuration:OssPrivateResultStorageConfig}[];
}
/** Server-side secrets are supplied only from the protected service configuration. Native
 * OSS adapters verify bucket owner/privacy/encryption/versioning; no guessed active bucket,
 * API DB fallback, mock identity, raw error propagation or registration endpoint. */
export async function createAccountErasureResources(config:AccountErasureResourceConfiguration){
 const fail=()=>new AccountErasureError('ACCOUNT_ERASURE_RESOURCES_CONFIGURATION_INVALID');
 if(config.format!=='ido-account-erasure-resources-v1'||!Array.isArray(config.stores)||config.stores.length>20||typeof config.journal?.signingKeyBase64!=='string'||!/^[A-Za-z0-9+/]{43}=$/u.test(config.journal.signingKeyBase64))throw fail();
 const signingKey=Buffer.from(config.journal.signingKeyBase64,'base64');if(signingKey.length!==32||signingKey.toString('base64')!==config.journal.signingKeyBase64)throw fail();
 const natives:ReturnType<typeof createOssPrivateResultStorage>[]=[];
 const results=new Map<string,ReturnType<typeof createOssPrivateResultStorage>>(),materials=new Map<string,ReturnType<typeof createMaterialOssStore>>();
 const database=createPostgresDatabase({connectionString:config.databaseUrl,applicationName:'ido-account-erasure-worker-v1',maxConnections:3,connectionTimeoutMs:5000});
 let journal:Awaited<ReturnType<typeof createFileAccountErasureJournal>>|undefined;
 try{
  for(const entry of config.stores){const storage=createOssPrivateResultStorage(entry.configuration);natives.push(storage);if(entry.identity!==storage.storageIdentity||results.has(entry.identity))throw fail();results.set(entry.identity,storage);materials.set(entry.identity,createMaterialOssStore(entry.configuration,storage.preflight));}
  journal=await createFileAccountErasureJournal({...config.journal,signingKey});
  const runtime=createAccountErasureRuntime({database,journal,identity:createKeycloakAccountEraser(config.identity),stores:{photos:results,materials,privateResults:results}});
  return {...runtime,async preflight(signal:AbortSignal){await runtime.status();for(const native of natives){signal.throwIfAborted();await native.preflight(signal);}return {status:'account-erasure-resources-verified' as const,originalStores:natives.length};},async close(){journal?.close();for(const native of natives)native.close();signingKey.fill(0);await database.close();}};
 }catch{journal?.close();for(const native of natives)native.close();signingKey.fill(0);await database.close();throw new AccountErasureError('ACCOUNT_ERASURE_RESOURCES_UNCONFIRMED');}
}
