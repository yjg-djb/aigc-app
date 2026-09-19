// @vitest-environment node
import { describe,expect,it } from "vitest";
import { loadDesignerOrderResourceConfiguration,captureDesignerOrderIdentityConfiguration } from "../../server/candidates/designer-order-configuration.ts";
import { privateStorageIdentity,ossPrivateStorageIdentity } from "../../server/context/ai-private-storage-identity.ts";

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
});
