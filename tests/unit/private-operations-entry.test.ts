import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { startPrivateOperationsCandidate } from "../../server/candidates/private-operations-entry.mjs";
import { validatePrivateOperationsCandidateEnvironment } from "../../server/candidates/private-operations-configuration.mjs";

const schema="0102_ai_private_storage_identity_candidate", scope="c".repeat(64);
const environment={APP_RUNTIME_MODE:"staging",SKIP_LOCAL_ENV_FILE:"true",CANDIDATE_PRIVATE_OPERATIONS_ENABLED:"local-acceptance-only",
  CANDIDATE_PRIVATE_OPERATIONS_SCOPE:scope,APP_SCHEMA_VERSION:schema,AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false",AI_ENGINE_ENABLED:"false",
  AI_INLINE_WORKER:"false",OBSERVABILITY_INLINE_WORKER:"false",PAYMENT_QUERY_INLINE_WORKER:"false",REFUND_COMMAND_INLINE_WORKER:"false",
  DATABASE_URL:"postgresql://candidate:synthetic_only@app-db:5432/candidate",OIDC_ISSUER_URL:"https://127.0.0.1:8443/realms/candidate",
  OIDC_AUDIENCE:"ido-app-api",OIDC_JWKS_URL:"http://identity:8080/realms/candidate/protocol/openid-connect/certs"};
const metadata=JSON.parse(readFileSync("ops/mobile-candidate/private-operations-bootstrap.json","utf8"));
const patch=readFileSync("ops/mobile-candidate/private-operations-bootstrap.patch","utf8");
const hash=(text:string)=>createHash("sha256").update(text).digest("hex");
function sources(){
  let started=false,before="",after="",hunks=0;
  for(const line of patch.split("\n")){
    if(line.startsWith("@@ ")){started=true;hunks++;continue;}
    if(!started||!line)continue;
    if(line[0]===" "){before+=line.slice(1)+"\n";after+=line.slice(1)+"\n";}
    else if(line[0]==="-")before+=line.slice(1)+"\n";
    else if(line[0]==="+")after+=line.slice(1)+"\n";
    else throw Error("PATCH_FORMAT_INVALID");
  }
  if(hunks!==1)throw Error("FULL_CONTEXT_PATCH_REQUIRED");
  return{before,after};
}
function stubEnvironment(){for(const[key,value]of Object.entries(environment))vi.stubEnv(key,value);}
afterEach(()=>vi.unstubAllEnvs());

function bootstrapHarness(candidate=false){
  const baseMigrations=[{id:"0093_ai_generation_job_state_authority"}],privateMigrations=[...baseMigrations,{id:schema}];
  const db={query:vi.fn()},close=vi.fn(async()=>{}),server={marker:"owned-api-server"};
  const live={...environment,APP_SCHEMA_VERSION:candidate?schema:baseMigrations[0]!.id,once:vi.fn(),exitCode:0};
  let options:Record<string,unknown>={};
  const lifecycle={server,start:vi.fn(async()=>{}),shutdown:vi.fn(async()=>{await(options.closeResources as()=>Promise<void>)();})};
  const privateHandle=vi.fn(async()=>false),baseHandle=vi.fn(async()=>{});
  const dependencies:Record<string,unknown>={
    postgresRuntime:{database:db,close,health:vi.fn(async()=>({reachable:true}))},postgresSchemaMigrations:baseMigrations,
    privateOperationsRuntimeMigrations:privateMigrations,validatePrivateOperationsCandidateEnvironment,
    PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT:{...live},process:{env:live,once:vi.fn(),exitCode:0},
    initializePostgresSchemaGate:vi.fn(async()=>({current:[candidate?schema:baseMigrations[0]!.id]})),
    readPostgresSchemaGate:vi.fn(async()=>({databaseSchemaVersion:candidate?schema:baseMigrations[0]!.id,compatible:true,status:"ready"})),
    createPrivateOperationsRuntime:vi.fn(async()=>({handle:privateHandle})),identityProvider:{kind:"real-host-provider"},
    authenticateIdentity:vi.fn(),readJsonBody:vi.fn(),send:vi.fn(),sendError:vi.fn(),initializeRequestContext:vi.fn(),
    createApiServer:vi.fn((input:Record<string,unknown>)=>{options=input;return lifecycle;}),
    APP_SCHEMA_VERSION:live.APP_SCHEMA_VERSION,APP_RUNTIME_MODE:"staging",APP_RELEASE_SHA:"a".repeat(40),AI_REAL_USER_TRAFFIC_ALLOWED:false,
    PORT:8787,HOST:"127.0.0.1",TRUST_PROXY_HOPS:0,API_RATE_LIMIT_WINDOW_MS:60000,API_RATE_LIMIT_MAX:180,API_WRITE_RATE_LIMIT_MAX:60,
    API_SHUTDOWN_TIMEOUT_MS:1000,API_CONTRACT_VERSION:"candidate",REQUIRE_ALERT_DELIVERY:false,DEPLOYMENT_SCOPE:"candidate",IMAGE_AI_PROVIDER:"openai",
    configured:{image:false,postgres:true},paymentGateway:{configured:false},alertDeliveryEngine:{state:{ready:false}},
    apiLogger:{info:vi.fn(),error:vi.fn()},handle:baseHandle,aiWorkerTimer:null,observabilityTimer:null,paymentQueryTimer:null,refundCommandTimer:null,
    startInlineAiWorker:vi.fn(),startObservabilityWorker:vi.fn(),startPaymentQueryWorker:vi.fn(),startRefundCommandWorker:vi.fn(),
  };
  // Execute only the patched function with explicit doubles. No bootstrap import, process, pool or listener is created.
  const text=sources().after,offset=text.indexOf("export async function startServer(options = {}) {");
  if(offset<0)throw Error("PATCH_START_SERVER_MISSING");
  const start=new Function(...Object.keys(dependencies),`return (${text.slice(offset).replace("export async function","async function")});`)(...Object.values(dependencies)) as(options?:unknown)=>Promise<unknown>;
  return{start,dependencies,live,db,close,server,lifecycle,privateHandle,baseHandle,baseMigrations,privateMigrations,options:()=>options};
}

