import { designerRuntimeModeAllowed } from "./designer-deployment-profile.mjs";
import { DESIGNER_ORDER_SCHEMA, DISPLAY_RELEASE_SCHEMA, AI_EXPERIENCE_RELEASE_SCHEMA } from "./designer-order-ledger.ts";
import type { AgentAppResourceConfiguration } from "./agent-app-resource-configuration.ts";
import { assertPrivateStorageIdentity,ossPrivateStorageIdentity,privateStorageIdentity,requirePrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";

export type DesignerOrderResourceConfiguration=Pick<AgentAppResourceConfiguration,"databaseUrl"|"identity"|"storage">;
const invalid=()=>Object.assign(Error("设计订单运行条件未满足"),{code:"AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE",statusCode:503});

export function loadDesignerOrderRuntimeConfiguration(environment:Readonly<Record<string,string|undefined>>) {
  const flag=environment.CANDIDATE_DESIGNER_ORDERS_ENABLED;
  if(flag===undefined||flag==="false")return null;
  try{
    if(flag!=="local-acceptance-only"||!designerRuntimeModeAllowed(environment)||environment.SKIP_LOCAL_ENV_FILE!=="true"||environment.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED!=="false"||environment.APP_SCHEMA_VERSION!==(environment.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE==="display-products-0149"?AI_EXPERIENCE_RELEASE_SCHEMA:environment.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE==="display-products-0148"?DISPLAY_RELEASE_SCHEMA:DESIGNER_ORDER_SCHEMA))throw invalid();
    return Object.freeze({schema:environment.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE==="display-products-0149"?AI_EXPERIENCE_RELEASE_SCHEMA:environment.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE==="display-products-0148"?DISPLAY_RELEASE_SCHEMA:DESIGNER_ORDER_SCHEMA,storageIdentity:requirePrivateStorageIdentity(environment.DESIGNER_ORDERS_STORAGE_IDENTITY)});
  }catch{throw invalid();}
}

/** This candidate accepts same-origin HTTPS JWKS only; deployment still owns issuer trust. */
export function captureDesignerOrderIdentityConfiguration(raw:DesignerOrderResourceConfiguration["identity"]) {
  try {
    const issuer=new URL(raw.issuer),jwks=new URL(raw.jwksUrl);
    for(const [value,parsed] of [[raw.issuer,issuer],[raw.jwksUrl,jwks]] as const) {
      if(value!==value.trim()||parsed.protocol!=="https:"||parsed.username||parsed.password||parsed.search||parsed.hash)throw invalid();
    }
    if(issuer.origin!==jwks.origin||!/^[\x21-\x7e]{1,255}$/u.test(raw.audience))throw invalid();
    return Object.freeze({issuer:raw.issuer,audience:raw.audience,jwksUrl:raw.jwksUrl});
  }catch{throw invalid();}
}

/** Pure, explicit input parser. Never reads process.env, files, or remote services. */
function inspectDesignerOrderResourceConfiguration(environment:Readonly<Record<string,string|undefined>>) {
  let component:"database"|"consumer_identity"|"storage_provider"|"storage_credentials"|"storage_destination"="database";
  try {
    const text=(suffix:string)=>{const value=environment[`DESIGNER_ORDERS_${suffix}`];if(!value||value!==value.trim())throw invalid();return value;};
    const timeout=(suffix:string)=>{const raw=text(suffix),value=Number(raw);if(!/^[1-9][0-9]*$/u.test(raw)||!Number.isSafeInteger(value)||value>30000)throw invalid();return value;};
    const databaseUrl=text("DATABASE_URL"),parsed=new URL(databaseUrl);
    if(!["postgres:","postgresql:"].includes(parsed.protocol)||!parsed.hostname||!parsed.username||!parsed.password||parsed.pathname.length<2||parsed.hash)throw invalid();
    component="consumer_identity";
    if(text("IDENTITY_DOMAIN")!=="consumer")throw invalid();
    const identity=captureDesignerOrderIdentityConfiguration({issuer:text("OIDC_ISSUER_URL"),audience:text("OIDC_AUDIENCE"),jwksUrl:text("OIDC_JWKS_URL")});
    component="storage_provider";
    const provider=text("STORAGE_PROVIDER");
    if(provider!=="s3"&&provider!=="aliyun-oss")throw invalid();
    const prefix=provider==="s3"?"S3":"OSS",other=provider==="s3"?"OSS":"S3";
    if(Object.entries(environment).some(([key,value])=>key.startsWith(`DESIGNER_ORDERS_${other}_`)&&value!==undefined))throw invalid();
    component="storage_credentials";
    const accessKeyId=text(`${prefix}_ACCESS_KEY_ID`),secretAccessKey=text(`${prefix}_SECRET_ACCESS_KEY`);
    if(!/^[\x21-\x7e]{1,256}$/u.test(accessKeyId)||!/^[\x21-\x7e]{1,256}$/u.test(secretAccessKey))throw invalid();
    const token=environment[`DESIGNER_ORDERS_${prefix}_SESSION_TOKEN`];
    if(token!==undefined&&(!/^[\x21-\x7e]{1,8192}$/u.test(token)))throw invalid();
    const credentials=Object.freeze({accessKeyId,secretAccessKey,...(token!==undefined?{sessionToken:token}:{})});
    if(provider==="aliyun-oss"&&(!/^[A-Za-z0-9]{8,128}$/u.test(accessKeyId)||secretAccessKey.length<16))throw invalid();
    component="storage_destination";
    const common={region:text(`${prefix}_REGION`),bucket:text(`${prefix}_BUCKET`),expectedBucketOwner:text(`${prefix}_EXPECTED_OWNER`),timeoutMs:timeout(`${prefix}_TIMEOUT_MS`),credentials};
    let storage:DesignerOrderResourceConfiguration["storage"];
    if(provider==="s3") {
      storage=Object.freeze({...common,provider,endpoint:text("S3_ENDPOINT")});
      assertPrivateStorageIdentity(text("STORAGE_IDENTITY"),privateStorageIdentity(storage));
    }else{
      const internal=text("OSS_INTERNAL");if(internal!=="true"&&internal!=="false")throw invalid();
      storage=Object.freeze({...common,provider,internal:internal==="true"});
      assertPrivateStorageIdentity(text("STORAGE_IDENTITY"),ossPrivateStorageIdentity(storage));
    }
    return {configuration:Object.freeze({databaseUrl,identity,storage}),issue:null};
  }catch{return {configuration:null,issue:Object.freeze({component,code:"CONFIGURATION_INVALID" as const})};}
}

export function loadDesignerOrderResourceConfiguration(environment:Readonly<Record<string,string|undefined>>):DesignerOrderResourceConfiguration {
  const result=inspectDesignerOrderResourceConfiguration(environment);
  if(!result.configuration)throw invalid();return result.configuration;
}

/** Deliberately returns only static component/code labels, never captured values. */
export function diagnoseDesignerOrderResourceConfiguration(environment:Readonly<Record<string,string|undefined>>) {
  const {issue}=inspectDesignerOrderResourceConfiguration(environment);
  return Object.freeze({valid:issue===null,issues:Object.freeze(issue?[issue]:[])});
}
