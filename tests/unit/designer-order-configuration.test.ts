// @vitest-environment node
import { describe,expect,it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inspectDesignerOrderOfflineConfiguration } from "../../server/candidates/designer-order-offline-check.ts";
import { loadDesignerOrderResourceConfiguration,captureDesignerOrderIdentityConfiguration } from "../../server/candidates/designer-order-configuration.ts";
import { privateStorageIdentity,ossPrivateStorageIdentity } from "../../server/context/ai-private-storage-identity.ts";
import { designerOrderHostProfileEnvironment } from "../fixtures/designer-order-host-profile.ts";

function environment():Record<string,string>{return {
  DESIGNER_ORDERS_DATABASE_URL:"postgresql://synthetic:synthetic@127.0.0.1:1/orders",
  DESIGNER_ORDERS_IDENTITY_DOMAIN:"consumer",DESIGNER_ORDERS_OIDC_ISSUER_URL:"https://identity.synthetic.invalid/consumer",
  DESIGNER_ORDERS_OIDC_AUDIENCE:"consumer-orders",DESIGNER_ORDERS_OIDC_JWKS_URL:"https://identity.synthetic.invalid/consumer/jwks",
  DESIGNER_ORDERS_STORAGE_PROVIDER:"s3",DESIGNER_ORDERS_S3_ENDPOINT:"https://private-storage.invalid",
  DESIGNER_ORDERS_S3_REGION:"us-east-1",DESIGNER_ORDERS_S3_BUCKET:"synthetic-ai-private",DESIGNER_ORDERS_S3_EXPECTED_OWNER:"123456789012",
  DESIGNER_ORDERS_S3_ACCESS_KEY_ID:"synthetic-access",DESIGNER_ORDERS_S3_SECRET_ACCESS_KEY:"synthetic-secret",DESIGNER_ORDERS_S3_TIMEOUT_MS:"5000",
  DESIGNER_ORDERS_STORAGE_IDENTITY:privateStorageIdentity({endpoint:"https://private-storage.invalid",region:"us-east-1",bucket:"synthetic-ai-private",expectedBucketOwner:"123456789012"}),
};}
describe("designer order explicit configuration",()=>{
  it("captures frozen S3 configuration without generic credential fallback",()=>{
    const env=environment(),config=loadDesignerOrderResourceConfiguration(env);env.DESIGNER_ORDERS_OIDC_AUDIENCE="changed";
    expect(config.identity.audience).toBe("consumer-orders");expect(Object.isFrozen(config.storage.credentials)).toBe(true);
    expect(config.storage.provider).toBe("s3");
    delete env.DESIGNER_ORDERS_DATABASE_URL;env.DATABASE_URL="postgresql://other:other@127.0.0.1/orders";
    expect(()=>loadDesignerOrderResourceConfiguration(env)).toThrow("设计订单运行条件未满足");
  });
  it.each([
    ["IDENTITY_DOMAIN","platform"],["OIDC_JWKS_URL","https://other.synthetic.invalid/jwks"],
    ["OIDC_JWKS_URL","https://identity.synthetic.invalid:8443/jwks"],["OIDC_JWKS_URL","http://identity.synthetic.invalid/jwks"],
    ["OIDC_ISSUER_URL","https://user:secret@identity.synthetic.invalid"],["OIDC_JWKS_URL","https://identity.synthetic.invalid/jwks?secret=x"],
    ["OIDC_AUDIENCE"," consumer-orders"],["DATABASE_URL","https://secret.invalid"],["STORAGE_PROVIDER",""],
    ["STORAGE_IDENTITY","s3-v1:"+"0".repeat(64)],["S3_TIMEOUT_MS","0"],["S3_TIMEOUT_MS","30001"],
    ["S3_TIMEOUT_MS","1e3"],["S3_SESSION_TOKEN",""],["OSS_BUCKET","mixed-provider"],
  ])("rejects invalid %s without exposing its value",(key,value)=>{
    try{loadDesignerOrderResourceConfiguration({...environment(),[`DESIGNER_ORDERS_${key}`]:value});throw Error("expected rejection");}
    catch(error){expect(error).toMatchObject({message:"设计订单运行条件未满足",code:"AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE",statusCode:503});}
  });
  it("parses explicit OSS configuration with no implicit S3 fallback",()=>{
    const env=environment();for(const key of Object.keys(env))if(key.startsWith("DESIGNER_ORDERS_S3_"))delete env[key];
    Object.assign(env,{DESIGNER_ORDERS_STORAGE_PROVIDER:"aliyun-oss",DESIGNER_ORDERS_OSS_REGION:"cn-shenzhen",DESIGNER_ORDERS_OSS_BUCKET:"synthetic-ai-private",DESIGNER_ORDERS_OSS_EXPECTED_OWNER:"1234567890123456",DESIGNER_ORDERS_OSS_INTERNAL:"true",DESIGNER_ORDERS_OSS_ACCESS_KEY_ID:"syntheticAccessKey",DESIGNER_ORDERS_OSS_SECRET_ACCESS_KEY:"syntheticSecretAccessKey",DESIGNER_ORDERS_OSS_TIMEOUT_MS:"5000",DESIGNER_ORDERS_STORAGE_IDENTITY:ossPrivateStorageIdentity({region:"cn-shenzhen",bucket:"synthetic-ai-private",expectedBucketOwner:"1234567890123456"})});
    expect(loadDesignerOrderResourceConfiguration(env).storage).toMatchObject({provider:"aliyun-oss",internal:true});
    env.DESIGNER_ORDERS_OSS_INTERNAL="TRUE";expect(()=>loadDesignerOrderResourceConfiguration(env)).toThrow();
  });
  it("preserves the exact issuer path and permits only same-origin HTTPS keys",()=>{
    expect(captureDesignerOrderIdentityConfiguration({issuer:"https://identity.synthetic.invalid/consumer/",audience:"consumer",jwksUrl:"https://identity.synthetic.invalid/keys"}).issuer).toBe("https://identity.synthetic.invalid/consumer/");
  });
  const enabled=():Record<string,string>=>({...environment(),CANDIDATE_DESIGNER_ORDERS_ENABLED:"local-acceptance-only",APP_RUNTIME_MODE:"staging",SKIP_LOCAL_ENV_FILE:"true",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false",APP_SCHEMA_VERSION:"0138_designer_order_intents"});
  it("keeps disabled inspection separate from validated configuration",()=>{
    expect(inspectDesignerOrderOfflineConfiguration({DESIGNER_ORDERS_DATABASE_URL:"invalid"})).toMatchObject({status:"disabled",configurationChecked:false,releaseReady:false,networkRequests:0,issues:[]});
    expect(inspectDesignerOrderOfflineConfiguration({...enabled(),APP_RUNTIME_MODE:"production"})).toMatchObject({status:"blocked",configurationChecked:false,issues:[{component:"activation",code:"CONFIGURATION_INVALID"}]});
  });
  it("never claims external acceptance even for valid configuration",()=>{
    const report=inspectDesignerOrderOfflineConfiguration(enabled());
    expect(report).toMatchObject({status:"configuration_valid",configurationChecked:true,releaseReady:false,networkRequests:0,listenersStarted:false,workersStarted:false});
    expect(report.externalChecks).toHaveLength(5);expect(report.externalChecks.every(check=>check.status==="not_checked")).toBe(true);
    const serialized=JSON.stringify(report);for(const value of ["synthetic-secret","synthetic-access","identity.synthetic.invalid","private-storage.invalid","postgresql:"])expect(serialized).not.toContain(value);
  });
  it.each([
    ["DATABASE_URL","secret-invalid-db","database"],["OIDC_AUDIENCE"," secret-audience","consumer_identity"],
    ["STORAGE_PROVIDER","secret-provider","storage_provider"],["S3_SECRET_ACCESS_KEY"," secret-key","storage_credentials"],
    ["S3_BUCKET","secret/invalid/bucket","storage_destination"],
  ])("reports static %s component labels without configuration values",(key,value,component)=>{
    const report=inspectDesignerOrderOfflineConfiguration({...enabled(),[`DESIGNER_ORDERS_${key}`]:value});
    expect(report).toMatchObject({status:"blocked",issues:[{component,code:"CONFIGURATION_INVALID"}]});expect(JSON.stringify(report)).not.toContain(value);
  });
  const cli=fileURLToPath(new URL("../../scripts/check-designer-order-configuration.mjs",import.meta.url));
  const hostEnvironment=()=>({...designerOrderHostProfileEnvironment(),...enabled(),AGENT_APP_STORAGE_IDENTITY:enabled().DESIGNER_ORDERS_STORAGE_IDENTITY});
  it("checks the selected host profile without treating it as deployment acceptance",()=>{
    expect(inspectDesignerOrderOfflineConfiguration(hostEnvironment())).toMatchObject({status:"configuration_valid",hostProfileStatus:"configuration_valid",releaseReady:false});
    expect(inspectDesignerOrderOfflineConfiguration(enabled()).hostProfileStatus).toBe("not_selected");
    expect(inspectDesignerOrderOfflineConfiguration({...enabled(),CANDIDATE_DESIGNER_ORDER_HOST_PROFILE:"disabled"}).hostProfileStatus).toBe("not_selected");
  });
  it.each([
    ["MANAGEMENT_ACCOUNTS_ENABLED","false"],["AI_INLINE_WORKER","true"],
    ["AGENT_APP_STORAGE_IDENTITY","s3-v1:"+"0".repeat(64)],
    ["CANDIDATE_DESIGNER_ORDERS_ENABLED","false"],["CANDIDATE_DESIGNER_ORDER_HOST_PROFILE","secret-invalid-profile"],
  ])("blocks CLI preflight for incompatible host field %s",(key,value)=>{
    const result=spawnSync(process.execPath,[cli,"--check-env"],{encoding:"utf8",env:{SystemRoot:process.env.SystemRoot,...hostEnvironment(),[key]:value}});
    expect(result.status).toBe(1);expect(result.stderr).toBe("");
    const report=JSON.parse(result.stdout);
    expect(report).toMatchObject({status:"blocked",hostProfileStatus:"blocked",releaseReady:false,networkRequests:0,workersStarted:false});
    expect(report.issues).toContainEqual({component:"host_profile",code:"CONFIGURATION_INVALID"});
    expect(result.stdout).not.toContain("secret-invalid-profile");expect(result.stdout).not.toContain("synthetic-secret");
  });
  it("runs the actual offline CLI against synthetic configuration without dependencies or sockets",()=>{
    const result=spawnSync(process.execPath,[cli,"--check-env"],{encoding:"utf8",env:{SystemRoot:process.env.SystemRoot,...enabled()}});
    expect(result.status).toBe(0);expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toMatchObject({status:"configuration_valid",releaseReady:false,networkRequests:0});
    expect(result.stdout).not.toContain("synthetic-secret");
  });
  it("returns a nonzero CLI exit for blocked configuration without logging secrets",()=>{
    const result=spawnSync(process.execPath,[cli,"--check-env"],{encoding:"utf8",env:{SystemRoot:process.env.SystemRoot,...enabled(),DESIGNER_ORDERS_DATABASE_URL:"secret-invalid"}});
    expect(result.status).toBe(1);expect(result.stderr).toBe("");expect(result.stdout).not.toContain("secret-invalid");expect(JSON.parse(result.stdout).status).toBe("blocked");
  });
  it("rejects unrecognized CLI arguments without echoing them",()=>{
    const result=spawnSync(process.execPath,[cli,"secret-argument"],{encoding:"utf8",env:{SystemRoot:process.env.SystemRoot}});
    expect(result.status).toBe(2);expect(result.stdout).toBe("");expect(result.stderr).not.toContain("secret-argument");
  });
});
