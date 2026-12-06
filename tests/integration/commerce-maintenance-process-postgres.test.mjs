import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {randomBytes} from "node:crypto";
import {chown,mkdtemp,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {setTimeout as delay} from "node:timers/promises";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {commerceMaintenanceReadiness} from "../../server/candidates/commerce-maintenance.ts";

const source=process.env.COMMERCE_MAINTENANCE_TEST_ADMIN_URL;
test("fixed commerce process retries partial failures, owns a single lock and closes the original session on stop",{skip:!source,timeout:70000},async()=>{
  const database="order_maintenance_process_test",role="ido_commerce_maintenance",webRole="site_order_maintenance_web",uid=61022;
  const dsn=new URL(source);assert.equal(process.platform,"linux");assert.equal(dsn.hostname,"127.0.0.1");assert.equal(dsn.pathname,"/"+database);
  const admin=createPostgresDatabase({connectionString:dsn.href}),dir=await mkdtemp("/run/order-test-"),file=join(dir,"db");
  const clients=[admin],children=[],release="a".repeat(40);
  function start(extra={}){
    const proc=spawn(process.execPath,["--disable-warning=ExperimentalWarning","server/commerce-maintenance-worker.mjs"],{uid,gid:uid,stdio:["ignore","pipe","pipe"],
      env:{PATH:process.env.PATH,APP_RELEASE_SHA:release,COMMERCE_MAINTENANCE_WORKER_MODE:"isolated-v1",COMMERCE_MAINTENANCE_INLINE_WORKER:"false",
        COMMERCE_MAINTENANCE_DATABASE:database,COMMERCE_MAINTENANCE_DB_ROLE:role,COMMERCE_MAINTENANCE_DB_FILE:file,NOTIFICATION_OUTBOX_POLL_MS:"1000",...extra}});
    const child={proc,out:"",err:"",exit:new Promise((res,rej)=>{proc.once("error",rej);proc.once("exit",(code,signal)=>res({code,signal}));})};
    proc.stdout.on("data",s=>{child.out+=s});proc.stderr.on("data",s=>{child.err+=s});children.push(child);return child;
  }
  async function wait(check,label){
    for(let i=0;i<100;i++){if(await check())return;await delay(60);}
    throw Error("timed out waiting for "+label);
  }
  let ownFixture=false;
  try{
    assert.equal((await admin.query("select to_regnamespace('ido_order_maintenance') is null clean")).rows[0].clean,true);
    assert.equal((await admin.query("select count(*)::int n from pg_roles where rolname=any($1)",[[role,webRole]])).rows[0].n,0);
    ownFixture=true;
    const secret=randomBytes(26).toString("hex"),webSecret=randomBytes(26).toString("hex");
    await admin.query("create role "+role+" login password '"+secret+"';create role "+webRole+" login password '"+webSecret+"'");
    const asRole=(user,password)=>{const uri=new URL(dsn);uri.username=user;uri.password=password;return uri.href;};
    const web=createPostgresDatabase({connectionString:asRole(webRole,webSecret)});clients.push(web);
    await chown(dir,uid,uid);await writeFile(file,asRole(role,secret),{mode:0o400});await chown(file,uid,uid);
    // Synthetic callback states exercise the independent process. The business SQL has its own real-order suite.
    await admin.query(`create schema ido_order_maintenance;
      revoke all on schema ido_order_maintenance from public;grant usage on schema ido_order_maintenance to ${role},${webRole};
      create table ido_order_maintenance.control(mode text,calls int,backend int,rel text,ready boolean);
      insert into ido_order_maintenance.control values('partial',0,null,null,false);
      create function ido_order_maintenance.maintain(version text) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
      declare m text; begin select mode into strict m from ido_order_maintenance.control;
      if m='raise' then raise exception 'synthetic failed operation' using errcode='40001';end if;
      update ido_order_maintenance.control set calls=calls+1,backend=pg_backend_pid(),rel=version,ready=m='success';
      return jsonb_build_object('ready',m='success','retired',0,'transactional',0,'content',0,'reminded',0,'confirmed',0,'errors',
        case when m='success' then '[]'::jsonb else '[{"stage":"retire","code":"42501"}]'::jsonb end);end$$;
      create function ido_order_maintenance.stopped(version text) returns void language sql security definer set search_path=pg_catalog as $$
        update ido_order_maintenance.control set ready=false where rel=version and backend=pg_backend_pid()$$;
      create function ido_order_maintenance.health() returns table(release_sha text,ready boolean) language sql stable security definer set search_path=pg_catalog as $$
        select rel,ready and exists(select from pg_locks l where l.pid=c.backend and l.locktype='advisory' and l.classid=6296 and l.objid=14903 and l.objsubid=2 and l.granted)
        from ido_order_maintenance.control c$$;
      revoke execute on all functions in schema ido_order_maintenance from public;
      grant execute on function ido_order_maintenance.maintain(text),ido_order_maintenance.stopped(text) to ${role};
      grant execute on function ido_order_maintenance.health() to ${webRole}`);
    const read=async()=> (await commerceMaintenanceReadiness(web,release)).ready;
    assert.equal(await read(),false);
    const rejected=start({COMMERCE_MAINTENANCE_DB_ROLE:webRole});assert.equal((await rejected.exit).code,1);
    const shared=start({DATABASE_URL:"must-not-be-used"});assert.equal((await shared.exit).code,1);
    const inline=start({COMMERCE_MAINTENANCE_INLINE_WORKER:"true"});assert.equal((await inline.exit).code,1);
    const live=start();await wait(()=>live.err.includes("COMMERCE_MAINTENANCE_NOT_READY"),"partial failure");
    assert.equal(await read(),false);assert.equal(live.out,"");
    const duplicate=start();assert.equal((await duplicate.exit).code,1);assert.match(duplicate.err,/COMMERCE_MAINTENANCE_ALREADY_RUNNING/);
    await admin.query("update ido_order_maintenance.control set mode='success'");await wait(read,"first success");
    assert.equal((await commerceMaintenanceReadiness(web,"b".repeat(40))).ready,false);
    await wait(()=>live.out.includes("COMMERCE_MAINTENANCE_READY"),"first ready log");
    await admin.query("update ido_order_maintenance.control set mode='raise'");await wait(async()=>!(await read()),"failed transaction invalidates prior success");
    assert.match(live.err,/40001/);await admin.query("update ido_order_maintenance.control set mode='success'");await wait(read,"recovery after error");
    const counts=(await admin.query("select calls from ido_order_maintenance.control")).rows[0].calls;
    live.proc.kill("SIGTERM");assert.deepEqual(await live.exit,{code:0,signal:null});assert.equal(await read(),false);
    const after=start();await wait(read,"replace stopped worker");assert((await admin.query("select calls from ido_order_maintenance.control")).rows[0].calls>counts);
    after.proc.kill("SIGKILL");await after.exit;await wait(async()=>!(await read()),"kernel-released lock");
    const third=start();await wait(read,"recover after unclean exit");
    await admin.query("select pg_terminate_backend(backend) from ido_order_maintenance.control");
    assert.equal((await third.exit).code,1);assert.equal(await read(),false);
  }finally{
    for(const child of children){if(child.proc.exitCode===null&&child.proc.signalCode===null)child.proc.kill("SIGTERM");await child.exit.catch(()=>{});}
    for(const db of clients.slice(1))await db.close();
    try{if(ownFixture)await admin.query("drop schema if exists ido_order_maintenance cascade;drop role if exists "+role+","+webRole);}
    finally{await admin.close();await rm(dir,{recursive:true,force:true});}
  }
});
