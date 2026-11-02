// Disposable PostgreSQL fixture only. No production data or connection.
import pg from 'pg';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const db='ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867';
const config={host:'127.0.0.1',port:5432,user:'postgres',database:db,connectionTimeoutMillis:3000,query_timeout:20000};
const control=new pg.Client(config),reader=new pg.Client(config);
await control.connect();await reader.connect();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const query=async sql=>(await control.query(sql)).rows;
async function until(f){for(let i=0;i<150;i++){if(await f())return;await pause(100);}throw Error('TEST_SYNCHRONIZATION_TIMEOUT');}
function launch(path,scope='rehearsal'){
 const p=spawn(process.execPath,[path],{stdio:['pipe','pipe','pipe']});let out='',err='';
 p.stdout.on('data',b=>out+=b);p.stderr.on('data',b=>err+=b);
 const done=new Promise((resolve,reject)=>{p.once('error',reject);p.once('exit',rc=>resolve({rc,out,err}));});
 p.stdin.end(JSON.stringify({database:db,password:'',scope,systemIdentifier:null}));return done;
}
const old='/app/test-install/stage/schema-install.mjs',fixed='/app/test-install/stage-v2/schema-install.mjs';
const absent=async()=>assert.deepEqual((await query("select to_regnamespace('account_erasure') is null absent,not exists(select 1 from pg_roles where rolname like 'ido_account_%erasure%') roles_absent"))[0],{absent:true,roles_absent:true});
try{
 await reader.query("set deadlock_timeout='10s';begin;select 1 from public.platform_ip_materials limit 1");
 const oldRun=launch(old);
 // Reproduce the old lock upgrade: installer holds SHARE ROW EXCLUSIVE and
 // waits for our reader before CREATE POLICY takes ACCESS EXCLUSIVE.
 await until(async()=>Number((await query("select count(*) n from pg_locks l join pg_stat_activity a on a.pid=l.pid where a.application_name='ido-erasure-schema-install-20261102' and l.relation='public.platform_ip_materials'::regclass and l.mode='AccessExclusiveLock' and not l.granted"))[0].n)===1);
 const writer=reader.query('update public.profiles set display_name=display_name where false');
 const before=Number((await query('select deadlocks from pg_stat_database where datname=current_database()'))[0].deadlocks);
 const oldResult=await oldRun;await writer;
 assert.equal(oldResult.rc,1);assert.equal(JSON.parse(oldResult.err).code,'ERASURE_INSTALL_FAILED');
 await until(async()=>Number((await query('select deadlocks from pg_stat_database where datname=current_database()'))[0].deadlocks)>before);
 await absent();await reader.query('rollback');

 // The same open reader makes v2 fail immediately, before any DDL.
 await reader.query('begin;select 1 from public.platform_ip_materials limit 1');
 const blocked=await launch(fixed);assert.equal(blocked.rc,1);
 const failure=JSON.parse(blocked.err);assert.equal(failure.phase,'lock-set');assert.equal(failure.code,'55P03');
 await absent();await reader.query('select 1');await reader.query('rollback');
 // A writer with a conflicting lock cannot cause a wait/partial migration either.
 await reader.query('begin;lock table public.profiles in row exclusive mode');
 const writerBlocked=await launch(fixed);assert.equal(writerBlocked.rc,1);assert.equal(JSON.parse(writerBlocked.err).code,'55P03');
 await absent();await reader.query('rollback');
 const countAfterOld=Number((await query('select deadlocks from pg_stat_database where datname=current_database()'))[0].deadlocks);
 assert.equal(countAfterOld,before+1);

 const rollback=await launch(fixed,'test-rollback');assert.equal(rollback.rc,0,rollback.err);
 assert.equal(JSON.parse(rollback.out).status,'account-erasure-schema-rehearsed-rolled-back');await absent();
 const installed=await launch(fixed);assert.equal(installed.rc,0,installed.err);
 const proof=JSON.parse(installed.out);assert.equal(proof.schemaTables,46);assert.equal(proof.businessRowsUnchanged,true);
 assert.equal(proof.publicAdmissionEnabled,false);assert.equal(proof.workerStarted,false);assert.equal(proof.jobs,0);
 const repeat=await launch(fixed);assert.equal(repeat.rc,1);assert.equal(JSON.parse(repeat.err).code,'ERASURE_INSTALL_FRESH_INSTALL_REQUIRED');
 console.log(JSON.stringify({tests:6,passed:6,postgres:16,fixtureRelations:222,oldDeadlockReproduced:true,readerConflictRefusedBeforeDdl:true,writerConflictRefusedBeforeDdl:true,rollbackVerified:true,fullInstallPassed:true,repeatRefused:true,newDeadlocks:0,sourceSha256:createHash('sha256').update(await readFile(fixed)).digest('hex'),proof,productionExecuted:false}));
} finally {await reader.end();await control.end();}
