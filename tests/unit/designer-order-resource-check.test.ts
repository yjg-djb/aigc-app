// @vitest-environment node
import { afterEach,describe,expect,it,vi } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { privateStorageIdentity } from "../../server/context/ai-private-storage-identity.ts";
import { designerPurchaseSchemaNotChecked } from "../../server/candidates/designer-purchase-schema-check.ts";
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
function runtime(){const result={inspectPurchaseSchema:vi.fn(async()=>designerPurchaseSchemaNotChecked()),createMerchantDeliveryRoute:vi.fn(merchantRouteForbidden),routes:[],readiness:vi.fn(async()=>({ready:true as const,status:"admission_checks_passed" as const,privateObjectRead:"not_probed" as const})),close:vi.fn(async()=>{})};vi.mocked(createDesignerOrderRuntimeFromEnvironment).mockResolvedValue(result);return result;}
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
    expect(opened.inspectPurchaseSchema).not.toHaveBeenCalled();expect(report).not.toHaveProperty("purchaseCapabilities");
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
    const close=vi.fn(async()=>{});vi.mocked(createDesignerOrderRuntimeFromEnvironment).mockResolvedValue({inspectPurchaseSchema:vi.fn(async()=>designerPurchaseSchemaNotChecked()),createMerchantDeliveryRoute:merchantRouteForbidden,routes:[],readiness:async()=>({ready:false,status:"unavailable",privateObjectRead:"not_probed"}),close});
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
  it("keeps explicitly requested purchase checks unattempted for disabled or invalid configuration",async()=>{
    for(const env of [{},{...environment(),DESIGNER_ORDERS_DATABASE_URL:"invalid"}]){
      const report=await inspectDesignerOrderResources({environment:env,purchaseCapabilities:true});
      expect(report.purchaseCapabilities).toEqual(designerPurchaseSchemaNotChecked());
      expect(report.probeAttempted).toBe(false);
    }
    expect(createDesignerOrderRuntimeFromEnvironment).not.toHaveBeenCalled();
  });
  it("blocks an explicit purchase probe when base admission passes but an extension cannot be verified",async()=>{
    const opened=runtime(),report=await inspectDesignerOrderResources({environment:environment(),purchaseCapabilities:true});
    expect(report).toMatchObject({status:"blocked",cleanup:"closed",releaseReady:false,purchaseCapabilities:{ready:false,businessFlowsTested:false},issues:[{component:"purchase_schema",code:"PURCHASE_SCHEMA_NOT_CONFIRMED"}]});
    expect(report.checks.filter(check=>check.status==="passed")).toHaveLength(3);
    expect(opened.inspectPurchaseSchema).toHaveBeenCalledTimes(1);expect(opened.close).toHaveBeenCalledTimes(1);
    expect(opened.createMerchantDeliveryRoute).not.toHaveBeenCalled();
  });
  it("reports successful schema observation separately from release and business acceptance",async()=>{
    const opened=runtime(),schema=designerPurchaseSchemaNotChecked();
    opened.inspectPurchaseSchema.mockResolvedValue({...schema,ready:true,checks:schema.checks.map(check=>({...check,status:"verified",code:"SCHEMA_VERIFIED"}))});
    const report=await inspectDesignerOrderResources({environment:environment(),purchaseCapabilities:true});
    expect(report).toMatchObject({status:"resource_checks_passed",cleanup:"closed",releaseReady:false,purchaseCapabilities:{ready:true,releaseReady:false,businessFlowsTested:false}});
    expect(opened.close).toHaveBeenCalledTimes(1);
  });
  it("sanitizes a failed purchase diagnostic and still closes its resources",async()=>{
    const opened=runtime();opened.inspectPurchaseSchema.mockRejectedValue(Error("secret database or storage URL"));
    const report=await inspectDesignerOrderResources({environment:environment(),purchaseCapabilities:true});
    expect(report).toMatchObject({status:"blocked",cleanup:"closed",issues:[{component:"purchase_schema",code:"PURCHASE_SCHEMA_CHECK_FAILED"}]});
    expect(opened.close).toHaveBeenCalledTimes(1);expect(JSON.stringify(report)).not.toContain("secret");
  });
  it("does not run purchase checks after admission is lost",async()=>{
    const opened=runtime();opened.readiness.mockRejectedValue(Error("secret lost admission"));
    const report=await inspectDesignerOrderResources({environment:environment(),purchaseCapabilities:true});
    expect(report).toMatchObject({status:"blocked",cleanup:"closed",purchaseCapabilities:{ready:false}});
    expect(opened.inspectPurchaseSchema).not.toHaveBeenCalled();expect(opened.close).toHaveBeenCalledTimes(1);
  });
  it("does not turn a fully verified schema into success if resource cleanup fails",async()=>{
    const opened=runtime(),schema=designerPurchaseSchemaNotChecked();
    opened.inspectPurchaseSchema.mockResolvedValue({...schema,ready:true,checks:schema.checks.map(check=>({...check,status:"verified",code:"SCHEMA_VERIFIED"}))});
    opened.close.mockRejectedValue(Error("secret close"));
    const report=await inspectDesignerOrderResources({environment:environment(),purchaseCapabilities:true});
    expect(report).toMatchObject({status:"blocked",cleanup:"failed",purchaseCapabilities:{ready:true},issues:[{component:"resource_cleanup",code:"RESOURCE_CLOSE_FAILED"}]});
    expect(JSON.stringify(report)).not.toContain("secret");
  });
  it("accepts the explicit CLI purchase flag while keeping disabled operation inert",()=>{
    const cli=fileURLToPath(new URL("../../scripts/check-designer-order-resources.mjs",import.meta.url));
    for(const args of [["--probe-resources","--purchase-capabilities"],["--purchase-capabilities","--probe-resources"]]){
      const result=spawnSync(process.execPath,[cli,...args],{encoding:"utf8",env:{SystemRoot:process.env.SystemRoot}});
      expect(result.status).toBe(0);expect(result.stderr).toBe("");
      expect(JSON.parse(result.stdout)).toMatchObject({status:"disabled",probeAttempted:false,purchaseCapabilities:{ready:false,checks:expect.arrayContaining([expect.objectContaining({status:"not_checked"})])}});
    }
  });
  it.each([["--purchase-capabilities"],["--probe-resources","--probe-resources"],["--probe-resources","--purchase-capabilities","--purchase-capabilities"],["--probe-resources","secret-unknown"]])("rejects incomplete, duplicate and unknown CLI flags: %j",(...args)=>{
    const cli=fileURLToPath(new URL("../../scripts/check-designer-order-resources.mjs",import.meta.url));
    const result=spawnSync(process.execPath,[cli,...args],{encoding:"utf8",env:{SystemRoot:process.env.SystemRoot}});
    expect(result.status).toBe(2);expect(result.stdout).toBe("");expect(result.stderr).not.toContain("secret");
  });

});
