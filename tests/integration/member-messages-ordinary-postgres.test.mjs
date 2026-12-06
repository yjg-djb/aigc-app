import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createServer} from "node:http";
import test from "node:test";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {aiExperienceReleaseMigrations} from "../../server/candidates/ai-experience-release-migrations.ts";
import {installDesignerGenerationSchema} from "../../server/storage/postgres/designer-generation-schema.ts";
import {installCreativeMaterialSchema} from "../../server/storage/postgres/creative-material-migration.ts";
import {installOutputReviewSchema} from "../../server/storage/postgres/agent-output-review-schema.ts";
import {accountingFixture} from "../fixtures/alipay-accounting-db.mjs";
import {agentAppResourceFixture} from "../fixtures/agent-app-resources.ts";
import {webInstall} from "../fixtures/web-deletion-admission-check.mjs";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {assertMessageCenterSchema,installMessageCenterSchema} from "../../server/storage/postgres/message-center-schema.ts";
import {createJwtIdentityProvider} from "../../server/engines/identity-provider.ts";
import {createMessageCenterRepository} from "../../server/storage/postgres/message-center-repository.ts";
import {createMessageCenterService} from "../../server/orchestration/message-center-service.ts";
import {createMessageCenterRoutes} from "../../server/api/routes/message-center-routes.ts";
import {initializeRequestContext,readJsonBody,send,sendError} from "../../server/api/http.mjs";

