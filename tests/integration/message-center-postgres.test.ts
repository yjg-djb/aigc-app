// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { createMessageCenterRepository } from "../../server/storage/postgres/message-center-repository.ts";
import { installMessageCenterSchema } from "../../server/storage/postgres/message-center-schema.ts";
import { inboxQuery } from "../../server/context/message-center.ts";
import { createMessageCenterRoutes } from "../../server/api/routes/message-center-routes.ts";
import { createMessageCenterService } from "../../server/orchestration/message-center-service.ts";
import { readJsonBody, send, sendError } from "../../server/api/http.mjs";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createMessageCenterRepository as createMobileMessages } from "../../apps/mobile/src/shared/messages/messageCenterRepository.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { dispatchNotificationOutbox } from "../../server/storage/postgres/notification-outbox-dispatcher.ts";
import type { Database } from "../../server/core/database.ts";

const url=process.env.TEST_DATABASE_URL, suite=url?describe:describe.skip;
suite.sequential("message center: real PostgreSQL and typed mobile HTTP", () => {
  const db=createPostgresDatabase({connectionString:url || "postgres://127.0.0.1/unused",maxConnections:6});
  const repo=createMessageCenterRepository(db), a=randomUUID(), b=randomUUID(), c=randomUUID(), work=randomUUID(), privateWork=randomUUID();
  let conversation="", http: ReturnType<typeof createServer>, base="";
  const query=(actor:string,filter="all",cursor?:string|null,limit=30)=>inboxQuery(new URLSearchParams({filter,limit:String(limit),...(cursor?{cursor}:{})}),actor);
  beforeAll(async () => {
    if(!url || !["127.0.0.1","localhost"].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith("message_center_test")) throw Error("Dedicated loopback message_center_test database required");
    await applyPostgresMigrations(db,privateStorageCandidateMigrations);
    await installMessageCenterSchema(db);
    for(const [id,name] of [[a,"客户甲"],[b,"创作者乙"],[c,"无关账号"]]) await db.query("insert into profiles(id,display_name) values($1,$2)",[id,name]);
    await db.query("insert into creation_projects(id,user_id,public_title,publication_status,visibility) values($1,$2,'定制外套','published','public'),($3,$2,'私有作品','draft','private')",[work,b,privateWork]);
    const route=createMessageCenterRoutes({service:createMessageCenterService(repo),readJsonBody,send,authenticate:async req=>{
      const id=req.headers.authorization?.replace('Bearer ','');
      if(![a,b,c].includes(id??''))throw Object.assign(Error('Unauthorized'),{statusCode:401,code:'UNAUTHORIZED'});
      return {accountId:id} as IdentityPrincipal;
    }});
    http=createServer(async(req,res)=>{res.setHeader('X-Request-Id','message-integration-request');try{if(!await route({req,res,url:new URL(req.url??'/',base)}))send(res,404,{});}catch(error){sendError(res,error);}});
    await new Promise<void>(yes=>http.listen(0,'127.0.0.1',yes));base=`http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  },60000);
  afterAll(async()=>{if(http)await new Promise<void>(yes=>http.close(()=>yes()));await db.close();});

  it("installs idempotently and does not rewrite historical migrations",async()=>{
    const before=await db.query("select id,checksum from app_schema_migrations order by id");
    expect((await installMessageCenterSchema(db)).installed).toBe(false);
    expect((await db.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(before.rows);
  });
  it("creates a permitted contextual conversation and rejects forged recipients and private work",async()=>{
    const target={kind:"content" as const,id:work}, key=randomUUID();
    const opened=await repo.open(a,target,b,key); conversation=opened.item.id;
    expect(await repo.open(a,target,b,key)).toMatchObject({replayed:true,item:{id:conversation}});
    expect((await repo.detail(a,conversation)).peer).toMatchObject({id:b,role:'creator'});
    expect((await repo.detail(b,conversation)).peer).toMatchObject({id:a,role:'customer'});
    await expect(repo.open(a,target,c,randomUUID())).rejects.toMatchObject({code:'MESSAGE_RECIPIENT_NOT_ALLOWED'});
    await expect(repo.open(a,{kind:'content',id:privateWork},b,randomUUID())).rejects.toMatchObject({code:'MESSAGE_TARGET_UNAVAILABLE'});
    await expect(repo.detail(c,conversation)).rejects.toMatchObject({code:'MESSAGE_NOT_FOUND'});
    expect((await repo.inbox(c,query(c))).items).toHaveLength(0);
  });
  it("sends through the authenticated HTTP API and re-reads the exact persisted message",async()=>{
    const api=createMobileApiClient({configuration:{status:'configured',baseUrl:base,timeoutMs:10000},metadata:{platform:'android',version:'test'},sessionProvider:{readAccessSession:async()=>({accessToken:a,sessionBinding:'message-integration-account-a'}),recoverAccessSession:async()=>null}});
    const mobile=createMobileMessages(api,'message-integration-account-a'), key=randomUUID();
    const [first,replay]=await Promise.all([mobile.send(conversation,'想调整袖口的图案',key),mobile.send(conversation,'想调整袖口的图案',key)]);
    expect(first.id).toBe(replay.id);expect(first.mine).toBe(true);expect(first.sequence).toBe(1);
    expect((await repo.messages(b,conversation,null)).items[0]).toMatchObject({id:first.id,mine:false,body:'想调整袖口的图案'});
    await expect(repo.send(a,conversation,'changed',key)).rejects.toMatchObject({code:'MESSAGE_IDEMPOTENCY_CONFLICT'});
    await expect(repo.send(c,conversation,'forged',randomUUID())).rejects.toMatchObject({code:'MESSAGE_NOT_FOUND'});
    expect((await fetch(`${base}/api/messages/summary`)).status).toBe(401);
  });
  it("paginates actual history and reads only through the displayed sequence",async()=>{
    for(let i=2;i<=46;i++)await repo.send(a,conversation,`消息 ${i}`,randomUUID());
    const recent=await repo.messages(b,conversation,null), older=await repo.messages(b,conversation,recent.nextBefore);
    expect(recent.items).toHaveLength(40);expect(older.items).toHaveLength(6);
    expect(new Set([...older.items,...recent.items].map(m=>m.id)).size).toBe(46);
    await repo.readConversation(b,conversation,20,randomUUID());expect((await repo.summary(b)).conversation).toBe(26);
    await repo.readConversation(b,conversation,8,randomUUID());expect((await repo.summary(b)).conversation).toBe(26);
    await expect(repo.readConversation(b,conversation,500,randomUUID())).rejects.toMatchObject({code:'MESSAGE_INPUT_INVALID'});
  });
  it("clears every page and keeps subsequent arrivals unread when retrying the same command",async()=>{
    await db.query("insert into notifications(user_id,type,title,created_at) select $1,'system','消息 '||n,clock_timestamp()+n*interval '1 microsecond' from generate_series(1,65)n",[b]);
    const page=await repo.inbox(b,query(b)), next=await repo.inbox(b,query(b,'all',page.nextCursor));
    expect(page.items).toHaveLength(30);expect(next.items).toHaveLength(30);expect(new Set([...page.items,...next.items].map(i=>i.id)).size).toBe(60);
    expect(()=>query(c,'all',page.nextCursor)).toThrow();
    const key=randomUUID();await repo.readAll(b,key);expect((await repo.summary(b)).total).toBe(0);
    await repo.send(a,conversation,'刚到的新消息',randomUUID());
    await db.query("insert into notifications(user_id,type,title) values($1,'system','新通知')",[b]);
    expect((await repo.readAll(b,key)).replayed).toBe(true);expect(await repo.summary(b)).toMatchObject({conversation:1,notification:1,total:2});
  });
  it("resolves the exact comment, isolates hidden content, and permits only the notified actor",async()=>{
    const comment=randomUUID(), notice=randomUUID();
    await db.query("insert into content_comments(id,creation_id,user_id,body,source_event_key) values($1::uuid,$2,$3,'能改成蓝色吗？',$1::uuid::text)",[comment,work,a]);
    await db.query("insert into notifications(id,user_id,type,title,data) values($1,$2,'content_comment','收到评论',$3::jsonb)",[notice,b,JSON.stringify({creation_id:work,comment_id:comment,actor_id:a})]);
    const target={kind:'content' as const,id:work,commentId:comment};
    expect((await repo.context(b,target,notice)).comment).toMatchObject({id:comment,body:'能改成蓝色吗？',authorName:'客户甲'});
    expect((await repo.open(b,target,a,randomUUID(),notice)).item.id).toBe(conversation);
    await expect(repo.context(c,target,notice)).rejects.toMatchObject({code:'MESSAGE_TARGET_UNAVAILABLE'});
    await db.query("update content_comments set moderation_status='hidden' where id=$1",[comment]);
    await expect(repo.context(b,target,notice)).rejects.toMatchObject({code:'MESSAGE_TARGET_UNAVAILABLE'});
  });
  it("preserves arrivals committed while all-read is still in flight",async()=>{
    let release!:()=>void, arrived!:()=>void;
    const pause=new Promise<void>(yes=>{release=yes;}), started=new Promise<void>(yes=>{arrived=yes;});
    const wrapped:Database={query:db.query.bind(db),health:db.health.bind(db),close:async()=>{},run:fn=>db.run(tx=>fn({query:async(statement,parameters)=>{
      const result=await tx.query(statement,parameters);if(statement.startsWith('with seen as materialized')){arrived();await pause;}return result;
    }}))};
    const write=createMessageCenterRepository(wrapped).readAll(b,randomUUID());
    await started;
    try{await repo.send(a,conversation,'清除未读期间刚到达',randomUUID());await db.query("insert into notifications(user_id,type,title) values($1,'system','并发通知')",[b]);}finally{release();}
    await write;expect(await repo.summary(b)).toMatchObject({conversation:1,notification:1,total:2});
  });
  it("honors message-preview privacy while retaining authenticated conversation history",async()=>{
    await db.query("insert into notification_preferences(user_id,include_message_preview) values($1,false)",[b]);
    const inbox=await repo.inbox(b,query(b,'conversation'));
    expect(inbox.items[0]?.preview).toBe('打开会话查看消息');
    expect((await repo.messages(b,conversation,null)).items.at(-1)?.body).toBe('清除未读期间刚到达');
  });
  it("enforces RLS for another account without relying on application filters",async()=>{
    await db.query("do $$begin if not exists(select 1 from pg_roles where rolname='message_center_test_reader') then create role message_center_test_reader; end if; end$$; grant usage on schema message_center to message_center_test_reader; grant select,insert on all tables in schema message_center to message_center_test_reader");
    await db.run(async tx=>{await tx.query('set local role message_center_test_reader');await tx.query("select set_config('app.account_id',$1,true)",[c]);expect((await tx.query('select * from message_center.messages')).rows).toHaveLength(0);});
    await expect(db.run(async tx=>{await tx.query('set local role message_center_test_reader');await tx.query("select set_config('app.account_id',$1,true)",[c]);await tx.query('insert into message_center.participants(conversation_id,user_id) values($1,$2)',[conversation,a]);})).rejects.toMatchObject({code:'42501'});
    await expect(db.run(async tx=>{await tx.query('set local role message_center_test_reader');await tx.query("select set_config('app.account_id',$1,true)",[c]);await tx.query('insert into message_center.participants(conversation_id,user_id) values($1,$2)',[conversation,c]);})).rejects.toMatchObject({code:'42501'});
  });
  it("creates one actual completion notice through the transactional outbox",async()=>{
    const id=randomUUID();
    await db.query("insert into ai_generation_jobs(id,user_id,kind,status,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits) values($1,$2,'product','queued','synthetic','test','live','测试','{}',repeat('a',64),'test',1)",[id,c]);
    await db.query("update ai_generation_jobs set status='completed',retryable=false,image_url='https://synthetic.invalid/result.png',completed_at=now() where id=$1",[id]);
    await db.query("update ai_generation_jobs set status='completed' where id=$1",[id]);
    await dispatchNotificationOutbox(db,'transactional',100,'message-test');
    const notices=(await repo.inbox(c,query(c,'notification'))).items;
    expect(notices).toHaveLength(1);expect((await repo.notice(c,notices[0]!.id)).target).toEqual({kind:'generation',id});
    await expect(repo.context(a,{kind:'generation',id})).rejects.toMatchObject({code:'MESSAGE_TARGET_UNAVAILABLE'});
  });
  it("the executor's terminal profile transition erases both sides and prevents recreation",async()=>{
    await db.query("update profiles set account_status='deletion_executing' where id=$1",[a]);
    await expect(repo.send(a,conversation,'blocked while erasing',randomUUID())).rejects.toMatchObject({code:'MESSAGE_ACCOUNT_UNAVAILABLE'});
    await db.query("update profiles set account_status='deleted' where id=$1",[a]);
    expect((await db.query('select id from message_center.conversations where id=$1',[conversation])).rows).toHaveLength(0);
    expect((await db.query('select id from message_center.messages where conversation_id=$1',[conversation])).rows).toHaveLength(0);
    expect((await db.query('select key from message_center.receipts where conversation_id=$1 or user_id=$2',[conversation,a])).rows).toHaveLength(0);
    await expect(repo.summary(a)).rejects.toMatchObject({code:'MESSAGE_ACCOUNT_UNAVAILABLE'});
    await expect(repo.detail(b,conversation)).rejects.toMatchObject({code:'MESSAGE_NOT_FOUND'});
  });
});