describe("explicit private operations candidate entry and pinned bootstrap patch",()=>{
  it("pins the complete original and patched bootstrap without reading the frozen working file",()=>{
    const{before,after}=sources();
    expect(hash(before)).toBe(metadata.base.sha256);expect(Buffer.byteLength(before)).toBe(metadata.base.bytes);
    expect(hash(after)).toBe(metadata.patched.sha256);expect(Buffer.byteLength(after)).toBe(metadata.patched.bytes);
    expect(hash(patch)).toBe(metadata.patch.sha256);expect(Buffer.byteLength(patch)).toBe(metadata.patch.bytes);
    expect(metadata.baseCommit).toBe("9c361e69af2c73d9d59d4fdf099e7333da303e44");
    expect(patch).toContain("--- a/server/bootstrap.mjs\n+++ b/server/bootstrap.mjs\n");
    expect(after.indexOf("const PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT")).toBeLessThan(after.indexOf("\nloadEnvFile();"));
    expect(readFileSync("ops/mobile-candidate/.gitattributes","utf8").split(/\r?\n/u)
      .filter(line=>line && !line.startsWith("#"))).toEqual(["private-operations-bootstrap.patch -text whitespace=cr-at-eol,-blank-at-eol"]);
  });

  it.each(Object.keys(environment))("rejects missing %s before runtime loading",async key=>{
    stubEnvironment();vi.stubEnv(key,undefined);const loadRuntime=vi.fn();
    await expect(startPrivateOperationsCandidate({loadRuntime})).rejects.toMatchObject({code:"PRIVATE_OPERATIONS_CANDIDATE_CONFIGURATION_INVALID"});
    expect(loadRuntime).not.toHaveBeenCalled();
  });

  it("rejects permissive flags, malformed URLs, extra options and mismatched scopes without echoing configuration",()=>{
    for(const patch of [{APP_RUNTIME_MODE:"demo"},{SKIP_LOCAL_ENV_FILE:"false"},{AI_INLINE_WORKER:"TRUE"},{AI_ENGINE_ENABLED:"true"},
      {CANDIDATE_PRIVATE_OPERATIONS_ENABLED:"true"},{APP_SCHEMA_VERSION:"0093_ai_generation_job_state_authority"},
      {DATABASE_URL:"postgresql://candidate:synthetic_only@app-db/candidate?options=unsafe"},{DATABASE_URL:"postgresql://app-db/candidate"},
      {OIDC_ISSUER_URL:"https://user:password@issuer.invalid/"},{OIDC_JWKS_URL:"file:///tmp/key"},{OIDC_AUDIENCE:" "},{CANDIDATE_PRIVATE_OPERATIONS_SCOPE:"d".repeat(63)}]){
      expect(()=>validatePrivateOperationsCandidateEnvironment({...environment,...patch})).toThrowError(expect.objectContaining({code:"PRIVATE_OPERATIONS_CANDIDATE_CONFIGURATION_INVALID"}));
    }
    for(const requested of [null,{},[],{submissionScope:scope,enabled:true},{submissionScope:"d".repeat(64)},Object.assign(Object.create({submissionScope:scope}),{other:true})]){
      expect(()=>validatePrivateOperationsCandidateEnvironment(environment,requested)).toThrowError(/本地候选验收/u);
    }
  });

  it("passes only the validated frozen scope through the existing App API gateway",async()=>{
    stubEnvironment();const server={marker:"candidate"},startServer=vi.fn<(options:{privateOperationsCandidate:{submissionScope:string}})=>Promise<typeof server>>(async()=>server),loadRuntime=vi.fn(async()=>({startServer}));
    expect(await startPrivateOperationsCandidate({loadRuntime})).toBe(server);
    expect(startServer).toHaveBeenCalledWith({privateOperationsCandidate:{submissionScope:scope}});
    expect(Object.isFrozen(startServer.mock.calls[0]![0].privateOperationsCandidate)).toBe(true);
  });

  it("keeps the default 0093 migration list, original dispatch and original worker startup",async()=>{
    const h=bootstrapHarness();expect(await h.start()).toBe(h.server);
    expect(h.dependencies.initializePostgresSchemaGate).toHaveBeenCalledWith(h.db,h.baseMigrations,"0093_ai_generation_job_state_authority");
    expect(h.dependencies.createPrivateOperationsRuntime).not.toHaveBeenCalled();expect(h.options().dispatch).toBe(h.baseHandle);
    for(const name of["startInlineAiWorker","startObservabilityWorker","startPaymentQueryWorker","startRefundCommandWorker"])expect(h.dependencies[name]).toHaveBeenCalledOnce();
    await(h.options().readiness as()=>Promise<unknown>)();
    expect(h.dependencies.readPostgresSchemaGate).toHaveBeenCalledWith(h.db,h.baseMigrations,"0093_ai_generation_job_state_authority");
  });

  it("shares one database, host identity and selected manifest while dispatching the candidate first without workers",async()=>{
    const h=bootstrapHarness(true);expect(await h.start({privateOperationsCandidate:{submissionScope:scope}})).toBe(h.server);
    expect(h.dependencies.initializePostgresSchemaGate).toHaveBeenCalledWith(h.db,h.privateMigrations,schema);
    expect(h.dependencies.createPrivateOperationsRuntime).toHaveBeenCalledWith({database:h.db,submissionScope:scope,
      authenticate:h.dependencies.authenticateIdentity,readJsonBody:h.dependencies.readJsonBody,send:h.dependencies.send});
    await(h.options().readiness as()=>Promise<unknown>)();expect(h.dependencies.readPostgresSchemaGate).toHaveBeenCalledWith(h.db,h.privateMigrations,schema);
    const dispatch=h.options().dispatch as(req:unknown,res:unknown)=>Promise<void>,req={url:"/api/account",headers:{host:"127.0.0.1"}},res={};
    await dispatch(req,res);expect(h.privateHandle).toHaveBeenCalledOnce();expect(h.baseHandle).toHaveBeenCalledWith(req,res);
    h.privateHandle.mockResolvedValueOnce(true);await dispatch(req,res);expect(h.baseHandle).toHaveBeenCalledTimes(1);
    for(const name of["startInlineAiWorker","startObservabilityWorker","startPaymentQueryWorker","startRefundCommandWorker"])expect(h.dependencies[name]).not.toHaveBeenCalled();
    expect(h.dependencies.createApiServer).toHaveBeenCalledOnce();expect(h.close).not.toHaveBeenCalled();
  });

  it("rejects direct-option or cached-bootstrap environment drift before database migration and closes the original pool",async()=>{
    for(const change of[{AI_INLINE_WORKER:"true"},{DATABASE_URL:"postgresql://candidate:synthetic_only@other-db/candidate"}]){
      const h=bootstrapHarness(true);Object.assign(h.live,change);
      await expect(h.start({privateOperationsCandidate:{submissionScope:scope}})).rejects.toMatchObject({code:"PRIVATE_OPERATIONS_CANDIDATE_CONFIGURATION_INVALID"});
      expect(h.dependencies.initializePostgresSchemaGate).not.toHaveBeenCalled();expect(h.dependencies.createApiServer).not.toHaveBeenCalled();expect(h.close).toHaveBeenCalledOnce();
    }
  });

  it.each(["migration","candidate","server","listen"])("closes the pool on %s startup failure and preserves the original error",async stage=>{
    const h=bootstrapHarness(true),error=new Error(`synthetic-${stage}`);
    const target=stage==="migration"?h.dependencies.initializePostgresSchemaGate:stage==="candidate"?h.dependencies.createPrivateOperationsRuntime:stage==="server"?h.dependencies.createApiServer:h.lifecycle.start;
    vi.mocked(target as()=>unknown).mockImplementation(()=>{throw error;});
    await expect(h.start({privateOperationsCandidate:{submissionScope:scope}})).rejects.toBe(error);expect(h.close).toHaveBeenCalledOnce();
    expect(h.lifecycle.shutdown).toHaveBeenCalledTimes(stage==="listen"?1:0);
  });

  it("reports both startup and cleanup failures",async()=>{
    const h=bootstrapHarness(true),first=new Error("synthetic-listen"),second=new Error("synthetic-close");
    h.lifecycle.start.mockRejectedValueOnce(first);h.close.mockRejectedValueOnce(second);
    await expect(h.start({privateOperationsCandidate:{submissionScope:scope}})).rejects.toMatchObject({errors:[first,second]});
  });
});
