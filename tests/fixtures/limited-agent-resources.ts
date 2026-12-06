import { readFile } from "node:fs/promises";
import { expect } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createAgentAppResourceFactory } from "../../server/candidates/agent-app-resources.ts";
import { loadAgentAppResourceConfiguration } from "../../server/candidates/agent-app-resource-configuration.ts";
import { loadAgentAppHostConfiguration } from "../../server/candidates/agent-app-configuration.ts";
import { AI_EXPERIENCE_RELEASE_SCHEMA } from "../../server/candidates/designer-order-ledger.ts";
import { ossPrivateStorageIdentity } from "../../server/context/ai-private-storage-identity.ts";
import { verifyDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { verifyCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { assertDisplayErasureCoverage } from "../../server/storage/postgres/account-display-erasure.ts";
import { verifyOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { createPostgresAgentAppDraftRepository } from "../../server/storage/postgres/agent-app-draft-repository.ts";
import { agentAppResourceFixture } from "./agent-app-resources.ts";
import { ossStorageFixture,ossStorageEnvironment } from "./oss-private-storage.ts";
import { safetyEnvironment } from "./agent-safety-review.ts";
import { designerOrderHostProfileEnvironment } from "./designer-order-host-profile.ts";
import { agentAppHostEnvironment } from "./agent-app-host.ts";

export async function checkRestrictedAgentResources(owner:Database,web:Database,worker:Database,url:string,name:string,webRole:string,workerRole:string,identityRole:string,user:string,issuer:string,release:string) {
  const source=new URL(url);
  if(source.hostname!=="127.0.0.1"||source.pathname!=="/"+name||source.username!==webRole||![name,webRole,workerRole,identityRole].every(x=>/^[a-z_][a-z0-9_]+$/.test(x)))throw Error("Expected isolated local roles");
  await expect(verifyDesignerGenerationSchema(web)).rejects.toMatchObject({code:"42501"});
  await expect(verifyCreativeMaterialSchema(web)).rejects.toMatchObject({code:"42501"});
  const file=await readFile("ops/consumer-web-runtime-20261206/install-agent-readiness-metadata.sql","utf8");
  await owner.query(file.replaceAll("\r\n","\n").replace(/^\\set ON_ERROR_STOP on\n/,"").replaceAll("\\gset",";")
    .replaceAll(":'expected_db'","'"+name+"'").replaceAll(":'runtime_role'","'"+webRole+"'").replaceAll(':"runtime_role"','"'+webRole+'"'));
  await verifyDesignerGenerationSchema(web);await verifyCreativeMaterialSchema(web);await verifyOutputReviewSchema(web);
  expect(await assertDisplayErasureCoverage(web,"isolated-web")).toBe(true);
  await expect(assertDisplayErasureCoverage(web,"executor")).rejects.toThrow("ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED");
  await worker.query("select account_deletion_runtime.report_health($1,$2,true)",[release,issuer]);
  const fixture=agentAppResourceFixture(url,issuer),oss=ossStorageFixture(),storageIdentity=ossPrivateStorageIdentity(oss.config);
  const environment={
    ...Object.fromEntries(Object.entries(fixture.environment).filter(([key])=>!key.startsWith("AGENT_APP_S3_"))),
    ...ossStorageEnvironment(oss.config),...safetyEnvironment(),...designerOrderHostProfileEnvironment(),
    APP_SCHEMA_VERSION:AI_EXPERIENCE_RELEASE_SCHEMA,CANDIDATE_DESIGNER_ORDER_HOST_PROFILE:"display-products-0149",
    DISPLAY_PRODUCTS_ENABLED:"true",CREATIVE_MATERIALS_ENABLED:"true",VEHICLE_DISPLAY_ENABLED:"true",
    AGENT_APP_STORAGE_IDENTITY:storageIdentity,DESIGNER_ORDERS_STORAGE_IDENTITY:storageIdentity,
    AGENT_APP_MEDIA_MODE:"private-gateway",AGENT_APP_MEDIA_ORIGIN:"https://media.synthetic.invalid",AGENT_APP_MEDIA_TTL_MS:"300000",
    AGENT_APP_TRY_ON_CATALOG_ORIGINS:'["https://media.synthetic.invalid"]',
    AGENT_APP_DESIGNER_GENERATION_ENABLED:"true",AGENT_APP_DESIGNER_GENERATION_FLOW_ENABLED:"true",AGENT_APP_DESIGNER_API_KEY:"synthetic-only",AGENT_APP_DESIGNER_MODEL:"synthetic-text",
    AGENT_APP_DESIGNER_ALLOWANCE_ID:"synthetic-ten",AGENT_APP_DESIGNER_MAX_CALLS:"10",AGENT_APP_DESIGNER_DAILY_USER_LIMIT:"10",AGENT_APP_DESIGNER_ALLOWANCE_EXPIRES_AT:"2099-01-01T00:00:00Z",
    ACCOUNT_DELETION_MODE:"external",ACCOUNT_DELETION_DATABASE_NAME:name,ACCOUNT_DELETION_WEB_ROLE:webRole,ACCOUNT_DELETION_WORKER_ROLE:workerRole,
    ACCOUNT_DELETION_IDENTITY_ROLE:identityRole,ACCOUNT_DELETION_REMOVAL_CLIENT_ID:"fixture",APP_RELEASE_SHA:release,
    NATIVE_IDENTITY_WEB_SOCKET:"/run/fixture/web.sock",NATIVE_IDENTITY_WEB_TOKEN_FILE:"/run/fixture/web-token"
  };
  const input=loadAgentAppResourceConfiguration(environment);
  const policy={provider:"synthetic",model:"synthetic",credits:1,priceVersion:"test-v1",dispatchTtlSeconds:300,undeliveredPolicy:"hold_for_review_v1" as const};
  const policies={creative:{...policy,scopeHash:input.creative.scopeHash},display:{...policy,scopeHash:input.display.scopeHash}};
  const host=loadAgentAppHostConfiguration({...agentAppHostEnvironment(policies),...environment,CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED:"local-acceptance-only",AGENT_APP_WORKER_STALE_MS:"120000"});
  let resources:Awaited<ReturnType<ReturnType<typeof createAgentAppResourceFactory>>>|undefined,submitted=false;
  try {
    resources=await createAgentAppResourceFactory({environment,services:{},transports:{...fixture.transports,oss:oss.fetcher,agent:async()=>{submitted=true;throw Error("Unexpected model call");}}})(host);
    expect(resources.designerReferences).toBeDefined();expect(resources.vehicleProduct).toBeDefined();expect(resources.wearable).toBeDefined();
    expect((await resources.vehicleCatalog!.platform(user)).title).toBe("纯电轿跑");
    await expect(createPostgresAgentAppTaskRepository(web).claim("creative",input.creative.scopeHash,"fixture-lease",60)).rejects.toMatchObject({code:"42501"});
    await expect(createPostgresAgentAppDraftRepository(web).prune()).rejects.toMatchObject({code:"42501"});
    await expect(resources.materials!.prune()).rejects.toMatchObject({code:"42501"});
    await expect(resources.materials!.listIp(user)).rejects.toMatchObject({code:"42501"});
    expect(submitted).toBe(false);
  } finally {await resources?.close();fixture.close();}
}

