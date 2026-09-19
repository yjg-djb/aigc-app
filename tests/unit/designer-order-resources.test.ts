// @vitest-environment node
import type { IncomingMessage } from "node:http";
import { afterEach,describe,expect,it,vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createConfiguredDesignerOrderRuntime,createDesignerOrderResourceFactory,createDesignerOrderRuntimeFromEnvironment } from "../../server/candidates/designer-order-resources.ts";
import { agentAppResourceFixture } from "../fixtures/agent-app-resources.ts";
import { ossStorageFixture } from "../fixtures/oss-private-storage.ts";
import { ossPrivateStorageIdentity } from "../../server/context/ai-private-storage-identity.ts";

vi.mock("../../server/storage/postgres/database.ts",()=>({createPostgresDatabase:vi.fn()}));
const cleanup:(()=>void)[]=[];
afterEach(()=>{for(const close of cleanup.splice(0))close();vi.resetAllMocks();});
function setup(){
  const fixture=agentAppResourceFixture("postgresql://synthetic:synthetic@127.0.0.1:1/orders");cleanup.push(fixture.close);
  const destroy=vi.fn(),close=vi.fn(async()=>{});
  const database:Database={query:async()=>({rows:[],rowCount:0}),run:async work=>work(database),health:async()=>({configured:true,reachable:true,database:"synthetic",latencyMs:0}),close};
  vi.mocked(createPostgresDatabase).mockReturnValue(database);
  const configuration={databaseUrl:fixture.environment.DATABASE_URL!,identity:{issuer:fixture.environment.OIDC_ISSUER_URL!,audience:fixture.environment.OIDC_AUDIENCE!,jwksUrl:fixture.environment.OIDC_JWKS_URL!},storage:{...fixture.object.config,provider:"s3" as const}};
  const options={configuration,transports:{identity:fixture.transports.identity,storage:{...fixture.object.handler,destroy}}};
  const gate={schema:"0138_designer_order_intents" as const,storageIdentity:fixture.object.storage.storageIdentity!};
  return {fixture,destroy,close,database,configuration,options,gate};
}
const request=(token:string)=>({headers:{authorization:`Bearer ${token}`}} as IncomingMessage);
describe("designer order concrete resource factory",()=>{
  it("keeps disabled runtime inert even with invalid resource configuration",async()=>{
    const t=setup();t.configuration.databaseUrl="invalid";
    expect(await createConfiguredDesignerOrderRuntime({...t.options,environment:{}})).toBeNull();expect(createPostgresDatabase).not.toHaveBeenCalled();expect(t.fixture.object.calls).toHaveLength(0);
  });
  it("keeps the environment entry inert when disabled and rejects missing dedicated config before opening",async()=>{
    const t=setup();
    expect(await createDesignerOrderRuntimeFromEnvironment({environment:{DESIGNER_ORDERS_DATABASE_URL:"invalid"}})).toBeNull();
    await expect(createDesignerOrderRuntimeFromEnvironment({environment:{CANDIDATE_DESIGNER_ORDERS_ENABLED:"local-acceptance-only",APP_RUNTIME_MODE:"staging",SKIP_LOCAL_ENV_FILE:"true",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false",APP_SCHEMA_VERSION:t.gate.schema,DESIGNER_ORDERS_STORAGE_IDENTITY:t.gate.storageIdentity}})).rejects.toThrow("设计订单运行条件未满足");
    expect(createPostgresDatabase).not.toHaveBeenCalled();expect(t.fixture.object.calls).toHaveLength(0);
  });
  it("rejects cross-origin keys even through the explicit configuration factory",()=>{
    const t=setup();t.configuration.identity.jwksUrl="https://unrelated.invalid/jwks";
    expect(()=>createDesignerOrderResourceFactory(t.options)).toThrow("设计订单运行条件未满足");expect(createPostgresDatabase).not.toHaveBeenCalled();
  });
  it("captures configuration and verifies real signatures, issuer, audience and consumer role",async()=>{
    const t=setup(),factory=createDesignerOrderResourceFactory(t.options);
    t.configuration.identity.audience="changed";t.configuration.databaseUrl="invalid";
    const resources=await factory(t.gate);
    try{
      expect(resources.database).toBe(t.database);expect(Object.isFrozen(resources)).toBe(true);
      const id="11111111-1111-4111-8111-111111111111";
      expect(await resources.authenticate(request(t.fixture.token(id)))).toMatchObject({accountId:id,accountDomain:"consumer",role:"consumer"});
      for(const claims of [{iss:"https://other.invalid"},{aud:"other"},{exp:1}])await expect(resources.authenticate(request(t.fixture.token(id,claims)))).rejects.toMatchObject({statusCode:401});
      const signed=t.fixture.token(id).split(".");signed[2]="AAAA";
      await expect(resources.authenticate(request(signed.join(".")))).rejects.toMatchObject({statusCode:401});
      for(const role of ["admin","merchant"])await expect(resources.authenticate(request(t.fixture.token(id,{app_metadata:{role}})))).rejects.toMatchObject({statusCode:403});
    }finally{await resources.close();}
  });
  it("uses read-only privacy checks and closes captured resources once",async()=>{
    const t=setup(),resources=await createDesignerOrderResourceFactory(t.options)(t.gate);
    await resources.preflight(AbortSignal.timeout(5000));
    expect(t.fixture.object.calls.length).toBeGreaterThan(0);
    expect(t.fixture.object.calls.every(call=>["block","ownership","owner-challenge","policy","versioning"].includes(call.operation))).toBe(true);
    t.fixture.object.controls.public=true;
    await expect(resources.preflight(AbortSignal.timeout(5000))).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE"});
    await Promise.all([resources.close(),resources.close()]);expect(t.close).toHaveBeenCalledTimes(1);expect(t.destroy).toHaveBeenCalledTimes(1);
  });
  it("rejects invalid config and mismatched storage before opening database",async()=>{
    const t=setup();
    await expect(createDesignerOrderResourceFactory(t.options)({...t.gate,storageIdentity:"s3-v1:"+"0".repeat(64)})).rejects.toThrow("设计订单运行条件未满足");
    t.configuration.identity.jwksUrl="http://unsafe.invalid";expect(()=>createDesignerOrderResourceFactory(t.options)).toThrow("设计订单运行条件未满足");
    expect(createPostgresDatabase).not.toHaveBeenCalled();expect(t.fixture.object.calls).toHaveLength(0);
  });
  it("cleans storage when database construction fails and sanitizes cleanup errors",async()=>{
    const t=setup();vi.mocked(createPostgresDatabase).mockImplementation(()=>{throw Error("secret connection string");});t.destroy.mockImplementation(()=>{throw Error("secret cleanup");});
    await expect(createDesignerOrderResourceFactory(t.options)(t.gate)).rejects.toThrow("设计订单运行条件未满足");expect(t.destroy).toHaveBeenCalledTimes(1);
  });
  it("still closes storage once when database close rejects",async()=>{
    const t=setup(),resources=await createDesignerOrderResourceFactory(t.options)(t.gate);t.close.mockRejectedValue(Error("synthetic close failure"));
    await expect(resources.close()).rejects.toThrow("synthetic close failure");await expect(resources.close()).rejects.toThrow();
    expect(t.close).toHaveBeenCalledTimes(1);expect(t.destroy).toHaveBeenCalledTimes(1);
  });
  it("rejects missing signing keys and cancelled preflight",async()=>{
    const t=setup(),resources=await createDesignerOrderResourceFactory({...t.options,transports:{...t.options.transports,identity:async()=>Response.json({keys:[]})}})(t.gate);
    try{
      await expect(resources.preflight(AbortSignal.timeout(5000))).rejects.toThrow("设计订单运行条件未满足");
      await expect(resources.preflight(AbortSignal.abort())).rejects.toThrow();
    }finally{await resources.close();}
  });
  it("closes fully opened resources when runtime schema admission fails",async()=>{
    const t=setup();
    await expect(createConfiguredDesignerOrderRuntime({...t.options,environment:{CANDIDATE_DESIGNER_ORDERS_ENABLED:"local-acceptance-only",APP_RUNTIME_MODE:"staging",SKIP_LOCAL_ENV_FILE:"true",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false",APP_SCHEMA_VERSION:t.gate.schema,DESIGNER_ORDERS_STORAGE_IDENTITY:t.gate.storageIdentity}})).rejects.toThrow("设计订单运行条件未满足");
    expect(t.close).toHaveBeenCalledTimes(1);expect(t.destroy).toHaveBeenCalledTimes(1);
  });
  it("selects the native OSS adapter and rejects public policy without S3 fallback",async()=>{
    const t=setup(),oss=ossStorageFixture();
    const resources=await createDesignerOrderResourceFactory({...t.options,configuration:{...t.configuration,storage:oss.config},transports:{...t.options.transports,oss:oss.fetcher}})({...t.gate,storageIdentity:ossPrivateStorageIdentity(oss.config)});
    try{
      await resources.preflight(AbortSignal.timeout(5000));expect(oss.calls.length).toBeGreaterThan(0);
      expect(oss.calls.every(call=>call.method==="GET"&&call.key==="")).toBe(true);expect(t.fixture.object.calls).toHaveLength(0);
      oss.controls.public="true";await expect(resources.preflight(AbortSignal.timeout(5000))).rejects.toThrow("设计订单运行条件未满足");
    }finally{await resources.close();}
  });
});
