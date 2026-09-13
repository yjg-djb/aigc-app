// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll,beforeAll,describe,expect,it,vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createMerchantCatalogService } from "../../server/orchestration/merchant-catalog-service.ts";
import { createPostgresMerchantCatalogRepository } from "../../server/storage/postgres/merchant-catalog-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerAppRuntimeMigrations, DESIGNER_APP_SCHEMA } from "../../server/candidates/agent-app-migrations.ts";
import { startAgentAppHost } from "../../server/candidates/agent-app-host.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { createPostgresDesignerRepository } from "../../server/storage/postgres/designer-session-repository.ts";
import { createDesignerSessionRoutes } from "../../server/api/routes/designer-session-routes.ts";
import { sendError } from "../../server/api/http.mjs";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const url=process.env.DESIGNER_TEST_DATABASE_URL;
if(url!==undefined&&url!=="postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app")throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("persistent designer dialogue → explicit private Creative Agent",()=>{
  let database:Database,admin:Database;
  const name=`designer_${randomUUID().replaceAll("-","")}`,cleanups:(()=>Promise<void>)[]=[];
  beforeAll(async()=>{admin=createPostgresDatabase({connectionString:url!});await admin.query(`create database ${name}`);
    const connection=new URL(url!);connection.pathname=`/${name}`;database=createPostgresDatabase({connectionString:connection.toString()});
    await applyPostgresMigrations(database,designerAppRuntimeMigrations);},60000);
  afterAll(async()=>{for(const close of cleanups.reverse())await close();await database?.close();if(admin){await admin.query(`drop database if exists ${name}`);await admin.close();}});
  async function setup(maximumCalls=10){
    const h=await agentAppFixture(database);cleanups.push(h.close);
    const engine={guideConfigured:true,guideProvider:"synthetic",guideModel:"designer-test",guide:vi.fn(async (input:Readonly<Record<string,unknown>>)=>{expect(input).toHaveProperty("prompt");return designerGuide();})};
    const allowance={id:randomUUID(),maximumCalls,dailyUserLimit:10,expiresAt:new Date(Date.now()+3600000).toISOString()};
    const make=()=>createDesignerSessionService(database,h.policies.creative,{engine,allowance,generationEnabled:true});let service=make();
    const route=createDesignerSessionRoutes({authenticate:async req=>{const user=req.headers.authorization?.replace("Bearer ","");if(user!==h.userId&&user!==h.foreign)throw Object.assign(Error("unauthorized"),{statusCode:401});return{accountId:user};},service});
    const server=createServer((req,res)=>{void route({req,res,url:new URL(req.url!,"http://127.0.0.1")}).then(handled=>{if(!handled){res.statusCode=404;res.end();}}).catch(error=>sendError(res,error));});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));cleanups.push(()=>new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve())));
    const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/designer/sessions`;
    const request=(path:string,body?:unknown,user=h.userId)=>fetch(`${base}${path}`,{method:body===undefined?"GET":"POST",headers:{Authorization:`Bearer ${user}`,"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const created=await request("",{idempotencyKey:randomUUID(),template:{id:"ski-template",title:"夹克",productType:"服装"},attributes:{}});
    expect(created.status).toBe(201);const session=(await created.json()).item;
    const turn=(message="山脊主题灰色夹克，保留立领袖口，不印文字",version=1)=>({idempotencyKey:randomUUID(),expectedVersion:version,message,attributes:{}});
    return{h,engine,allowance,request,session,turn,service:()=>service,restart:()=>{service=make();},generate:(version=2)=>({idempotencyKey:randomUUID(),expectedVersion:version,expectedPriceVersion:h.policies.creative.priceVersion})};
  }
  it("sends text without images, preserves multi-turn design context and atomically generates once in its original project",async()=>{
    const t=await setup(),credit=await t.h.credit(),first=t.turn();
    const accepted=await Promise.all([t.request(`/${t.session.id}/turns`,first),t.request(`/${t.session.id}/turns`,first)]);
    expect(accepted.map(r=>r.status)).toEqual([202,202]);
    const receipts=await Promise.all(accepted.map(r=>r.json()));expect(receipts.map(r=>r.replayed).sort()).toEqual([false,true]);
    expect(receipts[0].item).toMatchObject({version:1,status:"queued",messages:[{id:first.idempotencyKey,role:"user"}]});
    expect((await t.request(`/${t.session.id}/generate`,t.generate(1))).status).toBe(409);
    await Promise.all([t.service().runOnce(),t.service().runOnce()]);expect(t.engine.guide).toHaveBeenCalledOnce();expect(t.h.creative.createTask).not.toHaveBeenCalled();expect(await t.h.credit()).toEqual(credit);
    t.engine.guide.mockResolvedValueOnce(designerGuide("红色"));
    const second=t.turn("只把主色改成红色，其他不变",2);expect((await t.request(`/${t.session.id}/turns`,second)).status).toBe(202);await t.service().runOnce();
    expect(t.engine.guide.mock.calls[1]![0]).toMatchObject({prompt:second.message,previousDesign:{brief:{colors:["灰色"],constraints:["保留立领和袖口","不印文字"]}},history:[{role:"user",content:first.message},{role:"assistant"}]});
    const before=await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId]);expect(before.rows).toHaveLength(0);
    const command=t.generate(3),responses=await Promise.all([t.request(`/${t.session.id}/generate`,command),t.request(`/${t.session.id}/generate`,command)]);
    expect(responses.map(r=>r.status)).toEqual([202,202]);expect((await Promise.all(responses.map(r=>r.json()))).map(r=>r.replayed).sort()).toEqual([false,true]);
    const jobs=await database.query<{input:Record<string,unknown>}>("select input from ai_generation_jobs where user_id=$1::uuid",[t.h.userId]);expect(jobs.rows).toHaveLength(1);
    expect(jobs.rows[0]!.input).toMatchObject({creative_agent:{project_id:t.session.id,skip_presentation:true,creative:{preferences:{colors:["红色"]},constraints:["保留立领和袖口","不印文字"]}},designer_origin:{session_id:t.session.id,version:3,store_id:null}});
    await t.h.runtime().scheduler.runOnce();expect(t.h.creative.createTask).toHaveBeenCalledOnce();
    const task=await t.h.runtime().service.get(t.h.userId,command.idempotencyKey);expect(task.state).toBe("completed");
    expect((await t.h.request(task.assets[0]!.contentPath)).status).toBe(200);
    t.restart();const restored=await t.service().get(t.h.userId,t.session.id);expect(restored).toMatchObject({version:3,projectId:t.session.id,messages:expect.any(Array),latestGeneration:{id:task.id,sessionVersion:3}});expect(restored.messages).toHaveLength(4);
    expect((await t.service().generate(t.h.userId,t.session.id,command)).replayed).toBe(true);
    expect((await t.service().latest(t.h.userId,"ski-template")).item?.id).toBe(t.session.id);
    // A later edit retains the accepted Creative Agent brief, not just its image URL or the last message.
    const zipGuide=designerGuide("红色"),zipPrompt=`${zipGuide.generationPrompt}把拉链改为隐藏式，其他不变。`;
    t.engine.guide.mockResolvedValueOnce({...zipGuide,generationPrompt:zipPrompt,concepts:zipGuide.concepts.map(item=>({...item,generationPrompt:zipPrompt}))});
    await t.service().turn(t.h.userId,t.session.id,t.turn("把拉链改为隐藏式，其他不变",3));await t.service().runOnce();
    const revision=t.generate(4);await t.service().generate(t.h.userId,t.session.id,revision);
    const revised=(await database.query<{input:Record<string,unknown>}>("select input from ai_generation_jobs where id=$1::uuid",[revision.idempotencyKey])).rows[0]!.input;
    expect(revised).toMatchObject({creative_agent:{creative:{source_task_id:task.design!.taskId,base_brief:expect.any(Object),revision_mode:"cumulative",revision_instruction:expect.stringContaining("把拉链改为隐藏式，其他不变")}}});
    expect(revised).toMatchObject({creative_agent:{creative:{revision_instruction:expect.stringContaining("本次累计设计要求（属性修改已合并，以此为准）")}}});
  },30000);
  it("rejects stale edits, wrong owner, price mismatch and unverified shop origins before charging",async()=>{
    const t=await setup();await t.service().turn(t.h.userId,t.session.id,t.turn());await t.service().runOnce();
    await expect(t.service().turn(t.h.userId,t.session.id,t.turn("修改",1))).rejects.toMatchObject({code:"AI_DESIGNER_VERSION_CONFLICT"});
    expect((await t.request(`/${t.session.id}`,undefined,t.h.foreign)).status).toBe(404);
    await expect(t.service().generate(t.h.userId,t.session.id,{...t.generate(),expectedPriceVersion:"wrong"})).rejects.toMatchObject({code:"AI_AGENT_APP_PRICE_CHANGED"});
    expect((await database.query("select id from ai_designer_generations where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
    expect((await t.request("",{idempotencyKey:randomUUID(),template:{id:"fake",title:"商品",productType:"服装",productId:randomUUID()},attributes:{}})).status).toBe(404);
    const other=await t.service().create(t.h.userId,{idempotencyKey:randomUUID(),template:{id:"cup",title:"杯子",productType:"杯"},attributes:{}});
    expect(other.item.messages).toEqual([]);expect((await t.service().latest(t.h.userId,"ski-template")).item?.messages).toHaveLength(2);
  });
  it("holds uncertain provider results across restart and never retries or exposes provider content",async()=>{
    const t=await setup(1);t.engine.guide.mockRejectedValueOnce(Error("secret=https://internal.invalid/token"));
    const turn=t.turn();await t.service().turn(t.h.userId,t.session.id,turn);await t.service().runOnce();t.restart();await t.service().runOnce();
    const result=await t.service().get(t.h.userId,t.session.id);expect(result.status).toBe("outcome_unknown");expect(JSON.stringify(result)).not.toMatch(/secret|internal.invalid/u);expect(t.engine.guide).toHaveBeenCalledOnce();
    expect((await t.service().turn(t.h.userId,t.session.id,turn)).replayed).toBe(true);
    await expect(t.service().turn(t.h.userId,t.session.id,t.turn("再试试"))).rejects.toMatchObject({code:"AI_DESIGNER_TURN_PENDING"});
    const other=await t.service().create(t.h.userId,{idempotencyKey:randomUUID(),template:{id:"other",title:"夹克",productType:"服装"},attributes:{}});
    await expect(t.service().turn(t.h.userId,other.item.id,t.turn())).rejects.toMatchObject({code:"AI_DESIGNER_ALLOWANCE_EXHAUSTED"});
    expect(t.h.creative.createTask).not.toHaveBeenCalled();
  });
  it("turns a crashed invocation into unknown instead of taking a new lease",async()=>{
    const t=await setup(),repository=createPostgresDesignerRepository(database);await t.service().turn(t.h.userId,t.session.id,t.turn());
    const claim=await repository.claim(t.allowance,"synthetic","designer-test");expect(claim).not.toBeNull();
    await database.query("update ai_designer_turns set started_at=clock_timestamp()-interval '3 minutes' where id=$1::uuid",[claim!.id]);
    t.restart();await t.service().runOnce();expect((await t.service().get(t.h.userId,t.session.id)).status).toBe("outcome_unknown");expect(t.engine.guide).not.toHaveBeenCalled();
  });
  it("resolves actual product/store identity and rejects withdrawn eligibility without trusting labels",async()=>{
    const t=await setup(),store=randomUUID(),product=randomUUID(),category=randomUUID();
    await database.query("insert into product_categories(id,name,slug) values($1::uuid,'服装',$2)",[category,category]);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'真实测试店',$3,'merchant','active',clock_timestamp()+interval '1 day')",[store,t.h.userId,store]);
    await database.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1::uuid,$2::uuid,$3::uuid,'真实测试夹克','服装',10,'active')",[product,store,category]);
    const input={idempotencyKey:randomUUID(),template:{id:product,productId:product,title:"错误的客户端名称",productType:"杯子"},attributes:{}};
    const created=await t.service().create(t.h.userId,input);
    expect(created.item.template).toMatchObject({title:"真实测试夹克",productType:"服装",productId:product,storeId:store,storeName:"真实测试店"});
    await t.service().turn(t.h.userId,created.item.id,t.turn());await t.service().runOnce();
    const generated=t.generate();await t.service().generate(t.h.userId,created.item.id,generated);
    expect((await database.query<{input:unknown}>("select input from ai_generation_jobs where id=$1::uuid",[generated.idempotencyKey])).rows[0]!.input).toMatchObject({designer_origin:{product_id:product,store_id:store}});
    const administrator:IdentityPrincipal={accountId:randomUUID(),subject:randomUUID(),issuer:"https://identity.example.test",email:"reviewer@example.test",displayName:"测试治理员",avatarUrl:null,role:"admin",assuranceLevel:"aal2",authenticationMethods:[{method:"totp",timestamp:Math.floor(Date.now()/1000)}]};
    const merchantRepository=createPostgresMerchantCatalogRepository(database);await merchantRepository.ensurePrincipal(administrator);
    await database.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1::uuid,'merchant_reviewer','active',$1::uuid,'Isolated designer eligibility test')",[administrator.accountId]);
    const governance=createMerchantCatalogService(merchantRepository,createPostgresPlatformGovernanceRepository(database)),key=randomUUID();
    await governance.transitionStore(administrator,store,{decision:"disable",reason:"测试撤销店铺可用状态",idempotency_key:key},key);
    await expect(t.service().generate(t.h.userId,created.item.id,t.generate())).rejects.toMatchObject({code:"AI_DESIGNER_PRODUCT_UNAVAILABLE"});
    expect((await t.service().generate(t.h.userId,created.item.id,generated)).replayed).toBe(true);
  });
  it.each(["demo","oversized"])("fails a %s model reply and allows only a new explicit turn; a generation gate reserves no credits",async reason=>{
    const t=await setup(),guide=designerGuide();t.engine.guide.mockResolvedValueOnce(reason==="demo"?{...guide,mode:"demo"}:{...guide,generationPrompt:"长".repeat(1801)});
    await t.service().turn(t.h.userId,t.session.id,t.turn());await t.service().runOnce();
    expect((await t.service().get(t.h.userId,t.session.id)).status).toBe("failed");
    await t.service().turn(t.h.userId,t.session.id,t.turn("请设计山脊主题夹克"));await t.service().runOnce();
    const closed=createDesignerSessionService(database,t.h.policies.creative,{engine:t.engine,allowance:t.allowance,generationEnabled:false}),credit=await t.h.credit();
    await expect(closed.generate(t.h.userId,t.session.id,t.generate())).rejects.toMatchObject({code:"AI_DESIGNER_GENERATION_DISABLED"});
    expect(await t.h.credit()).toEqual(credit);
  });
  it("runs the designer queue through the managed HTTP host without manual task dispatch",async()=>{
    const t=await setup(),host=await startAgentAppHost({
      environment:{...agentAppHostEnvironment(t.h.policies),AGENT_APP_DESIGNER_ENABLED:"true",APP_SCHEMA_VERSION:DESIGNER_APP_SCHEMA,AGENT_APP_WORKER_STALE_MS:"120000",API_SHUTDOWN_TIMEOUT_MS:"3000"},
      logger:{info:vi.fn(),warn:vi.fn(),error:vi.fn()},
      openResources:async()=>({...t.h.runtimeOptions(),designer:{engine:t.engine,allowance:t.allowance,generationEnabled:true},preflight:async()=>{},close:async()=>{}}),
    });cleanups.push(()=>host.shutdown());
    await expect.poll(()=>host.snapshot().status).toBe("ready");expect(host.snapshot().schema).toBe(DESIGNER_APP_SCHEMA);
    expect((await fetch(`http://127.0.0.1:${host.address.port}/api/health/ready`)).status).toBe(200);
    const response=await fetch(`http://127.0.0.1:${host.address.port}/api/ai/designer/sessions/${t.session.id}/turns`,{method:"POST",headers:{Authorization:`Bearer ${t.h.userId}`,"Content-Type":"application/json"},body:JSON.stringify(t.turn())});
    expect(response.status).toBe(202);
    await expect.poll(async()=>(await t.service().get(t.h.userId,t.session.id)).version).toBe(2);
    expect(t.engine.guide).toHaveBeenCalledOnce();expect(t.h.creative.createTask).not.toHaveBeenCalled();
  });
  it("persists explicit clearing and does not re-append old attributes over the latest cumulative design",async()=>{
    const t=await setup();
    await t.service().turn(t.h.userId,t.session.id,{...t.turn("做一件红色夹克，刻上山脊"),attributes:{color:"红色",engraving:"山脊"}});await t.service().runOnce();
    t.engine.guide.mockResolvedValueOnce(designerGuide("蓝色"));
    await t.service().turn(t.h.userId,t.session.id,{...t.turn("改为蓝色，去掉刻字，保留剪裁",2),attributes:{color:"红色",engraving:""}});await t.service().runOnce();
    expect(t.engine.guide.mock.calls[1]![0]).toMatchObject({attributes:{color:"红色",engraving:""},previousAttributes:{color:"红色",engraving:"山脊"}});
    t.restart();expect((await t.service().get(t.h.userId,t.session.id)).attributes).toEqual({color:"红色",engraving:""});
    const generated=t.generate(3);await t.service().generate(t.h.userId,t.session.id,generated);
    const input=(await database.query<{input:Record<string,unknown>}>("select input from ai_generation_jobs where id=$1::uuid",[generated.idempotencyKey])).rows[0]!.input;
    expect(input).toMatchObject({creative_agent:{creative:{preferences:{colors:["蓝色"]},constraints:["保留立领和袖口","不印文字"]}}});
    expect(JSON.stringify(input)).not.toContain("红色");
  });
});
