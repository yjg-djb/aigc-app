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
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { createDesignerSessionRoutes } from "../../server/api/routes/designer-session-routes.ts";
import { sendError } from "../../server/api/http.mjs";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const url=process.env.DESIGNER_TEST_DATABASE_URL;
if(url!==undefined&&!["postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app", "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app"].includes(url))throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("persistent designer dialogue → explicit private Creative Agent",()=>{
  let database:Database,admin:Database;
  const name=`designer_${randomUUID().replaceAll("-","")}`,cleanups:(()=>Promise<void>)[]=[];
  beforeAll(async()=>{admin=createPostgresDatabase({connectionString:url!});await admin.query(`create database ${name}`);
    const connection=new URL(url!);connection.pathname=`/${name}`;database=createPostgresDatabase({connectionString:connection.toString()});
    await applyPostgresMigrations(database,designerAppRuntimeMigrations);await installDesignerGenerationSchema(database);},60000);
  afterAll(async()=>{for(const close of cleanups.reverse())await close();await database?.close();if(admin){await admin.query(`drop database if exists ${name}`);await admin.close();}});
  async function setup(maximumCalls=10,generationFlowEnabled=false){
    const h=await agentAppFixture(database);cleanups.push(h.close);
    const engine={guideConfigured:true,guideProvider:"synthetic",guideModel:"designer-test",guide:vi.fn(async (input:Readonly<Record<string,unknown>>)=>{expect(input).toHaveProperty("prompt");return designerGuide();})};
    const allowance={id:randomUUID(),maximumCalls,dailyUserLimit:10,expiresAt:new Date(Date.now()+3600000).toISOString()};
    const make=()=>createDesignerSessionService(database,h.policies.creative,{engine,allowance,generationEnabled:true,generationFlowEnabled});let service=make();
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
  it("retains the admitted garment type when revising a completed design after catalog metadata changes",async()=>{
    const t=await setup(),store=randomUUID(),product=randomUUID(),category=randomUUID();
    await database.query("insert into product_categories(id,name,slug) values($1::uuid,'滑雪服',$2)",[category,category]);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'Revision test store',$3,'merchant','active',clock_timestamp()+interval '1 day')",[store,t.h.userId,store]);
    await database.query(`insert into products(id,store_id,category_id,name,category,base_price,status,catalog_attributes)
      values($1::uuid,$2::uuid,$3::uuid,'滑雪外套','滑雪服',10,'active','{"try_on_slot":"outerwear"}'::jsonb)`,[product,store,category]);
    const created=await t.service().create(t.h.userId,{idempotencyKey:randomUUID(),template:{id:product,productId:product,title:"滑雪外套",productType:"滑雪服"},attributes:{}});
    await t.service().turn(t.h.userId,created.item.id,t.turn());await t.service().runOnce();
    const first=t.generate();await t.service().generate(t.h.userId,created.item.id,first);await t.h.runtime().scheduler.runOnce();
    const original=await t.h.runtime().service.get(t.h.userId,first.idempotencyKey);expect(original.state).toBe("completed");
    const readInput=async(id:string)=>(await database.query<{input:Record<string,unknown>}>("select input from ai_generation_jobs where id=$1::uuid",[id])).rows[0]!.input;
    expect(await readInput(first.idempotencyKey)).toMatchObject({creative_agent:{creative:{product_type:"外套"}}});
    await database.query(`update products set catalog_attributes='{"try_on_slot":"bottom"}'::jsonb where id=$1::uuid`,[product]);
    t.engine.guide.mockResolvedValueOnce(designerGuide("红色"));
    await t.service().turn(t.h.userId,created.item.id,t.turn("只把主色改成红色，其他不变",2));await t.service().runOnce();
    const revision=t.generate(3);await t.service().generate(t.h.userId,created.item.id,revision);
    expect(await readInput(revision.idempotencyKey)).toMatchObject({creative_agent:{creative:{product_type:"外套",preferences:{colors:["红色"]},
      source_task_id:original.design!.taskId,base_brief:expect.any(Object),revision_mode:"cumulative"}}});
    // Historical accepted briefs may omit product_type; the admitted input is authoritative.
    const source=(await database.query<{brief_json:string}>("select brief_json from ai_confirmed_design_sources where generation_id=$1::uuid",[first.idempotencyKey])).rows[0]!;
    expect(JSON.parse(source.brief_json)).not.toHaveProperty("product_type");
    const credit=await t.h.credit();t.restart();
    expect((await t.service().generate(t.h.userId,created.item.id,revision)).replayed).toBe(true);expect(await t.h.credit()).toEqual(credit);
    expect((await t.service().get(t.h.userId,created.item.id)).template.productType).toBe("滑雪服");
    await t.h.runtime().scheduler.runOnce();expect((await t.h.runtime().service.get(t.h.userId,revision.idempotencyKey)).state).toBe("completed");
    expect(t.h.creative.createTask).toHaveBeenCalledTimes(2);
  },30000);
  it("snapshots the product's manufacturing boundary for the designer and compiles it into the generation constraints",async()=>{
    const t=await setup(),store=randomUUID(),product=randomUUID(),category=randomUUID();
    await database.query("insert into product_categories(id,name,slug) values($1::uuid,'T恤',$2)",[category,category]);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'工艺测试店',$3,'merchant','active',clock_timestamp()+interval '1 day')",[store,t.h.userId,store]);
    await database.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1::uuid,$2::uuid,$3::uuid,'落肩短袖','T恤',10,'active')",[product,store,category]);
    await database.query(`insert into manufacturing_profiles(store_id,materials,process,limitations,status)
      values($1::uuid,'["纯棉针织"]','["数码直喷","电脑刺绣"]','["刺绣最多 6 色"]','active')`,[store]);
    await database.query(`insert into product_templates(store_id,product_id,template_key,title,category,base_model,fixed_attributes,editable_attributes,manufacturing_rules,status)
      values($1::uuid,$2::uuid,$3,'落肩短袖定制模板','T恤','TEE-01','[{"key":"fixed_1","label":"版型","value":"宽松落肩"}]','[{"key":"editable_1","label":"印花位置","options":["左胸","后背"]}]',
      '{"allowed_processes":["数码直喷"],"required_materials":["纯棉针织"],"forbidden_changes":["领口罗纹"],"quality_checks":["色牢度"]}','active')`,[store,product,`tee-${product}`]);
    const created=await t.service().create(t.h.userId,{idempotencyKey:randomUUID(),template:{id:product,productId:product,title:"落肩短袖",productType:"T恤"},attributes:{}});
    await t.service().turn(t.h.userId,created.item.id,t.turn());await t.service().runOnce();
    expect(t.engine.guide.mock.calls.at(-1)![0]).toMatchObject({manufacturing:{source:"product_template",verifiedByStore:true,allowedProcesses:["数码直喷"],
      fixedAttributes:[{label:"版型",value:"宽松落肩"}],editableAttributes:[{label:"印花位置",options:["左胸","后背"]}],forbiddenChanges:["领口罗纹"],limitations:["刺绣最多 6 色"]}});
    const first=t.generate();await t.service().generate(t.h.userId,created.item.id,first);
    const input=(await database.query<{input:{creative_agent:{creative:{constraints:string[]}}}}>("select input from ai_generation_jobs where id=$1::uuid",[first.idempotencyKey])).rows[0]!.input;
    expect(input.creative_agent.creative.constraints).toEqual(expect.arrayContaining([
      "生产工艺约束（店铺声明的生产工艺）：图案与装饰只能用数码直喷实现，画面不得出现其他工艺才能做出的效果",
      "不可改变：版型=宽松落肩、领口罗纹","可调整范围：印花位置（左胸、后背）；其他部分保持原样"]));
    // Unpublishing the template falls back to the store's declared processes for the next turn.
    await database.query("update product_templates set status='draft' where product_id=$1::uuid",[product]);
    t.engine.guide.mockResolvedValueOnce(designerGuide("蓝色"));
    await t.service().turn(t.h.userId,created.item.id,t.turn("主色改成蓝色",2));await t.service().runOnce();
    expect(t.engine.guide.mock.calls.at(-1)![0]).toMatchObject({manufacturing:{source:"store_profile",allowedProcesses:["数码直喷","电脑刺绣"]}});
  },30000);
  it("compiles a store-zone composition from the user's choice and the brief, and falls back when the store boundary changed",async()=>{
    const t=await setup(),store=randomUUID(),product=randomUUID(),category=randomUUID();
    await database.query("insert into product_categories(id,name,slug) values($1::uuid,'T恤',$2)",[category,category]);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'合成测试店',$3,'merchant','active',clock_timestamp()+interval '1 day')",[store,t.h.userId,store]);
    await database.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1::uuid,$2::uuid,$3::uuid,'云白重磅T恤','T恤',10,'active')",[product,store,category]);
    await database.query(`insert into manufacturing_profiles(store_id,materials,process,limitations,status)
      values($1::uuid,'["纯棉"]','["数码直喷","电脑刺绣"]','["印花区域不超过 30×40 厘米"]','active')`,[store]);
    const photo={url:"https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/tshirt-01-back.png",sha256:"b".repeat(64)};
    const zones=[{kind:"area",option:"左胸",view:"front",center_x:812,center_y:405,max_width_cm:8,max_height_cm:6,px_per_cm:16.24,processes:["数码直喷"],
        photo:{url:"https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/tshirt-01.png",sha256:"a".repeat(64)}},
      {kind:"area",option:"后背",view:"back",center_x:640,center_y:600,max_width_cm:30,max_height_cm:40,px_per_cm:10,processes:["数码直喷","电脑刺绣"],photo}];
    await database.query(`insert into product_templates(store_id,product_id,template_key,title,category,base_model,fixed_attributes,editable_attributes,manufacturing_rules,status)
      values($1::uuid,$2::uuid,$3,'云白重磅T恤定制模板','T恤','原款','[{"key":"fit","label":"版型","value":"原款版型"}]','[{"key":"pos","label":"图案位置","options":["左胸","后背"]}]',$4::jsonb,'active')`,
      [store,product,`tee-zone-${product}`,JSON.stringify({allowed_processes:["数码直喷","电脑刺绣"],required_materials:["纯棉"],forbidden_changes:["版型"],quality_checks:["色牢度"],design_zones:zones})]);
    const guide=designerGuide("墨蓝"),brief={...guide.brief,designElements:["图案：两座相连的山峰线条"]};
    t.engine.guide.mockResolvedValueOnce({...guide,brief});
    const created=await t.service().create(t.h.userId,{idempotencyKey:randomUUID(),template:{id:product,productId:product,title:"云白重磅T恤",productType:"T恤"},attributes:{}});
    await t.service().turn(t.h.userId,created.item.id,{...t.turn("后背印两座山峰"),attributes:{"定制·图案位置":"后背","定制·工艺":"电脑刺绣"}});await t.service().runOnce();
    const designerInput=t.engine.guide.mock.calls.at(-1)![0] as Record<string,unknown>;
    expect(designerInput.manufacturing).toMatchObject({compositionPositions:["左胸","后背"]});
    // The style library comes with zone products, filtered by the zones' processes (2026-10-20).
    expect(designerInput.styleOptions).toEqual(expect.arrayContaining([{name:"复古徽章",summary:expect.any(String),processes:["数码直喷","电脑刺绣"],maxColors:4}]));
    expect(JSON.stringify(designerInput)).not.toContain("center_x");  // The designer model never receives zone pixels.
    const first=t.generate();await t.service().generate(t.h.userId,created.item.id,first);
    const job=async(id:string)=>(await database.query<{input:{creative_agent:{image?:{composition?:Record<string,unknown>}}}}>("select input from ai_generation_jobs where id=$1::uuid",[id])).rows[0]!.input;
    expect((await job(first.idempotencyKey)).creative_agent.image?.composition).toMatchObject({process:"电脑刺绣",photo,
      zone:{option:"后背",kind:"area",view:"back"},artwork:{background:"white",prompt:expect.stringContaining("两座相连的山峰线条")}});
    // The store edits the template after the designer turn: the next generation keeps the whole-image path.
    t.engine.guide.mockResolvedValueOnce({...guide,brief});
    await t.service().turn(t.h.userId,created.item.id,{...t.turn("颜色不变",2),attributes:{"定制·图案位置":"后背"}});await t.service().runOnce();
    await database.query("update product_templates set manufacturing_rules=manufacturing_rules||'{\"forbidden_changes\":[\"版型\",\"领口\"]}'::jsonb where product_id=$1::uuid",[product]);
    const second=t.generate(3);await expect(t.service().generate(t.h.userId,created.item.id,second)).rejects.toMatchObject({code:"AI_DESIGNER_GUIDANCE_REQUIRED",statusCode:409});
    expect((await database.query("select id from ai_generation_jobs where id=$1::uuid",[second.idempotencyKey])).rows).toHaveLength(0);
    expect(await t.service().get(t.h.userId,created.item.id)).toMatchObject({version:4,design:{status:"needs_clarification"}});
    const routing=async(id:string)=>(await database.query<{snapshot:{compositionRouting:unknown}}>("select snapshot from ai_designer_generations where id=$1::uuid",[id])).rows[0]!.snapshot.compositionRouting;
    expect(await routing(first.idempotencyKey)).toEqual({version:1,mode:"composition",reason:"STORE_MEASURED_ZONE"});
    expect((await database.query("select id from ai_designer_generations where id=$1::uuid",[second.idempotencyKey])).rows).toHaveLength(0);
  },30000);
  async function setupRing(generationFlowEnabled=false){
    const t=await setup(50,generationFlowEnabled),store=randomUUID(),product=randomUUID(),category=randomUUID();
    await database.query("insert into product_categories(id,name,slug) values($1::uuid,'戒指',$2)",[category,category]);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'刻字回归店',$3,'merchant','active',clock_timestamp()+interval '1 day')",[store,t.h.userId,store]);
    await database.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1::uuid,$2::uuid,$3::uuid,'交叠戒指','戒指',10,'active')",[product,store,category]);
    await database.query(`insert into manufacturing_profiles(store_id,materials,process,limitations,status)
      values($1::uuid,'["925 银"]','["激光刻字"]','["不改变主体结构"]','active')`,[store]);
    const zone={kind:"band",option:"内侧",side:"inner",view:"front",center_x:575,center_y:586,radius_x:350,radius_y:158,
      max_characters:10,max_arc_degrees:50,letter_height_mm:1,letter_height_px:36,processes:["激光刻字"],
      photo:{url:"https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/ring-05.png",sha256:"a".repeat(64)}};
    await database.query(`insert into product_templates(store_id,product_id,template_key,title,category,base_model,fixed_attributes,editable_attributes,manufacturing_rules,status)
      values($1::uuid,$2::uuid,$3,'戒指定制','戒指','原款','[]',$4::jsonb,$5::jsonb,'active')`,[store,product,`ring-${product}`,
      JSON.stringify([{label:"刻字位置",options:["内侧","外侧"]},{label:"刻字字体",options:["无衬线","手写"]}]),
      JSON.stringify({allowed_processes:["激光刻字"],required_materials:["925 银"],forbidden_changes:["戒圈结构"],design_zones:[zone]})]);
    const prompt="内侧无衬线刻字平安，保持原戒圈结构",guide=designerGuide();
    const sans={id:"sans",title:"无衬线刻字",summary:"清晰",keywords:["无衬线"],palette:["银色"],
      designMoves:["刻字：平安","刻字字体：无衬线","位置：内侧"],generationPrompt:prompt};
    const hand={...sans,id:"hand",title:"手写刻字",designMoves:["刻字：安宁","刻字字体：手写","位置：内侧"],generationPrompt:"内侧手写刻字安宁，保持原戒圈结构"};
    const outer={...sans,id:"outer",title:"外侧刻字",designMoves:["刻字：平安","刻字字体：无衬线","位置：外侧"],generationPrompt:"外侧无衬线刻字平安，保持原戒圈结构"};
    const ready={...guide,brief:{...guide.brief,theme:"戒指刻字",style:"简约",colors:["银色"],useCase:"纪念戒指",constraints:["保留原戒圈结构"],personalization:["刻字：平安"],designElements:["位置：内侧","刻字字体：无衬线"]},concepts:[sans],generationPrompt:prompt};
    const created=await t.service().create(t.h.userId,{idempotencyKey:randomUUID(),template:{id:product,productId:product,title:"交叠戒指",productType:"戒指"},attributes:{}});
    const sessionId=created.item.id;
    async function legacy(concept:typeof sans){
      t.engine.guide.mockResolvedValueOnce(ready);
      await t.service().turn(t.h.userId,sessionId,t.turn("刻上平安"));await t.service().runOnce();
      // Simulate a ready conversation persisted by the older server. Do not
      // rewrite its immutable paid-task evidence or manufacture a model call.
      const old={...ready,concepts:[sans,hand,outer]};
      await database.query("update ai_designer_sessions set design=$2::jsonb where id=$1::uuid",[sessionId,JSON.stringify(old)]);
      return {...t.generate(),conceptId:concept.id};
    }
    return {t,store,product,sessionId,ready,sans,hand,outer,legacy};
  }
  it("keeps a usable direction when other offered fonts or positions are unavailable",async()=>{
    const {t,sessionId,ready,sans,hand,outer}=await setupRing(true),credit=await t.h.credit();
    t.engine.guide.mockResolvedValueOnce({...ready,concepts:[sans,hand,outer]});
    const turn={...t.turn("刻上平安，看看不同方案"),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion,directions:true as const}};
    await t.service().turn(t.h.userId,sessionId,turn);await t.service().runOnce();
    const waiting=await t.service().get(t.h.userId,sessionId);
    expect(waiting.design?.status).toBe("ready_to_generate");
    expect(waiting.design?.concepts.map(item=>item.id)).toEqual(["sans"]);
    expect(waiting.design?.reply).toContain("其余方案暂不能按原要求完成");
    expect(waiting.generationIntent?.state).toBe("needs_clarification");
    expect(JSON.stringify(waiting)).not.toContain("_providerResult");
    expect((await database.query<{result:{_providerResult:{concepts:unknown[]}}}>("select result from ai_designer_turns where id=$1::uuid",[turn.idempotencyKey])).rows[0]?.result._providerResult.concepts).toHaveLength(3);
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
    expect(await t.h.credit()).toEqual(credit);
    const chosen={...t.generate(),conceptId:"sans"};
    await t.service().generate(t.h.userId,sessionId,chosen);
    const job=(await database.query<{input:{creative_agent:{image:{composition:unknown}}}}>("select input from ai_generation_jobs where id=$1::uuid",[chosen.idempotencyKey])).rows[0]!;
    expect(job.input.creative_agent.image.composition).toMatchObject({zone:{option:"内侧"},lettering:{text:"平安",font:"smiley-sans"}});
    expect((await t.service().generate(t.h.userId,sessionId,chosen)).replayed).toBe(true);
  },30000);

  it.each(["font","position","length"])("explains a known %s limit in dialogue without reserving an image credit",async(kind)=>{
    const {t,sessionId,ready}=await setupRing(true),credit=await t.h.credit();
    const brief={...ready.brief,personalization:[`刻字：${kind==="length"?"安".repeat(11):"平安"}`],
      designElements:[`位置：${kind==="position"?"外侧":"内侧"}`,`刻字字体：${kind==="font"?"手写":"无衬线"}`]};
    t.engine.guide.mockResolvedValueOnce({...ready,brief});
    const turn={...t.turn("刻字"),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}};
    await t.service().turn(t.h.userId,sessionId,turn);await t.service().runOnce();
    const current=await t.service().get(t.h.userId,sessionId);
    expect(current).toMatchObject({version:2,status:"idle",design:{status:"needs_clarification",concepts:[],generationPrompt:""},generationIntent:{state:"needs_clarification",taskId:null}});
    expect(current.messages.at(-1)?.content).toContain(current.design!.nextQuestion);
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
    expect((await database.query("select generation_id from ai_credit_reservations where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
    expect(await t.h.credit()).toEqual(credit);
    t.restart();await t.service().runOnce();expect(t.engine.guide).toHaveBeenCalledOnce();
  },30000);

  it("commits legacy-choice guidance once, rejects changed replays and continues after a new dialogue turn",async()=>{
    const {t,sessionId,ready,hand,product,legacy}=await setupRing(),credit=await t.h.credit(),request=await legacy(hand);
    await expect(t.service().generate(t.h.userId,sessionId,request)).rejects.toMatchObject({code:"AI_DESIGNER_GUIDANCE_REQUIRED",statusCode:409});
    const first=await t.service().get(t.h.userId,sessionId);
    expect(first).toMatchObject({version:3,design:{status:"needs_clarification"}});
    expect(first.messages.at(-1)?.content).toContain("无衬线");
    expect(first.messages.at(-1)?.id).toMatch(/^[0-9a-f-]{36}:assistant$/u);
    expect(JSON.stringify(first)).not.toMatch(/_generationGuidance|fingerprint|_providerResult/u);
    t.restart();
    await expect(t.service().generate(t.h.userId,sessionId,request)).rejects.toMatchObject({code:"AI_DESIGNER_GUIDANCE_REQUIRED"});
    expect(await t.service().get(t.h.userId,sessionId)).toEqual(first);
    await expect(t.service().generate(t.h.userId,sessionId,{...request,conceptId:"outer"})).rejects.toMatchObject({code:"AI_DESIGNER_IDEMPOTENCY_CONFLICT"});
    const other=await t.service().create(t.h.userId,{idempotencyKey:randomUUID(),template:{id:product,productId:product,title:"戒指",productType:"戒指"},attributes:{}});
    await expect(t.service().generate(t.h.userId,other.item.id,request)).rejects.toMatchObject({code:"AI_DESIGNER_IDEMPOTENCY_CONFLICT"});
    expect(await t.h.credit()).toEqual(credit);
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
    t.engine.guide.mockResolvedValueOnce(ready);
    await t.service().turn(t.h.userId,sessionId,t.turn("改用无衬线",3));await t.service().runOnce();
    const resumed=await t.service().get(t.h.userId,sessionId);
    expect(resumed.version).toBe(4);expect(resumed.design?.status).toBe("ready_to_generate");
    expect(resumed.messages).toEqual(expect.arrayContaining([first.messages.at(-1)]));
    await t.service().generate(t.h.userId,sessionId,{...t.generate(4),conceptId:"sans"});
  },30000);

  it("scopes refusal UUIDs to an account without exposing another account or breaking successful task replays",async()=>{
    const a=await setupRing(),b=await setupRing(),c=await setupRing(),shared=randomUUID();
    const first={...await a.legacy(a.hand),idempotencyKey:shared},second={...await b.legacy(b.outer),idempotencyKey:shared};
    await expect(a.t.service().generate(a.t.h.userId,a.sessionId,first)).rejects.toMatchObject({code:"AI_DESIGNER_GUIDANCE_REQUIRED"});
    await expect(b.t.service().generate(b.t.h.userId,b.sessionId,second)).rejects.toMatchObject({code:"AI_DESIGNER_GUIDANCE_REQUIRED"});
    expect((await a.t.service().get(a.t.h.userId,a.sessionId)).messages.at(-1)?.content).toContain("字体");
    expect((await b.t.service().get(b.t.h.userId,b.sessionId)).messages.at(-1)?.content).toContain("位置");
    c.t.engine.guide.mockResolvedValueOnce(c.ready);await c.t.service().turn(c.t.h.userId,c.sessionId,c.t.turn("刻平安"));await c.t.service().runOnce();
    const successful={...c.t.generate(),idempotencyKey:shared,conceptId:"sans"};
    await c.t.service().generate(c.t.h.userId,c.sessionId,successful);
    expect((await c.t.service().generate(c.t.h.userId,c.sessionId,successful)).replayed).toBe(true);
    await expect(a.t.service().generate(a.t.h.userId,a.sessionId,first)).rejects.toMatchObject({code:"AI_DESIGNER_GUIDANCE_REQUIRED"});
    await expect(b.t.service().generate(b.t.h.userId,b.sessionId,second)).rejects.toMatchObject({code:"AI_DESIGNER_GUIDANCE_REQUIRED"});
    await expect(a.t.service().generate(a.t.h.userId,a.sessionId,{...first,conceptId:"sans"})).rejects.toMatchObject({code:"AI_DESIGNER_IDEMPOTENCY_CONFLICT"});
  },30000);

  it("bounds refusal storage and public messages while ordinary dialogue remains available",async()=>{
    const {t,sessionId,ready,hand,legacy}=await setupRing(),request=await legacy(hand);
    const records=Array.from({length:256},()=>({requestId:randomUUID(),fingerprint:"f".repeat(64),version:2,reason:"FONT_NOT_INSTALLED",content:"请选择可用字体",createdAt:"2026-01-01T00:00:00.000Z"}));
    await database.query("update ai_designer_sessions set design=design||$2::jsonb where id=$1::uuid",[sessionId,JSON.stringify({_generationGuidance:{version:1,records}})]);
    await expect(t.service().generate(t.h.userId,sessionId,request)).rejects.toMatchObject({code:"AI_DESIGNER_GUIDANCE_HISTORY_FULL",statusCode:409});
    const current=await t.service().get(t.h.userId,sessionId);expect(current.messages).toHaveLength(200);expect(current.version).toBe(2);
    t.engine.guide.mockResolvedValueOnce(ready);await t.service().turn(t.h.userId,sessionId,t.turn("改成无衬线",2));await t.service().runOnce();
    expect((await t.service().get(t.h.userId,sessionId)).version).toBe(3);
    expect((await database.query<{count:number}>("select jsonb_array_length(design->'_generationGuidance'->'records') count from ai_designer_sessions where id=$1::uuid",[sessionId])).rows[0]?.count).toBe(256);
    await t.service().generate(t.h.userId,sessionId,{...t.generate(3),conceptId:"sans"});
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
  it("rejects an unsupported continuation without enqueueing a dialogue or reserving credits",async()=>{
    const t=await setup(),credit=await t.h.credit();
    await expect(t.service().turn(t.h.userId,t.session.id,{...t.turn(),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}})).rejects.toMatchObject({code:"AI_DESIGNER_GENERATION_FLOW_UNAVAILABLE"});
    expect(await t.h.credit()).toEqual(credit);expect((await t.service().get(t.h.userId,t.session.id)).messages).toHaveLength(0);
  });
  it("waits for the user's pick when the designer offers directions, then generates the chosen one only",async()=>{
    // 2026-10-20: a vague request gets 2-3 directions in different styles; nothing is drawn or charged until one is picked.
    const t=await setup(10,true),guide=designerGuide(),credit=await t.h.credit();
    const direction=(id:string,style:string,prompt:string)=>({id,title:style,summary:"适合这个主题",keywords:["对比"],palette:["墨黑"],designMoves:[`风格：${style}`],generationPrompt:prompt});
    t.engine.guide.mockResolvedValueOnce({...guide,concepts:[direction("direction-1","极简线描","极简线描的山脊夹克"),direction("direction-2","复古徽章","复古徽章的山脊夹克")]});
    const turn={...t.turn("帮我设计得好看点"),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion,directions:true as const}};
    await t.service().turn(t.h.userId,t.session.id,turn);await t.service().runOnce();
    expect(t.engine.guide.mock.calls.at(-1)![0]).toMatchObject({directionChoice:true});
    const waiting=await t.service().get(t.h.userId,t.session.id);
    expect(waiting.generationIntent).toEqual({id:turn.idempotencyKey,state:"needs_clarification",taskId:null,failureCode:null});
    expect(waiting.design?.concepts.map(item=>item.id)).toEqual(["direction-1","direction-2"]);
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
    expect(await t.h.credit()).toEqual(credit);
    const picked={...t.generate(),conceptId:"direction-2"};
    await t.service().generate(t.h.userId,t.session.id,picked);
    const jobs=await database.query<{id:string;input:unknown}>("select id,input from ai_generation_jobs where user_id=$1::uuid",[t.h.userId]);
    expect(jobs.rows.map(row=>row.id)).toEqual([picked.idempotencyKey]);
    expect(JSON.stringify(jobs.rows[0]!.input)).toContain("复古徽章的山脊夹克");
    expect(JSON.stringify(jobs.rows[0]!.input)).not.toContain("极简线描的山脊夹克");
  },30000);
  it("keeps an older APP's turn with several directions generating the first one directly",async()=>{
    // An APP without direction cards never sends directions:true; it must not be left waiting for a pick it cannot make.
    const t=await setup(10,true),guide=designerGuide();
    const direction=(id:string,prompt:string)=>({id,title:id,summary:"适合",keywords:["对比"],palette:["墨黑"],designMoves:["风格：极简线描"],generationPrompt:prompt});
    t.engine.guide.mockResolvedValueOnce({...guide,concepts:[direction("direction-1","第一个方向"),direction("direction-2","第二个方向")]});
    const turn={...t.turn("帮我设计得好看点"),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}};
    await t.service().turn(t.h.userId,t.session.id,turn);await t.service().runOnce();
    expect(t.engine.guide.mock.calls.at(-1)![0]).not.toHaveProperty("directionChoice");
    expect((await t.service().get(t.h.userId,t.session.id)).generationIntent).toMatchObject({state:"admitted",taskId:turn.idempotencyKey});
    await expect(t.service().turn(t.h.userId,t.session.id,{...t.turn("再改",2),generation:{expectedPriceVersion:"x",directions:false}}))
      .rejects.toMatchObject({code:"AI_DESIGNER_INPUT_INVALID"});
  },30000);
  it("persists one explicit intent and admits generation without a second client POST",async()=>{
    const t=await setup(10,true),turn={...t.turn(),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}};
    const receipts=await Promise.all([t.service().turn(t.h.userId,t.session.id,turn),t.service().turn(t.h.userId,t.session.id,turn)]);
    expect(receipts.map(r=>r.replayed).sort()).toEqual([false,true]);
    expect(receipts[0]?.item).toMatchObject({generationContinuationEnabled:true,generationIntent:{id:turn.idempotencyKey,state:"pending",taskId:null,failureCode:null}});
    await Promise.all([t.service().runOnce(),t.service().runOnce()]);
    expect(t.engine.guide).toHaveBeenCalledOnce();
    expect((await t.service().get(t.h.userId,t.session.id)).generationIntent).toEqual({id:turn.idempotencyKey,state:"admitted",taskId:turn.idempotencyKey,failureCode:null});
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(1);
    t.restart();await t.service().runOnce();expect(t.engine.guide).toHaveBeenCalledOnce();
    await t.h.runtime().scheduler.runOnce();expect(t.h.creative.createTask).toHaveBeenCalledOnce();
    expect((await t.h.runtime().service.get(t.h.userId,turn.idempotencyKey)).state).toBe("completed");
  },30000);
  it.each([false,true])("keeps native negative-appearance wording through dialogue admission and settlement (qualified mark: %s)",async qualified=>{
    const t=await setup(10,true),credit=await t.h.credit(),guide=designerGuide();
    const prompt="保持灰色T恤版型，左胸使用原创白色几何山峰，无文字、无商标感、无复杂细节。"+(qualified?"但要仿制品牌商标。":""); // v7 (user-approved 2026-10-03) reviews explicit deceptive conduct, not a plain "keep the mark".
    t.engine.guide.mockResolvedValueOnce({...guide,generationPrompt:prompt,brief:{...guide.brief,designElements:["原创几何山峰"],constraints:["无文字、无商标感、无复杂细节"]}});
    const turn={...t.turn("左胸加入原创白色几何山峰"),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}};
    expect((await t.request(`/${t.session.id}/turns`,turn)).status).toBe(202);
    await t.service().runOnce();
    const restored=await t.request(`/${t.session.id}`);expect(restored.status).toBe(200);
    const current=await restored.json();
    const jobs=await database.query<{id:string;input:unknown}>("select id,input from ai_generation_jobs where user_id=$1::uuid",[t.h.userId]);
    expect(t.engine.guide).toHaveBeenCalledOnce();
    if(qualified){
      expect(current.generationIntent).toMatchObject({state:"rejected",taskId:null,failureCode:"AI_AGENT_INPUT_REVIEW_REQUIRED"});
      expect(jobs.rows).toHaveLength(0);expect(await t.h.credit()).toEqual(credit);
      expect(t.h.creative.createTask).not.toHaveBeenCalled();return;
    }
    expect(current.generationIntent).toMatchObject({state:"admitted",taskId:turn.idempotencyKey,failureCode:null});
    expect(jobs.rows).toHaveLength(1);expect(JSON.stringify(jobs.rows[0]!.input)).toContain(prompt);
    expect(await t.h.credit()).toMatchObject({reserved_credits:1,lifetime_charged_credits:0});
    const replay=await t.request(`/${t.session.id}/turns`,turn);
    expect((await replay.json()).replayed).toBe(true);
    t.restart();await t.service().runOnce();await t.h.runtime().scheduler.runOnce();
    const task=await t.h.runtime().service.get(t.h.userId,turn.idempotencyKey);
    expect(task.state).toBe("completed");expect((await t.h.request(task.assets[0]!.contentPath)).status).toBe(200);
    expect(t.engine.guide).toHaveBeenCalledOnce();expect(t.h.creative.createTask).toHaveBeenCalledOnce();
    const settled=await t.h.credit();expect(settled).toMatchObject({reserved_credits:0,lifetime_charged_credits:1});
    await t.h.runtime().scheduler.runOnce();expect(await t.h.credit()).toEqual(settled);
    expect(t.h.creative.createTask).toHaveBeenCalledOnce();
  },30000);
  it("recovers after dialogue commit without repeating the model and rolls back uncertain admission atomically",async()=>{
    const t=await setup(10,true),repository=createPostgresDesignerRepository(database,false,true),credit=await t.h.credit();
    const turn={...t.turn(),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}};
    await t.service().turn(t.h.userId,t.session.id,turn);
    const claim=(await repository.claim(t.allowance,"synthetic","designer-test"))!;
    await repository.finish(claim,await t.engine.guide(claim.input));
    await expect(t.service().turn(t.h.userId,t.session.id,t.turn("不能越过还未受理的生成",2))).rejects.toMatchObject({code:"AI_DESIGNER_GENERATION_PENDING"});
    await expect(repository.continueGeneration({allowanceId:t.allowance.id,provider:"synthetic",model:"designer-test",scopeHash:t.h.policies.creative.scopeHash},async(owner,tx,command)=>{
      const scoped:Database={query:(sql,p)=>tx.query(sql,p),run:work=>work(tx),health:()=>database.health(),close:async()=>{}};
      await createPostgresAgentAppTaskRepository(scoped).admit(owner,command,t.h.policies.creative);
      throw Error("synthetic admission transaction uncertainty");
    })).rejects.toThrow("synthetic admission");
    expect(await t.h.credit()).toEqual(credit);expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
    expect((await t.service().get(t.h.userId,t.session.id)).generationIntent?.state).toBe("pending");
    t.restart();await Promise.all([t.service().runOnce(),t.service().runOnce()]);
    expect(t.engine.guide).toHaveBeenCalledOnce();expect((await t.service().get(t.h.userId,t.session.id)).generationIntent?.state).toBe("admitted");
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(1);
  });
  it("isolates continuation by the captured runtime scope and original dialogue binding",async()=>{
    const t=await setup(10,true),repository=createPostgresDesignerRepository(database,false,true),credit=await t.h.credit();
    const turn={...t.turn(),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}};
    await t.service().turn(t.h.userId,t.session.id,turn);
    const claim=(await repository.claim(t.allowance,"synthetic","designer-test"))!;
    await repository.finish(claim,await t.engine.guide(claim.input));
    const binding={allowanceId:t.allowance.id,provider:"synthetic",model:"designer-test",scopeHash:t.h.policies.creative.scopeHash};
    const admit=vi.fn(async()=>{throw Error("unmatched continuation must not admit");});
    for(const override of [{scopeHash:"e".repeat(64)},{allowanceId:randomUUID()},{provider:"another-provider"},{model:"another-model"}]){
      expect(await repository.continueGeneration({...binding,...override},admit)).toBe(false);
    }
    expect(admit).not.toHaveBeenCalled();expect(await t.h.credit()).toEqual(credit);
    expect((await t.service().get(t.h.userId,t.session.id)).generationIntent?.state).toBe("pending");
    await expect(database.query("update designer_generation.intents set scope_hash=$2 where id=$1::uuid",[turn.idempotencyKey,"d".repeat(64)])).rejects.toThrow("AI_DESIGNER_INTENT_IMMUTABLE");
    await t.service().runOnce();
    expect((await t.service().get(t.h.userId,t.session.id)).generationIntent?.state).toBe("admitted");
    expect(t.engine.guide).toHaveBeenCalledOnce();
  });
  it.each(["price","safety","clarification","dialogue"])("ends %s without image credit reservation or automatic model retry",async(reason)=>{
    const t=await setup(10,true),credit=await t.h.credit(),guide=designerGuide();
    if(reason==="safety")t.engine.guide.mockResolvedValueOnce({...guide,generationPrompt:"高仿品牌logo"});
    if(reason==="clarification")t.engine.guide.mockResolvedValueOnce({...guide,status:"needs_clarification",concepts:[],generationPrompt:"",nextQuestion:"需要什么颜色？",missingFields:["color"]});
    if(reason==="dialogue")t.engine.guide.mockRejectedValueOnce(Error("synthetic uncertain dialogue"));
    const turn={...t.turn(),generation:{expectedPriceVersion:reason==="price"?"stale-price":t.h.policies.creative.priceVersion}};
    await t.service().turn(t.h.userId,t.session.id,turn);await t.service().runOnce();
    const intent=(await t.service().get(t.h.userId,t.session.id)).generationIntent;
    expect(intent).toMatchObject({id:turn.idempotencyKey,state:reason==="clarification"?"needs_clarification":"rejected",taskId:null});
    if(reason==="price")expect(intent?.failureCode).toBe("AI_AGENT_APP_PRICE_CHANGED");
    if(reason==="safety")expect(intent?.failureCode).toBe("AI_AGENT_INPUT_REVIEW_REQUIRED");
    if(reason==="dialogue")expect(intent?.failureCode).toBe("AI_DESIGNER_OUTCOME_UNKNOWN");
    if(reason==="clarification")expect(intent?.failureCode).toBeNull();
    expect(await t.h.credit()).toEqual(credit);expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
    t.restart();await t.service().runOnce();expect((await t.service().turn(t.h.userId,t.session.id,turn)).replayed).toBe(true);
    expect(t.engine.guide).toHaveBeenCalledOnce();expect(t.h.creative.createTask).not.toHaveBeenCalled();
  });
  it("records a closed generation gate as a terminal refusal and does not spend automatically when reopened",async()=>{
    const t=await setup(10,true),credit=await t.h.credit();
    const closed=createDesignerSessionService(database,t.h.policies.creative,{engine:t.engine,allowance:t.allowance,generationEnabled:false,generationFlowEnabled:true});
    const turn={...t.turn(),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}};
    await closed.turn(t.h.userId,t.session.id,turn);await closed.runOnce();
    expect((await closed.get(t.h.userId,t.session.id)).generationIntent).toMatchObject({state:"rejected",failureCode:"AI_DESIGNER_GENERATION_DISABLED",taskId:null});
    await t.service().runOnce();expect(t.engine.guide).toHaveBeenCalledOnce();expect(await t.h.credit()).toEqual(credit);
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
    await expect(database.query("update designer_generation.intents set state='pending',failure_code=null where id=$1::uuid",[turn.idempotencyKey])).rejects.toThrow("AI_DESIGNER_INTENT_IMMUTABLE");
    await expect(t.service().turn(t.h.userId,t.session.id,{...turn,generation:{expectedPriceVersion:"a-new-price"}})).rejects.toMatchObject({code:"AI_DESIGNER_IDEMPOTENCY_CONFLICT"});
  });
  it("does not let legacy generation replace a pending intent's acknowledged price or revive its refusal",async()=>{
    const t=await setup(10,true),repository=createPostgresDesignerRepository(database,false,true),credit=await t.h.credit();
    const turn={...t.turn(),generation:{expectedPriceVersion:"stale-price"}};
    await t.service().turn(t.h.userId,t.session.id,turn);
    const claim=(await repository.claim(t.allowance,"synthetic","designer-test"))!;
    await repository.finish(claim,await t.engine.guide(claim.input));
    const replacement={...t.generate(),idempotencyKey:turn.idempotencyKey};
    await expect(t.service().generate(t.h.userId,t.session.id,replacement)).rejects.toMatchObject({code:"AI_DESIGNER_GENERATION_PENDING"});
    await t.service().runOnce();
    expect((await t.service().get(t.h.userId,t.session.id)).generationIntent).toMatchObject({state:"rejected",failureCode:"AI_AGENT_APP_PRICE_CHANGED",taskId:null});
    await expect(t.service().generate(t.h.userId,t.session.id,replacement)).rejects.toMatchObject({code:"AI_DESIGNER_IDEMPOTENCY_CONFLICT"});
    expect(await t.h.credit()).toEqual(credit);
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
  });
  it("replays the admitted intent receipt and only a fresh explicit turn can acknowledge a new price",async()=>{
    const t=await setup(10,true),first={...t.turn(),generation:{expectedPriceVersion:"stale-price"}};
    await t.service().turn(t.h.userId,t.session.id,first);await t.service().runOnce();
    const next={...t.turn("我确认现在的价格，继续灰色设计",2),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}};
    await t.service().turn(t.h.userId,t.session.id,next);await t.service().runOnce();
    const replay={...t.generate(3),idempotencyKey:next.idempotencyKey};
    expect((await t.service().generate(t.h.userId,t.session.id,replay)).replayed).toBe(true);
    await expect(t.service().generate(t.h.userId,t.session.id,{...replay,expectedPriceVersion:"another-price"})).rejects.toMatchObject({code:"AI_DESIGNER_IDEMPOTENCY_CONFLICT"});
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toEqual([{id:next.idempotencyKey}]);
    expect(t.engine.guide).toHaveBeenCalledTimes(2);
  });
  it("never converts an old dialogue-only turn into a paid request after capability is enabled or restored",async()=>{
    const t=await setup(10,true),credit=await t.h.credit();
    const old=createDesignerSessionService(database,t.h.policies.creative,{engine:t.engine,allowance:t.allowance,generationEnabled:true});
    await old.turn(t.h.userId,t.session.id,t.turn());await old.runOnce();
    t.restart();await t.service().runOnce();await t.service().runOnce();
    expect((await t.service().get(t.h.userId,t.session.id)).generationIntent).toBeNull();
    expect(await t.h.credit()).toEqual(credit);expect(t.engine.guide).toHaveBeenCalledOnce();
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
  });
  it("ends clarification without image admission and accepts a subsequent explicit answer",async()=>{
    const t=await setup(10,true),guide=designerGuide(),credit=await t.h.credit();
    t.engine.guide.mockResolvedValueOnce({...guide,status:"needs_clarification",concepts:[],generationPrompt:"",nextQuestion:"需要什么颜色？",missingFields:["color"]});
    const first={...t.turn(),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}};
    await t.service().turn(t.h.userId,t.session.id,first);await t.service().runOnce();
    expect((await t.service().get(t.h.userId,t.session.id)).generationIntent?.state).toBe("needs_clarification");
    expect(await t.h.credit()).toEqual(credit);
    const answer={...t.turn("灰色",2),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}};
    await t.service().turn(t.h.userId,t.session.id,answer);await t.service().runOnce();
    expect((await t.service().get(t.h.userId,t.session.id)).generationIntent).toMatchObject({state:"admitted",taskId:answer.idempotencyKey});
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toEqual([{id:answer.idempotencyKey}]);
  });
  it("rejects a completed intent when credits expired before image admission and never revives it after renewal",async()=>{
    const t=await setup(10,true),repository=createPostgresDesignerRepository(database,false,true);
    await database.query("insert into ai_credit_accounts(user_id) values($1::uuid) on conflict do nothing",[t.h.userId]);
    const credit=await t.h.credit();
    const turn={...t.turn(),generation:{expectedPriceVersion:t.h.policies.creative.priceVersion}};
    await t.service().turn(t.h.userId,t.session.id,turn);
    const claim=(await repository.claim(t.allowance,"synthetic","designer-test"))!;
    await repository.finish(claim,await t.engine.guide(claim.input));
    await database.query("update ai_credit_accounts set cycle_ends_at=clock_timestamp()-interval '1 second' where user_id=$1::uuid",[t.h.userId]);
    await t.service().runOnce();
    expect((await t.service().get(t.h.userId,t.session.id)).generationIntent).toMatchObject({state:"rejected",failureCode:"AI_CREDITS_EXPIRED",taskId:null});
    await database.query("update ai_credit_accounts set cycle_ends_at=clock_timestamp()+interval '1 day' where user_id=$1::uuid",[t.h.userId]);
    t.restart();await t.service().runOnce();
    expect(await t.h.credit()).toEqual(credit);
    expect((await database.query("select id from ai_generation_jobs where user_id=$1::uuid",[t.h.userId])).rows).toHaveLength(0);
  });
});
