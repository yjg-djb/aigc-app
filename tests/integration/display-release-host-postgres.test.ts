// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { beforeAll,afterAll,describe,expect,it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { displayAccountErasureMigrations } from "../../server/candidates/display-account-erasure-migrations.ts";
import { DISPLAY_RELEASE_SCHEMA } from "../../server/candidates/designer-order-ledger.ts";
import { createDesignerOrderHostSchemaVerifier } from "../../server/candidates/designer-order-host-schema.ts";
import { selectDesignerOrderHostProfile } from "../../server/candidates/designer-order-host-profile.ts";
import { designerOrderHostProfileEnvironment } from "../fixtures/designer-order-host-profile.ts";
import { assertDisplayErasureCoverage } from "../../server/storage/postgres/account-display-erasure.ts";
import { installMessageCenterSchema,assertMessageCenterSchema } from "../../server/storage/postgres/message-center-schema.ts";
import { installExperiencePolicySchema,verifyExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime,experienceRuntimeInstalled } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { createAgentAppResourceFactory } from "../../server/candidates/agent-app-resources.ts";
import { loadAgentAppResourceConfiguration } from "../../server/candidates/agent-app-resource-configuration.ts";
import { loadAgentAppHostConfiguration } from "../../server/candidates/agent-app-configuration.ts";
import { agentAppResourceFixture } from "../fixtures/agent-app-resources.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { ossStorageFixture,ossStorageEnvironment } from "../fixtures/oss-private-storage.ts";
import { ossPrivateStorageIdentity } from "../../server/context/ai-private-storage-identity.ts";
import { safetyEnvironment } from "../fixtures/agent-safety-review.ts";

const url=process.env.TRY_ON_TEST_DATABASE_URL;
if(url!==undefined&&url!=="postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app")throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");
const displayEnvironment=()=>({...designerOrderHostProfileEnvironment(),CANDIDATE_DESIGNER_ORDER_HOST_PROFILE:"display-products-0148",
  APP_SCHEMA_VERSION:DISPLAY_RELEASE_SCHEMA,DISPLAY_PRODUCTS_ENABLED:"true",VEHICLE_DISPLAY_ENABLED:"true",CREATIVE_MATERIALS_ENABLED:"true"});

describe("display release profile",()=>{
  it("requires explicit schema, feature flags and preserves the staging traffic gate",()=>{
    expect(selectDesignerOrderHostProfile(displayEnvironment())?.schema).toBe(DISPLAY_RELEASE_SCHEMA);
    for(const change of [{APP_SCHEMA_VERSION:"0138_designer_order_intents"},{DISPLAY_PRODUCTS_ENABLED:"false"},
      {VEHICLE_DISPLAY_ENABLED:"false"},{CREATIVE_MATERIALS_ENABLED:"false"},{AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"true"}])
      expect(()=>selectDesignerOrderHostProfile({...displayEnvironment(),...change})).toThrow();
    expect(()=>selectDesignerOrderHostProfile({...designerOrderHostProfileEnvironment(),DISPLAY_PRODUCTS_ENABLED:"true"})).toThrow();
  });
});

