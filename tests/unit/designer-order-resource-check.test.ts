// @vitest-environment node
import { afterEach,describe,expect,it,vi } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { privateStorageIdentity } from "../../server/context/ai-private-storage-identity.ts";
import { inspectDesignerOrderResources } from "../../server/candidates/designer-order-resource-check.ts";
import { createDesignerOrderRuntimeFromEnvironment } from "../../server/candidates/designer-order-resources.ts";
vi.mock("../../server/candidates/designer-order-resources.ts",()=>({createDesignerOrderRuntimeFromEnvironment:vi.fn()}));
afterEach(()=>vi.resetAllMocks());
function environment(){return {
  CANDIDATE_DESIGNER_ORDERS_ENABLED:"local-acceptance-only",APP_RUNTIME_MODE:"staging",SKIP_LOCAL_ENV_FILE:"true",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false",APP_SCHEMA_VERSION:"0138_designer_order_intents",
  DESIGNER_ORDERS_DATABASE_URL:"postgresql://synthetic:synthetic@127.0.0.1:1/orders",DESIGNER_ORDERS_IDENTITY_DOMAIN:"consumer",
  DESIGNER_ORDERS_OIDC_ISSUER_URL:"https://identity.synthetic.invalid",DESIGNER_ORDERS_OIDC_AUDIENCE:"consumer",DESIGNER_ORDERS_OIDC_JWKS_URL:"https://identity.synthetic.invalid/jwks",
  DESIGNER_ORDERS_STORAGE_PROVIDER:"s3",DESIGNER_ORDERS_S3_ENDPOINT:"https://private-storage.invalid",DESIGNER_ORDERS_S3_REGION:"us-east-1",DESIGNER_ORDERS_S3_BUCKET:"synthetic-ai-private",DESIGNER_ORDERS_S3_EXPECTED_OWNER:"123456789012",
  DESIGNER_ORDERS_S3_ACCESS_KEY_ID:"synthetic-access",DESIGNER_ORDERS_S3_SECRET_ACCESS_KEY:"synthetic-secret",DESIGNER_ORDERS_S3_TIMEOUT_MS:"5000",
  DESIGNER_ORDERS_STORAGE_IDENTITY:privateStorageIdentity({endpoint:"https://private-storage.invalid",region:"us-east-1",bucket:"synthetic-ai-private",expectedBucketOwner:"123456789012"}),
};}
const merchantRouteForbidden=()=>{throw Error("READ_ONLY_PROBE_MUST_NOT_CREATE_MERCHANT_ROUTE");};
function runtime(){const result={createMerchantDeliveryRoute:vi.fn(merchantRouteForbidden),routes:[],readiness:vi.fn(async()=>({ready:true as const,status:"admission_checks_passed" as const,privateObjectRead:"not_probed" as const})),close:vi.fn(async()=>{})};vi.mocked(createDesignerOrderRuntimeFromEnvironment).mockResolvedValue(result);return result;}
describe("read-only designer order resource check",()=>{
  it("does not open resources when disabled or offline configuration is blocked",async()=>{
    expect(await inspectDesignerOrderResources({environment:{}})).toMatchObject({status:"disabled",probeAttempted:false,cleanup:"not_opened"});
    expect(await inspectDesignerOrderResources({environment:{...environment(),DESIGNER_ORDERS_DATABASE_URL:"secret-invalid"}})).toMatchObject({status:"blocked",probeAttempted:false,cleanup:"not_opened"});
    expect(createDesignerOrderRuntimeFromEnvironment).not.toHaveBeenCalled();
  });
  it("reports observed checks only and closes resources without accessing routes",async()=>{
    const opened=runtime(),report=await inspectDesignerOrderResources({environment:environment()});
    expect(report).toMatchObject({status:"resource_checks_passed",probeAttempted:true,cleanup:"closed",releaseReady:false,listenersStarted:false,workersStarted:false});
    expect(report.checks.filter(check=>check.status==="passed")).toHaveLength(3);expect(report.checks.filter(check=>check.status==="not_checked")).toHaveLength(4);
    expect(opened.readiness).toHaveBeenCalledTimes(1);expect(opened.close).toHaveBeenCalledTimes(1);
    expect(opened.createMerchantDeliveryRoute).not.toHaveBeenCalled();
    expect(JSON.stringify(report)).not.toMatch(/synthetic|postgresql|https/);
  });
  it("does not claim successful cleanup or leak errors when startup fails",async()=>{
    vi.mocked(createDesignerOrderRuntimeFromEnvironment).mockRejectedValue(Error("secret startup URL"));
    const report=await inspectDesignerOrderResources({environment:environment()});
    expect(report).toMatchObject({status:"blocked",cleanup:"runtime_owned"});expect(report.checks.some(check=>check.status==="passed")).toBe(false);expect(JSON.stringify(report)).not.toContain("secret");
  });
  it("closes resources even when the readiness operation throws",async()=>{
    const opened=runtime();opened.readiness.mockRejectedValue(Error("secret readiness"));
    const report=await inspectDesignerOrderResources({environment:environment()});expect(report).toMatchObject({status:"blocked",cleanup:"closed"});expect(opened.close).toHaveBeenCalledTimes(1);expect(JSON.stringify(report)).not.toContain("secret");
  });
  it("treats an unavailable readiness result as blocked and still closes",async()=>{
    const close=vi.fn(async()=>{});vi.mocked(createDesignerOrderRuntimeFromEnvironment).mockResolvedValue({createMerchantDeliveryRoute:merchantRouteForbidden,routes:[],readiness:async()=>({ready:false,status:"unavailable",privateObjectRead:"not_probed"}),close});
    expect(await inspectDesignerOrderResources({environment:environment()})).toMatchObject({status:"blocked",cleanup:"closed"});expect(close).toHaveBeenCalledTimes(1);
  });
  it("keeps a cleanup failure blocked even if admission passed",async()=>{
    const opened=runtime();opened.close.mockRejectedValue(Error("secret cleanup"));
    const report=await inspectDesignerOrderResources({environment:environment()});expect(report).toMatchObject({status:"blocked",cleanup:"failed",issues:[{component:"resource_cleanup",code:"RESOURCE_CLOSE_FAILED"}]});expect(JSON.stringify(report)).not.toContain("secret");
  });
  it("runs the actual CLI disabled path without importing SDKs or accepting implicit probe arguments",()=>{
    const cli=fileURLToPath(new URL("../../scripts/check-designer-order-resources.mjs",import.meta.url)),env={SystemRoot:process.env.SystemRoot};
    const disabled=spawnSync(process.execPath,[cli,"--probe-resources"],{encoding:"utf8",env});
    expect(disabled.status).toBe(0);expect(JSON.parse(disabled.stdout)).toMatchObject({status:"disabled",probeAttempted:false});
    const invalid=spawnSync(process.execPath,[cli,"secret-argument"],{encoding:"utf8",env});expect(invalid.status).toBe(2);expect(invalid.stdout).toBe("");expect(invalid.stderr).not.toContain("secret");
  });
});
