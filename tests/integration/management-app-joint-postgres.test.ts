// @vitest-environment node
import { installContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { randomUUID, generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { applyPostgresMigrations } from '../../server/storage/postgres/migrations.ts';
import { managementAppRuntimeMigrations, verifyAgentAppSchema } from '../../server/candidates/agent-app-migrations.ts';
import { startAgentAppHost } from '../../server/candidates/agent-app-host.ts';
import { createJwtIdentityProvider } from '../../server/engines/identity-provider.ts';
import { managementAccountId } from '../../server/context/management-account.ts';
import { createPostgresTryOnSourceRepository } from '../../server/storage/postgres/display-try-on-repository.ts';
import { createPostgresContentRepository } from '../../server/storage/postgres/content-community-repository.ts';
import { contentFingerprint } from '../../server/context/content-community.ts';
import { createMobileApiClient } from '../../apps/mobile/src/platform/network/apiClient.ts';
import { assessRuntimeReadiness, decodeRuntimeHealth, decodeRuntimeDependency } from '../../apps/mobile/src/shared/api/runtimeReadinessRepository.ts';
import { agentAppFixture } from '../fixtures/agent-app-runtime.ts';
import { agentAppHostEnvironment } from '../fixtures/agent-app-host.ts';
import { designerGuide } from '../fixtures/designer-guide.ts';
import { installDesignerWorkspaceSchema } from '../../server/storage/postgres/designer-workspace-schema.ts';

const connection = process.env.MANAGEMENT_APP_TEST_DATABASE_URL;
// Fixed loopback fallback for Windows hosts that reserve the original test port.
if (connection && !['postgres://postgres:management-local-test@127.0.0.1:56441/postgres',
  'postgres://postgres:management-local-test@127.0.0.1:25437/postgres',
  'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app'].includes(connection)) throw Error('ISOLATED_MANAGEMENT_APP_DATABASE_REQUIRED');
describe.skipIf(!connection).sequential('current App host + companion + independent management over real HTTP/PostgreSQL', () => {
  const databaseName = `management_app_${randomUUID().replaceAll('-', '')}`;
  const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'integration', alg: 'ES256', use: 'sig' };
  const jwks = createServer((_req,res) => { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({keys:[jwk]})); });
  let db: ReturnType<typeof createPostgresDatabase>, adminDb: ReturnType<typeof createPostgresDatabase>;
  let fixture: Awaited<ReturnType<typeof agentAppFixture>>, host: Awaited<ReturnType<typeof startAgentAppHost>>;
  let api: { server: ReturnType<typeof createServer>; shutdown(signal?: string): Promise<void> };
  let base: string, issuer: string, subject: string, store: string, platform: string;
  let app: ReturnType<typeof createMobileApiClient>;
  const recovered = vi.fn(async () => null);
  function token(domain: 'consumer'|'store'|'platform', account = subject) {
    const prefix = [{alg:'ES256',kid:jwk.kid},{sub:account,account_id:account,iss:`${issuer}/${domain}`,aud:domain,azp:domain,
      exp:Math.floor(Date.now()/1000)+600,name:'Integration identity',acr:'2',amr:['totp'],auth_time:Math.floor(Date.now()/1000),realm_access:{roles:['admin']}}]
      .map(value=>Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
    return `${prefix}.${sign('sha256',Buffer.from(prefix),{key:keys.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')}`;
  }
  async function request<T=unknown>(path: string, domain: 'consumer'|'store'|'platform' = 'platform', body?: Record<string,unknown>, method = body ? 'PATCH' : 'GET') {
    const key = typeof body?.idempotency_key === 'string' ? body.idempotency_key : randomUUID();
    const response = await fetch(base+path,{method,headers:{Authorization:`Bearer ${token(domain)}`,'Content-Type':'application/json','Idempotency-Key':key},...(body?{body:JSON.stringify(body)}:{})});
    return { status: response.status, body: await response.json() as T };
  }
  const change = (action: string, version: number) => ({action,expected_version:version,reason:'Local APP integration verification',idempotency_key:randomUUID()});
  beforeAll(async () => {
    adminDb=createPostgresDatabase({connectionString:connection!}); await adminDb.query(`create database ${databaseName}`);
    const address=new URL(connection!); address.pathname=`/${databaseName}`;
    db=createPostgresDatabase({connectionString:address.href});
    await db.query(await readFile('ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql','utf8'));
    await applyPostgresMigrations(db,managementAppRuntimeMigrations.slice(0,-2));
    const baseline=(await db.query('select id,checksum from app_schema_migrations order by id')).rows;
    await applyPostgresMigrations(db,managementAppRuntimeMigrations);await installContentMutationReceiptSchema(db);
    expect((await db.query('select id,checksum from app_schema_migrations order by id')).rows.slice(0,-2)).toEqual(baseline);
    await new Promise<void>(resolve=>jwks.listen(0,'127.0.0.1',resolve)); const socket=jwks.address(); if(!socket||typeof socket==='string')throw Error('JWKS_REQUIRED');
    issuer=`http://127.0.0.1:${socket.port}/realms`;
    fixture=await agentAppFixture(db,300,"hold_for_review_v1",`${issuer}/consumer`); subject=fixture.userId;
    store=managementAccountId('store',`${issuer}/store`,subject); platform=managementAccountId('platform',`${issuer}/platform`,subject);
    const shop=randomUUID();
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'App integration shop',$1::uuid::text,'merchant','active')",[shop,subject]);
    for(const domain of ['store','platform'] as const){const id=domain==='store'?store:platform;
      await db.query('insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,$2,$3,$4,$5)',[id,domain,`${issuer}/${domain}`,subject,domain]);
      await db.query('insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name,store_id) values($1,$2,$3,$4,$5,$6)',[id,domain,`${issuer}/${domain}`,subject,domain,domain==='store'?shop:null]);}
    await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'Local integration fixture')",[platform]);
    const environment = {...agentAppHostEnvironment(fixture.policies),NODE_ENV:'test',APP_ENV:'staging',DATABASE_URL:address.href,
      CANDIDATE_AGENT_APP_API_ENABLED:'local-acceptance-only',CANDIDATE_PRIVATE_OPERATIONS_SCOPE:fixture.policies.creative.scopeHash,
      APP_RELEASE_SHA:'a'.repeat(40),APP_SCHEMA_VERSION:'0123_management_account_domains',MANAGEMENT_SUPERVISION_ENABLED:'true',MANAGEMENT_ACCOUNTS_ENABLED:'true',
      AGENT_APP_DESIGNER_ENABLED:'true',AGENT_APP_TRY_ON_ENABLED:'true',AGENT_APP_HELD_ADJUDICATION_ENABLED:'true',AGENT_APP_TRY_ON_V2_ENABLED:'true',
      AGENT_APP_WORKER_STALE_MS:'120000',API_SHUTDOWN_TIMEOUT_MS:'1000',REQUIRE_ALERT_DELIVERY:'false',
      OIDC_ISSUER_URL:`${issuer}/consumer`,OIDC_AUDIENCE:'consumer',OIDC_JWKS_URL:`${issuer}/keys`,
      STORE_OIDC_ISSUER_URL:`${issuer}/store`,STORE_OIDC_AUDIENCE:'store',STORE_OIDC_CLIENT_ID:'store',STORE_OIDC_JWKS_URL:`${issuer}/keys`,
      PLATFORM_OIDC_ISSUER_URL:`${issuer}/platform`,PLATFORM_OIDC_AUDIENCE:'platform',PLATFORM_OIDC_CLIENT_ID:'platform',PLATFORM_OIDC_JWKS_URL:`${issuer}/keys`};
    const identity=createJwtIdentityProvider({issuer:environment.OIDC_ISSUER_URL,audience:'consumer',jwksUrl:environment.OIDC_JWKS_URL});
    const unavailable = async (): Promise<never> => { throw Object.assign(Error('Synthetic media unavailable'),{code:'AI_TRY_ON_MEDIA_UNAVAILABLE',statusCode:404}); };
    host=await startAgentAppHost({environment,logger:{info:vi.fn(),warn:vi.fn(),error:vi.fn()},openResources:async()=>({...fixture.runtimeOptions(),
      authenticate:req=>identity.authenticate(req.headers.authorization),preflight:async()=>{},close:async()=>{},
      designer:{engine:{guideConfigured:true,guideProvider:'synthetic',guideModel:'integration',guide:async()=>designerGuide()},allowance:{id:randomUUID(),maximumCalls:10,dailyUserLimit:10,expiresAt:new Date(Date.now()+3600000).toISOString()},generationEnabled:true},
      tryOn:{sources:createPostgresTryOnSourceRepository(db),media:{readSource:unavailable,materialize:unavailable,resolveModel:unavailable},
        personal:{begin:unavailable,upload:unavailable,complete:unavailable,status:unavailable,authorize:unavailable,readAuthorized:unavailable,issueReadGrant:unavailable,readGrant:unavailable,revoke:unavailable,cleanupNext:async()=>false},sourceGrants:{readGrant:unavailable}}
    })});
    await vi.waitFor(()=>expect(host.snapshot().status).toBe('ready'));
    for(const [key,value] of Object.entries(environment))vi.stubEnv(key,value);
    const {startServer}=await import('../../server/bootstrap.mjs');
    const started=await startServer({agentAppCompanion:{submissionScope:fixture.policies.creative.scopeHash},agentApp:host,returnRuntime:true,manageSignals:false});
    if(!('server' in started))throw Error('API_RUNTIME_REQUIRED');api=started;
    const socketApi=api.server.address(); if(!socketApi||typeof socketApi==='string')throw Error('API_REQUIRED'); base=`http://127.0.0.1:${socketApi.port}`;
    app=createMobileApiClient({configuration:{status:'configured',baseUrl:base,timeoutMs:10000},metadata:{platform:'ios',version:'integration'},sessionProvider:{readAccessSession:async()=>({accessToken:token('consumer'),sessionBinding:subject}),recoverAccessSession:recovered}});
  },60000);
  afterAll(async()=>{await api?.shutdown('integration-complete');await host?.shutdown();await fixture?.close();if(jwks.listening)await new Promise<void>(resolve=>jwks.close(()=>resolve()));await db?.close();if(adminDb){await adminDb.query(`drop database if exists ${databaseName}`);await adminDb.close();}vi.unstubAllEnvs();});
  it('starts both actual services on the complete current App plus management ledger',async()=>{
    await expect(verifyAgentAppSchema(db,true,true,true,true,true)).resolves.toBeUndefined();
    expect(await (await fetch(base+'/api/health/ready')).json()).toMatchObject({ok:true,databaseSchemaVersion:'0123_management_account_domains',agentApp:{schema:'0123_management_account_domains'}});
    const health=decodeRuntimeHealth(await (await fetch(base+'/api/health')).json());
    const readiness=decodeRuntimeDependency(await (await fetch(base+'/api/health/ready')).json());
    expect(assessRuntimeReadiness({health,readiness},'protected-core')).toMatchObject({status:'ready'});
    expect((await request('/api/merchant/store','store')).status).toBe(200);
    expect((await request('/api/admin/access')).status).toBe(200);
  });
  it('serves anonymous template search through the actual App ingress while drafts stay account-owned',async()=>{
    const prefix='/api/ai/designer/sessions';
    for(const query of ['', '?mode=recommended&q=项链']) {
      const response=await fetch(base+prefix+'/templates'+query);
      expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toContain('no-store');
      expect(await response.json()).toMatchObject({items:expect.any(Array)});
    }
    for(const suffix of ['/drafts','/credits','/templates?mode=saved','/templates?mode=following']) {
      expect((await fetch(base+prefix+suffix)).status).toBe(401);
    }
    expect((await fetch(base+prefix+'/templates?mode=recommended',{headers:{Authorization:'Bearer invalid-token'}})).status).toBe(401);
    expect((await fetch(base+prefix+'/templates?mode=recommended',{headers:{'x-ido-identity-scope':'store'}})).status).toBe(403);
    await installDesignerWorkspaceSchema(db);
    const id=randomUUID();
    expect((await request(prefix,'consumer',{idempotencyKey:id,template:{id:'local-necklace',title:'项链',productType:'首饰'},attributes:{}},'POST')).status).toBe(201);
    const saved=await request(prefix+'/'+id+'/draft','consumer',{idempotencyKey:randomUUID(),expectedRevision:0,text:'只改成银色',attributes:{}},'POST');
    expect(saved.status).toBe(200);
    expect((await request(prefix+'/drafts','consumer')).body).toMatchObject({items:[{sessionId:id,summary:'只改成银色'}]});
    expect((await request(prefix+'/'+id+'/draft','store')).status).toBe(401);
    expect(fixture.creative.createTask).not.toHaveBeenCalled();
  });
  it('rejects crossing all three signed identity domains, including private operation routes',async()=>{
    for(const domain of ['consumer','store'] as const)expect((await request('/api/admin/ai-private-recovery',domain)).status).toBe(401);
    const staffSubject=randomUUID(), staffId=managementAccountId('platform',`${issuer}/platform`,staffSubject);
    await db.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'No AI permissions')",[staffId,`${issuer}/platform`,staffSubject]);
    await db.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'No AI permissions')",[staffId,`${issuer}/platform`,staffSubject]);
    expect((await fetch(base+'/api/admin/ai-private-recovery',{headers:{Authorization:`Bearer ${token('platform',staffSubject)}`}})).status).toBe(403);
    for(const domain of ['consumer','store'] as const)expect((await request('/api/admin/access',domain)).status).toBe(401);
    for(const domain of ['consumer','platform'] as const)expect((await request('/api/merchant/store',domain)).status).toBe(401);
    for(const domain of ['store','platform'] as const){expect((await request('/api/account',domain)).status).toBe(401);expect((await request('/api/ai/agent-tasks/policies',domain)).status).toBe(401);}
    const users=await request<{items:{id:string}[]}>('/api/admin/users'); expect(users.body.items.map(row=>row.id)).not.toContain(store);expect(users.body.items.map(row=>row.id)).not.toContain(platform);
  });
  it('enforces platform suspension immediately in App and direct Agent access without token refresh',async()=>{
    expect((await request(`/api/admin/users/${subject}`,'platform',change('suspend',1))).status).toBe(200);
    for(const path of ['/api/account','/api/ai/agent-tasks/policies','/api/ai/agent-tasks/drafts'])await expect(app.request(path,{auth:'required'})).rejects.toMatchObject({status:403,code:'ACCOUNT_ACCESS_DISABLED'});
    const direct=await fetch(`http://127.0.0.1:${host.address.port}/api/ai/agent-tasks/drafts`,{headers:{Authorization:`Bearer ${token('consumer')}`}});expect(direct.status).toBe(403);
    expect(recovered).not.toHaveBeenCalled();
    expect((await request(`/api/admin/users/${subject}`,'platform',change('restore',2))).status).toBe(200);
    await expect(app.request('/api/ai/agent-tasks/drafts',{auth:'required'})).resolves.toBeDefined();
  });
  it('propagates quota changes to App admission, retains idempotency and completes a task through the real scheduler',async()=>{
    await app.request('/api/ai/budget?kind=product',{auth:'required'});
    const before=await fixture.credit(); const disabled={...change('quota',1),daily_limit:5,active_limit:0,credit_delta:10,expires_at:new Date(Date.now()+86400000).toISOString()};
    expect((await request(`/api/admin/users/${subject}`,'platform',disabled)).status).toBe(200);
    expect((await request(`/api/admin/users/${subject}`,'platform',disabled)).status).toBe(200);
    const blocked=fixture.createInput();await expect(app.request('/api/ai/agent-tasks/creative',{auth:'required',method:'POST',body:blocked,idempotencyKey:blocked.idempotencyKey})).rejects.toMatchObject({status:429});
    const afterBlocked=await fixture.credit();if(!before||!afterBlocked)throw Error('CREDIT_FIXTURE_REQUIRED');
    expect(fixture.creative.createTask).not.toHaveBeenCalled();expect(afterBlocked.reserved_credits).toBe(before.reserved_credits);
    expect((await request(`/api/admin/users/${subject}`,'platform',{...disabled,...change('quota',2),active_limit:1,credit_delta:0})).status).toBe(200);
    const input=fixture.createInput();await app.request('/api/ai/agent-tasks/creative',{auth:'required',method:'POST',body:input,idempotencyKey:input.idempotencyKey});
    await expect.poll(async()=>await app.request<{state:string}>(`/api/ai/agent-tasks/${input.idempotencyKey}`,{auth:'required'}).then(task=>task.state),{timeout:10000}).toBe('completed');
    await app.request('/api/ai/agent-tasks/creative',{auth:'required',method:'POST',body:input,idempotencyKey:input.idempotencyKey});expect(fixture.creative.createTask).toHaveBeenCalledTimes(1);
  });
  it('keeps App publications pending until platform review and reflects withdrawal',async()=>{
    const settings=await request<{version:number}>('/api/admin/content-settings');
    expect((await request('/api/admin/content-settings','platform',{expected_version:Number(settings.body.version),require_publication_review:true,reason:'Require local APP review',idempotency_key:randomUUID()})).status).toBe(200);
    const content=createPostgresContentRepository(db,{publicationGovernanceEnabled:true}); const draft={product_id:null,title:'App integration work',payload:{}};
    const saved=await content.saveCreation(subject,draft,randomUUID(),contentFingerprint(draft));const id=String(saved.item.id),key=randomUUID();
    const published=await app.request<{publication_status:string}>(`/api/content/publications/${id}`,{auth:'required',method:'PATCH',idempotencyKey:key,body:{expected_version:0,content_kind:'product',title:draft.title,body:'Local integration original work',idempotency_key:key}});
    expect(published.publication_status).toBe('pending_review');
    const queue=await request<{items:{id:string}[]}>('/api/admin/content-publications');expect(queue.body.items.some(item=>item.id===id)).toBe(true);
    expect((await request(`/api/admin/content-publications/${id}`,'platform',{action:'approve',reason:'Reviewed local test work',expected_version:1,idempotency_key:randomUUID()})).status).toBe(200);
    const mine=await app.request<{items:{id:string;publication_status:string}[]}>('/api/content/publications/mine',{auth:'required'});expect(mine.items.find(item=>item.id===id)?.publication_status).toBe('published');
    const reporter=createMobileApiClient({configuration:{status:'configured',baseUrl:base,timeoutMs:10000},metadata:{platform:'ios',version:'integration'},sessionProvider:{readAccessSession:async()=>({accessToken:token('consumer',fixture.foreign),sessionBinding:fixture.foreign}),recoverAccessSession:recovered}});
    const report=await reporter.request<{id:string}>('/api/content/reports',{auth:'required',method:'POST',body:{resource_type:'creation',resource_id:id,category:'other',details:'Local moderation integration',idempotency_key:randomUUID()}});
    expect((await request(`/api/admin/content-cases/creation/${id}`,'platform',{report_id:report.id,action:'hide',reason:'Remove local test work',idempotency_key:randomUUID()})).status).toBe(200);
    const after=await app.request<{items:{id:string;moderation_status:string}[]}>('/api/content/publications/mine',{auth:'required'});expect(after.items.find(item=>item.id===id)?.moderation_status).toBe('hidden');
  });
  it('keeps malformed grant requests authenticated and rejects unavailable grants via their own verifier',async()=>{
    for(const path of ['/api/ai/try-on/source-media/content','/api/ai/try-on/source-media/content?access_token=x','/api/ai/agent-tasks/policies?access_token='+ 'a'.repeat(43)])expect((await fetch(base+path)).status).toBe(401);
    expect((await fetch(base+'/api/ai/try-on/source-media/content?access_token='+'a'.repeat(43))).status).toBe(404);
  });
  it('detects schema drift in both services without silently applying migrations',async()=>{
    const migration=managementAppRuntimeMigrations.at(-1)!;
    await db.query('update app_schema_migrations set checksum=$1 where id=$2',['0'.repeat(64),migration.id]);
    try {
      await expect(verifyAgentAppSchema(db,true,true,true,true,true)).rejects.toMatchObject({code:'AI_AGENT_APP_HOST_SCHEMA_REQUIRED'});
      expect((await fetch(base+'/api/health/ready')).status).toBe(503);
      expect((await db.query('select checksum from app_schema_migrations where id=$1',[migration.id])).rows[0]?.checksum).toBe('0'.repeat(64));
    } finally { await db.query('update app_schema_migrations set checksum=$1 where id=$2',[migration.checksum,migration.id]); }
  });
});