describe.skipIf(!url).sequential("actual 0138 to display release assembly",()=>{
  const name=`display_host_${randomUUID().replaceAll("-","")}`;
  let admin:ReturnType<typeof createPostgresDatabase>,db:ReturnType<typeof createPostgresDatabase>,target:URL;
  beforeAll(async()=>{
    admin=createPostgresDatabase({connectionString:url!});await admin.query(`create database ${name}`);
    target=new URL(url!);target.pathname=`/${name}`;db=createPostgresDatabase({connectionString:target.href});
    for(const f of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"])
      await db.query((await readFile(`ido-ai-engine/backend/migrations/${f}`,"utf8")).replaceAll("\r\n","\n"));
    await applyPostgresMigrations(db,designerOrderIntentsMigrations);await installDesignerGenerationSchema(db);await installCreativeMaterialSchema(db);
  },60000);
  afterAll(async()=>{await db?.close();if(admin){await admin.query(`drop database if exists ${name}`);await admin.query("drop role if exists ido_display_source_eraser_v1");await admin.close();}});
  it("rejects the new profile before migration and the old profile afterwards",async()=>{
    const old=createDesignerOrderHostSchemaVerifier({environment:designerOrderHostProfileEnvironment(),database:db})!;
    const next=createDesignerOrderHostSchemaVerifier({environment:displayEnvironment(),database:db})!;
    await old.verify();await expect(next.verify()).rejects.toThrow();
    expect(await assertDisplayErasureCoverage(db)).toBe(false);
    const result=await applyPostgresMigrations(db,displayAccountErasureMigrations);
    expect(result.applied).toHaveLength(9);expect(result.applied.at(-1)).toBe(DISPLAY_RELEASE_SCHEMA);
    await next.verify();await expect(old.verify()).rejects.toThrow();
    expect(await assertDisplayErasureCoverage(db)).toBe(true);
  });
  it("checks the exact migration digest again after startup",async()=>{
    const verifier=createDesignerOrderHostSchemaVerifier({environment:displayEnvironment(),database:db})!;
    const original=displayAccountErasureMigrations.at(-1)!;
    await db.query("update app_schema_migrations set checksum=$1 where id=$2",["0".repeat(64),original.id]);
    try{await expect(verifier.verify()).rejects.toThrow();await expect(assertDisplayErasureCoverage(db)).rejects.toThrow();}
    finally{await db.query("update app_schema_migrations set checksum=$1 where id=$2",[original.checksum,original.id]);}
    await verifier.verify();
  });
  it("installs message and configurable allowance schemas alongside the exact display ledger",async()=>{
    await installMessageCenterSchema(db);await assertMessageCenterSchema(db);
    await installExperiencePolicySchema(db);await installExperienceRuntime(db);
    await verifyExperiencePolicySchema(db);expect(await experienceRuntimeInstalled(db)).toBe(true);
    await createDesignerOrderHostSchemaVerifier({environment:displayEnvironment(),database:db})!.verify();
    expect((await db.query("select count(*)::integer n from ai_experience_policy.releases")).rows[0]?.n).toBe(0);
  });
  it("constructs actual wearable, vehicle, library and media services through the deployment factory",async()=>{
    const fixture=agentAppResourceFixture(target.href),oss=ossStorageFixture(),storageIdentity=ossPrivateStorageIdentity(oss.config);
    const environment={...Object.fromEntries(Object.entries(fixture.environment).filter(([k])=>!k.startsWith("AGENT_APP_S3_"))),
      ...ossStorageEnvironment(oss.config),...safetyEnvironment(),...displayEnvironment(),
      DESIGNER_ORDERS_STORAGE_IDENTITY:storageIdentity,AGENT_APP_STORAGE_IDENTITY:storageIdentity,
      AGENT_APP_MEDIA_MODE:"private-gateway",AGENT_APP_MEDIA_ORIGIN:"https://media.synthetic.invalid",AGENT_APP_MEDIA_TTL_MS:"300000",
      AGENT_APP_TRY_ON_CATALOG_ORIGINS:'["https://media.synthetic.invalid"]',
      AGENT_APP_DESIGNER_GENERATION_ENABLED:"true",AGENT_APP_DESIGNER_API_KEY:"synthetic-only",AGENT_APP_DESIGNER_MODEL:"synthetic-text",
      AGENT_APP_DESIGNER_ALLOWANCE_ID:"synthetic-ten",AGENT_APP_DESIGNER_MAX_CALLS:"10",AGENT_APP_DESIGNER_DAILY_USER_LIMIT:"10",
      AGENT_APP_DESIGNER_ALLOWANCE_EXPIRES_AT:"2099-01-01T00:00:00Z"};
    const input=loadAgentAppResourceConfiguration(environment);
    const policy={provider:"synthetic",model:"synthetic",credits:1,priceVersion:"test-v1",dispatchTtlSeconds:300,undeliveredPolicy:"hold_for_review_v1" as const};
    const host=loadAgentAppHostConfiguration({...agentAppHostEnvironment({creative:{...policy,scopeHash:input.creative.scopeHash},display:{...policy,scopeHash:input.display.scopeHash}}),
      ...environment,CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED:"local-acceptance-only",AGENT_APP_WORKER_STALE_MS:"120000"});
    let resources:Awaited<ReturnType<ReturnType<typeof createAgentAppResourceFactory>>>|undefined;const agentCalls:string[]=[];
    try{
      resources=await createAgentAppResourceFactory({environment,services:{},transports:{...fixture.transports,oss:oss.fetcher,
        agent:async(url:string|URL|Request)=>{agentCalls.push(String(url));throw Error("UNEXPECTED_MODEL_CALL");}}})(host);
      expect(resources.wearable?.preparation.prepare).toBeTypeOf("function");expect(resources.vehicleProduct?.preparation.prepare).toBeTypeOf("function");
      expect(resources.wearable?.grants.readGrant).toBeTypeOf("function");expect(resources.vehicleProduct?.grants.readGrant).toBeTypeOf("function");
      const user=randomUUID();await db.query("insert into profiles(id,display_name) values($1,'Synthetic host')",[user]);
      expect(await resources.wearable!.sources.list(user,"favorite")).toEqual({items:[],nextAfter:null});
      expect(await resources.tryOn!.sources.list(user,"cart")).toEqual({items:[],nextAfter:null});
      expect((await resources.vehicleCatalog!.platform(user)).title).toBe("纯电轿跑");
      await expect(resources.preflight(new AbortController().signal)).rejects.toThrow();
      // 2026-11-08: wearable/vehicle capability is checked per submission, never as a host start condition
      // (the Agent's Ark policy v3 reports both unavailable and kept the whole 0148 stack down).
      expect(agentCalls).toEqual([]);
    }finally{await resources?.close();fixture.close();}
  });
});