const source=process.env.MEMBER_MESSAGES_TEST_ADMIN_URL;
test("the ordinary Web routes distinguish same-name contacts, replay once, and limit each conversation to its members",{skip:!source,timeout:90000},async()=>{
  const fixture=await accountingFixture(source),{db,name,webRole}=fixture;
  const admin=createPostgresDatabase({connectionString:source}),web=createPostgresDatabase({connectionString:fixture.webDsn});
  const session=agentAppResourceFixture(fixture.webDsn),server=createServer(),prev=process.env.WEB_CONSUMER_IDENTITY_SYNC;
  const issuer=session.environment.OIDC_ISSUER_URL,authority=createJwtIdentityProvider({issuer,audience:session.environment.OIDC_AUDIENCE,
    jwksUrl:session.environment.OIDC_JWKS_URL,fetch:session.transports.identity});
  let cleanRole=false;
  try{
    assert.equal((await admin.query("select from pg_roles where rolname in ('ido_consumer_sync_owner','ido_display_source_eraser_v1')")).rowCount,0,"use a new disposable loopback cluster");
    cleanRole=true;
    await installDesignerGenerationSchema(db);await installCreativeMaterialSchema(db);await installOutputReviewSchema(db);
    await applyPostgresMigrations(db,aiExperienceReleaseMigrations);
    assert.match((await db.query("select id from app_schema_migrations order by id desc limit 1")).rows[0].id,/^0149/u);
    const original=await installMessageCenterSchema(db);
    await webInstall(db,name,webRole,"install-web-consumer-identity.sql");
    await webInstall(db,name,webRole,"install-web-read-paths.sql");
    await assert.rejects(assertMessageCenterSchema(web),{code:"42501"});
    await webInstall(db,name,webRole,"install-web-member-messages.sql");
    await webInstall(db,name,webRole,"install-web-member-messages.sql");
    process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";
    const [writer,first,second]=[randomUUID(),randomUUID(),randomUUID()];
    for(const [id,label] of [[writer,"Sender"],[first,"Same name"],[second,"Same name"]])
      await db.query("insert into profiles(id,display_name,identity_subject,identity_issuer) values($1,$2,$1::uuid::text,$3)",[id,label,issuer]);
    const [firstWork,secondWork,privateWork]=[randomUUID(),randomUUID(),randomUUID()];
    for(const [id,author,status,visibility] of [[firstWork,first,"published","public"],[secondWork,second,"published","public"],[privateWork,first,"draft","private"]])
      await db.query("insert into creation_projects(id,user_id,public_title,publication_status,moderation_status,visibility) values($1,$2,'Work',$3,'active',$4)",[id,author,status,visibility]);
    const route=createMessageCenterRoutes({service:createMessageCenterService(createMessageCenterRepository(web)),readJsonBody,send,
      authenticate:request=>authority.authenticate(request.headers.authorization)});
    server.on("request",(req,res)=>{initializeRequestContext(req,res);void route({req,res,url:new URL(req.url,"http://127.0.0.1")}).then(ok=>{if(!ok)send(res,404,{});}).catch(error=>sendError(res,error));});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const base="http://127.0.0.1:"+server.address().port+"/api/messages";
    const call=async(user,path,body,key,method)=>{
      const headers=user?{authorization:"Bearer "+session.token(user)}:{};
      if(key){headers["idempotency-key"]=key;headers["content-type"]="application/json";}
      const res=await fetch(base+path,{method:method??(body?"POST":"GET"),headers,body:body?JSON.stringify({...body,idempotency_key:key}):undefined});
      return {code:res.status,value:await res.json(),replay:res.headers.get("x-idempotency-replayed")};
    };
    const ok=res=>{assert.equal(res.code,200,JSON.stringify(res.value));return res.value;};
    assert.equal((await call(null,"/inbox?filter=conversation")).code,401);
    assert.equal((await call(writer,"/context?kind=content&id="+privateWork)).code,404);
    const store=randomUUID(),product=randomUUID(),notice=randomUUID(),comment=randomUUID();
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Test shop',$1::uuid::text,'merchant','active','2099-01-01')",[store,first]);
    await db.query("insert into products(id,store_id,name,sku,category,base_price,status) values($1,$2,'Test product',$1::uuid::text,'test',2,'active')",[product,store]);
    assert.deepEqual(ok(await call(writer,"/context?kind=product&id="+product)).contacts,[{id:first,name:"Same name",role:"merchant"}]);
    await db.query("update products set status='draft' where id=$1",[product]);
    assert.equal((await call(writer,"/context?kind=product&id="+product)).code,404);
    await db.query("insert into content_comments(id,creation_id,user_id,source_event_key,body) values($1,$2,$3,$1::uuid::text,'Verified comment')",[comment,firstWork,writer]);
    await db.query("insert into notifications(id,user_id,type,title,data) values($1,$2,'content_comment','Known contact',$3)",[notice,first,{creation_id:firstWork,actor_id:writer,comment_id:comment}]);
    const noticePath="/context?kind=content&id="+firstWork+"&notice_id="+notice+"&comment_id="+comment;
    assert.equal(ok(await call(first,noticePath)).contacts[0].id,writer);assert.equal((await call(second,noticePath)).code,404);
    await db.query("update content_comments set moderation_status='hidden' where id=$1",[comment]);
    assert.equal((await call(first,noticePath)).code,404);
    const conversations=[];
    for(const [id,work] of [[first,firstWork],[second,secondWork]]){
      const ctx=ok(await call(writer,"/context?kind=content&id="+work));assert.deepEqual(ctx.contacts,[{id,name:"Same name",role:"creator"}]);
      const input={target:{kind:"content",id:work},recipientId:id},key=randomUUID();
      assert.equal((await call(writer,"/conversations",{...input,recipientId:id===first?second:first},randomUUID())).code,403);
      const opened=await call(writer,"/conversations",input,key),conversation=ok(opened).id;assert.equal(opened.replay,"false");
      const repeated=await call(writer,"/conversations",input,key);assert.equal(ok(repeated).id,conversation);assert.equal(repeated.replay,"true");
      conversations.push(conversation);
    }
    const inbox=ok(await call(writer,"/inbox?filter=conversation"));assert.deepEqual(inbox.items.map(x=>x.title),["Same name","Same name"]);
    assert.deepEqual(Object.fromEntries(inbox.items.map(x=>[x.peerId,x.id])),{[first]:conversations[0],[second]:conversations[1]});
    const path="/conversations/"+conversations[0],key=randomUUID(),body={body:"Private test message"};
    const attempts=await Promise.all([call(writer,path+"/messages",body,key),call(writer,path+"/messages",body,key)]);
    assert.deepEqual(attempts.map(a=>a.replay).sort(),["false","true"]);
    const sent=ok(attempts[0]);assert.deepEqual(ok(attempts[1]),sent);
    assert.equal((await call(writer,path+"/messages",{body:"Changed"},key)).code,409);
    const received=ok(await call(first,path+"/messages"));assert.equal(received.items.length,1);assert.equal(received.items[0].id,sent.id);
    assert.equal(received.items[0].mine,false);assert.equal(ok(await call(writer,path+"/messages")).items[0].mine,true);
    assert.equal(ok(await call(first,path)).peer.id,writer);
    assert.equal(ok(await call(first,path+"/read",{throughSequence:1},randomUUID(),"PATCH")).throughSequence,1);
    for(const suffix of ["","/messages","/messages/"+sent.id])assert.equal((await call(second,path+suffix)).code,404);
    assert.equal((await call(second,path+"/messages",{body:"Disallowed"},randomUUID())).code,404);
    assert.equal(ok(await call(second,"/conversations/"+conversations[1]+"/messages")).items.length,0);
    await web.run(async tx=>{await tx.query("select set_config('app.account_id',$1,true)",[second]);
      for(const [table,keyColumn] of [["messages","conversation_id"],["participants","conversation_id"],["conversations","id"]])
        assert.equal((await tx.query("select * from ido_consumer_messages."+table+" where "+keyColumn+"=$1",[conversations[0]])).rowCount,0);
    });
    for(const statement of ["select body from message_center.messages limit 0","select display_name from public.profiles limit 0",
      "update message_center.participants set read_sequence=0 where false"])
      await assert.rejects(web.query(statement),{code:"42501"});
    assert.equal((await web.query("select has_table_privilege(current_user,'ido_consumer_messages.messages','DELETE') allowed")).rows[0].allowed,false);
    await assert.rejects(web.query("delete from ido_consumer_messages.messages where false"),{code:"55000"});
    await webInstall(db,name,webRole,"uninstall-web-member-messages.sql");
    assert.equal((await db.query("select count(*)::int n from message_center.messages where conversation_id=$1",[conversations[0]])).rows[0].n,1);
    assert.equal((await installMessageCenterSchema(db)).checksum,original.checksum);
    await webInstall(db,name,webRole,"install-web-member-messages.sql");
    assert.equal(ok(await call(first,path+"/messages")).items[0].id,sent.id);
    await db.query("insert into notification_preferences(user_id,include_message_preview) values($1,false)",[first]);
    const privatePreview=ok(await call(first,"/inbox?filter=conversation")).items[0];
    assert.equal(privatePreview.preview,"打开会话查看消息");
    await db.query("update profiles set account_status='deletion_scheduled' where id=$1",[first]);
    assert.equal((await call(first,path+"/messages")).code,403);
    assert.equal((await call(writer,path+"/messages",{body:"Closed"},randomUUID())).code,409);
    assert.equal((await db.query("select count(*)::int n from message_center.messages where conversation_id=$1",[conversations[0]])).rows[0].n,1);
  }finally{
    if(server.listening)await new Promise(resolve=>server.close(resolve));session.close();
    if(prev===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=prev;
    await web.close();await fixture.close();try{if(cleanRole)await admin.query("drop role if exists ido_consumer_sync_owner,ido_display_source_eraser_v1");}finally{await admin.close();}
  }
});
