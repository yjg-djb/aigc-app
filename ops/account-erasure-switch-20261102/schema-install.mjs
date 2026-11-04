/** Explicit schema operator. stdin is private connection data; stdout contains counts only.
 * This file is mounted into the already built, digest-pinned API image. No worker is invoked.
 */
import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {installAccountErasureWorkerModules} from '/app/server/candidates/account-erasure-modules.ts';
import {installMaterialProvenanceSchema} from '/app/server/storage/postgres/creative-material-provenance.ts';
import {verifyAccountFullSchemaShape} from '/app/server/storage/postgres/account-full-erasure-shape.ts';
import {readAccountErasureAvailability} from '/app/server/storage/postgres/account-erasure-admission.ts';

const need=(v,c)=>{if(!v)throw Error('ERASURE_INSTALL_'+c);};
const sha=b=>createHash('sha256').update(b).digest('hex');
let client,active=false,phase='source';
const sqlstates=new Set(['40P01','55P03','57014','25P03','28P01','28000','3D000','53300','57P03','08001','08006','42501','42P01','42710']);
const deadline=setTimeout(()=>{console.error(JSON.stringify({status:'erasure-schema-install-refused',phase,code:'ERASURE_INSTALL_DEADLINE',workerStarted:false,publicAdmissionEnabled:false}));process.exit(1);},150000);
try {
 const source=await readFile('/app/account-erasure-release-source.json');
 need(sha(source)==='1896fa9ed4a06c375ec8fe5e8dd99ba1f559dcd308b508557d28fe9e1ecca855','SOURCE');
 phase='input';const chunks=[];let bytes=0;for await(const b of process.stdin){bytes+=b.length;need(bytes<=16384,'INPUT_LIMIT');chunks.push(b);}
 const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 need(Object.keys(input).sort().join(',')==='database,expectedBusinessFingerprint,password,scope,systemIdentifier','INPUT_SHAPE');
 need(input.scope==='production'?/^[a-f0-9]{64}$/.test(input.expectedBusinessFingerprint??''):input.expectedBusinessFingerprint===null,'EXPECTED_FINGERPRINT');
 need(input.database==='ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'&&['rehearsal','production','test-rollback'].includes(input.scope),'DATABASE');
 need(typeof input.password==='string'&&input.password.length<=4096,'PASSWORD');
 need(input.scope==='production'?input.systemIdentifier==='7683155203019587622':input.systemIdentifier===null,'SCOPE');
 phase='connect';client=new pg.Client({host:'127.0.0.1',port:5432,user:'postgres',database:input.database,password:input.password,
   application_name:'ido-erasure-schema-install-20261102',connectionTimeoutMillis:5000,query_timeout:35000});
 await client.connect();input.password='';
 const db={query:(q,p)=>client.query(q,p),run:async f=>f(db)};
 phase='identity';await client.query('begin');active=true;
 await client.query("set local lock_timeout='3s';set local statement_timeout='30s';set local idle_in_transaction_session_timeout='35s';set local search_path=public,pg_catalog");
 const identity=(await client.query("select current_database() db,current_user role,(select system_identifier::text from pg_control_system()) system_id,(select oid::text from pg_database where datname=current_database()) oid")).rows[0];
 need(identity.db===input.database&&identity.role==='postgres'&&(input.scope!=='production'||(identity.system_id===input.systemIdentifier&&identity.oid==='16384')),'IDENTITY');
 phase='lock-set';
 need((await client.query("select pg_try_advisory_xact_lock(hashtextextended('account-erasure-install-20261102',0)) acquired")).rows[0].acquired===true,'INSTALLER_BUSY');
 const existing=(await client.query("select to_regnamespace('account_erasure') is not null installed,exists(select 1 from pg_roles where rolname like 'ido_account_%erasure%' or rolname in('ido_account_proof_retention_worker','ido_account_case_retention_worker','ido_account_operational_retention_worker')) roles")).rows[0];
 need(!existing.installed&&!existing.roles,'FRESH_INSTALL_REQUIRED');
 const tables=(await client.query("select format('%I.%I',n.nspname,c.relname) name from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in('r','p') and n.nspname not in('pg_catalog','information_schema') and n.nspname not like 'pg_toast%' and n.nspname not like 'pg_temp_%' order by n.nspname,c.relname")).rows.map(r=>r.name);
 need(tables.length>0&&tables.length<=500,'TABLES');
 // DDL on existing tables can need ACCESS EXCLUSIVE. Acquire that strongest mode
 // up front, including against readers: never hold weaker locks while upgrading.
 // NOWAIT rolls this transaction back on contention; no waiting, retry or killing
 // another session. These locks remain held through the final commit/rollback.
 await client.query('lock table '+tables.join(',')+' in access exclusive mode nowait');
 phase='schema-validation';await verifyAccountFullSchemaShape(db);
 // Columns the running AI agent's asset cleanup rewrites (database.py VOLATILE). The business fingerprint
 // compared with the restored rehearsal excludes only these; the in-transaction unchanged check stays exact.
 const volatile={'public.ai_agent_company_assets':['cleanup_after','cleanup_token','last_absence_at']};
 for(const [name,columns] of Object.entries(volatile)){
  need(tables.includes(name),'VOLATILE_TABLE');const [schema,table]=name.split('.');
  need(Number((await client.query("select count(*) n from information_schema.columns where table_schema=$1 and table_name=$2 and column_name=any($3::text[])",[schema,table,columns])).rows[0].n)===columns.length,'VOLATILE_COLUMNS');
 }
 const rows=async(stable)=>{
  const parts=tables.map(n=>{const row=stable&&volatile[n]?`(to_jsonb(r)-array[${volatile[n].map(c=>`'${c}'`).join(',')}]::text[])::text`:'row_to_json(r)::text';
   return `select '${n}' name,count(*) n,encode(sha256(convert_to(coalesce(string_agg(h,'' order by h),''),'UTF8')),'hex') h from (select encode(sha256(convert_to(${row},'UTF8')),'hex') h from ${n} r) x`;});
  return JSON.stringify((await client.query('select * from ('+parts.join(' union all ')+') t order by name')).rows);
 };
 phase='baseline';const before=await rows(false),business=sha(await rows(true));
 // Production must hold exactly the business data the restored copy was rehearsed on; otherwise no DDL at all.
 need(input.scope!=='production'||business===input.expectedBusinessFingerprint,'LIVE_DATA_DIFFERS_FROM_REHEARSAL');
 const logins=JSON.stringify((await client.query('select rolname from pg_roles where rolcanlogin order by rolname')).rows);
 phase='install';await client.query('create role ido_account_erasure_worker nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls');
 // Existing material rows are NOT assigned a guessed bucket; new provenance starts empty.
 await installMaterialProvenanceSchema(db);
 await installAccountErasureWorkerModules(db);
 phase='verify';need(await readAccountErasureAvailability(db)===false,'AVAILABILITY');
 need(before===await rows(false),'BUSINESS_ROWS_CHANGED');
 need(logins===JSON.stringify((await client.query('select rolname from pg_roles where rolcanlogin order by rolname')).rows),'LOGIN_CREATED');
 const admission=(await client.query('select enabled,test_owner,test_until,last_worker_ok_at from account_erasure.admission')).rows;
 need(admission.length===1&&admission[0].enabled===false&&admission[0].test_owner===null&&admission[0].test_until===null&&admission[0].last_worker_ok_at===null,'ADMISSION_OPEN');
 const jobs=Number((await client.query('select count(*) n from account_erasure.jobs')).rows[0].n);need(jobs===0,'JOBS_CREATED');
 const counts=(await client.query("select count(*)::int relations from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='account_erasure' and c.relkind='r'")).rows[0];
 need(counts.relations===46,'SCHEMA_COUNT');
 const result={status:'account-erasure-schema-installed-closed',scope:input.scope,sourceCommit:'c4cc1b176faaa4e981a14fd0e4e09d2ab2fa7e64',schemaTables:counts.relations,
   businessRowsUnchanged:true,businessFingerprint:business,loginCreated:false,workerStarted:false,publicAdmissionEnabled:false,jobs,atomic:true};
 phase='commit';if(input.scope==='test-rollback'){await client.query('rollback');result.status='account-erasure-schema-rehearsed-rolled-back';}
 else await client.query('commit');active=false;
 console.log(JSON.stringify(result));
} catch(e) {
 if(active&&client){try{await client.query('rollback');}catch{}}
 const raw=String(e?.code??e?.message??'');
 const code=sqlstates.has(raw)||/^ERASURE_INSTALL_[A-Z0-9_]{1,80}$/.test(raw)?raw:'ERASURE_INSTALL_FAILED';
 console.error(JSON.stringify({status:'erasure-schema-install-refused',phase,code,workerStarted:false,publicAdmissionEnabled:false}));process.exitCode=1;
} finally {clearTimeout(deadline);if(client)await client.end();}
