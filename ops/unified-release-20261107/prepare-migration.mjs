/** Derive operator SQL from the exact committed API input. No database connection. */
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const [source,destination]=process.argv.slice(2);
if(!source||!destination)throw Error('MIGRATION_EXPORT_ARGUMENTS');
const root=resolve(source),out=resolve(destination),sha=b=>createHash('sha256').update(b).digest('hex');
const sourceManifest=readFileSync(join(root,'purchase-source-manifest.json'));
if(sha(sourceManifest)!=='b4b905976d41f6b5e7c77e77e9b5a6aa5d5befda253485a6aa1d780568abbdfe')throw Error('MIGRATION_SOURCE_MANIFEST_CHANGED');
for(const [name,pin]of Object.entries(JSON.parse(sourceManifest).files)){
 const bytes=readFileSync(join(root,name));if(bytes.length!==pin.bytes||sha(bytes)!==pin.sha256)throw Error('MIGRATION_SOURCE_FILE_CHANGED');
}
const imp=n=>import(pathToFileURL(join(root,n)).href);
const {designerOrderIntentsMigrations:before}=await imp('server/candidates/designer-order-intents-migrations.ts');
const {displayAccountErasureMigrations:after}=await imp('server/candidates/display-account-erasure-migrations.ts');
const {messageCenterSql,MESSAGE_CENTER_SCHEMA}=await imp('server/storage/postgres/message-center-schema.ts');
const {experiencePolicyChecksum}=await imp('server/storage/postgres/ai-experience-policy-schema.ts');
const {experienceRuntimeChecksum}=await imp('server/storage/postgres/ai-experience-runtime-schema.ts');
const {displaySourceErasureFunctions}=await imp('server/storage/postgres/display-source-erasure-candidate.ts');
const {displayPayloadErasureFunctions}=await imp('server/storage/postgres/display-payload-erasure-candidate.ts');
const ledger=items=>items.map(({id,checksum})=>({id,checksum}));
if(JSON.stringify(ledger(after.slice(0,before.length)))!==JSON.stringify(ledger(before))||after.length-before.length!==9)throw Error('MIGRATION_PREFIX_CHANGED');
const literal=s=>"'"+s.replaceAll("'","''")+"'";
const assertion=(expression,code)=>`do $assert$ begin if not coalesce((${expression}),false) then raise exception '${code}'; end if; end $assert$;`;
const ledgerMatches=items=>`(select jsonb_agg(jsonb_build_object('id',id,'checksum',checksum) order by id) from public.app_schema_migrations)=${literal(JSON.stringify(ledger(items)))}::jsonb`;
const head=after.at(-1).id;
const functions=[...displaySourceErasureFunctions,...displayPayloadErasureFunctions];
const checks=[ledgerMatches(after),
 `(select count(*)=1 and min(checksum)=${literal(MESSAGE_CENTER_SCHEMA)} from message_center.version)`,
 `(select count(*)=1 and min(version)=1 and min(checksum)=${literal(experiencePolicyChecksum())} from ai_experience_policy.schema_version)`,
 `(select count(*)=1 and min(version)=1 and min(checksum)=${literal(experienceRuntimeChecksum())} from ai_experience_runtime.schema_version)`,
 `(select count(*)=4 from pg_tables where schemaname='message_center' and tablename in('conversations','participants','messages','receipts') and rowsecurity)`,
 `(select count(*)=2 from pg_trigger where not tgisinternal and tgenabled='O' and (tgrelid='public.profiles'::regclass and tgname='message_center_profile_erasure' or tgrelid='public.ai_generation_jobs'::regclass and tgname='message_center_generation_notice'))`,
 `(select not(rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls) from pg_roles where rolname='ido_display_source_eraser_v1')`,
 `not exists(select 1 from pg_auth_members where roleid='ido_display_source_eraser_v1'::regrole)`,
 ...functions.map(f=>`exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=${literal(f.name)} and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=${literal(f.digest)} and has_function_privilege('postgres',p.oid,'EXECUTE')`+(f.name.startsWith('erase_display_')?` and p.prosecdef and pg_get_userbyid(p.proowner)='ido_display_source_eraser_v1' and 'search_path=pg_catalog, public'=any(p.proconfig) and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE')`:` and not p.prosecdef`)+`)`),
];
const verify=checks.map((check,i)=>assertion(check,'UNIFIED_SCHEMA_CHECK_'+i)).join('\n')+'\n';
const sql=['BEGIN;',"SET LOCAL search_path=public,pg_catalog; SET LOCAL statement_timeout='120s'; SET LOCAL lock_timeout='5s';",'select pg_advisory_xact_lock(1908202608);',
 assertion(ledgerMatches(before),'UNIFIED_BASELINE_LEDGER_CHANGED'),
 assertion("to_regnamespace('message_center') is null and to_regnamespace('ai_experience_policy') is null and to_regnamespace('ai_experience_runtime') is null",'UNIFIED_EXTENSION_ALREADY_PRESENT')];
for(const m of after.slice(before.length)){
 const statements=[];await m.up({query:async(statement,params)=>{if(params?.length)throw Error('MIGRATION_QUERY_PARAMETERS');statements.push(statement);return {rows:[],rowCount:0};}});
 if(statements.length!==1)throw Error('MIGRATION_STATEMENT_SHAPE');
 sql.push(statements[0],`insert into public.app_schema_migrations(id,checksum) values(${literal(m.id)},${literal(m.checksum)});`);
}
sql.push(messageCenterSql,`insert into message_center.version values(1,${literal(MESSAGE_CENTER_SCHEMA)});`);
for(const [schema,checksum] of [['ai_experience_policy',experiencePolicyChecksum()],['ai_experience_runtime',experienceRuntimeChecksum()]]){
 sql.push(readFileSync(join(root,'server/storage/postgres/'+schema.replaceAll('_','-')+'.sql'),'utf8').replaceAll('\r\n','\n'),`insert into ${schema}.schema_version values(1,${literal(checksum)});`);
}
sql.push('grant execute on function public.erase_display_sources_v1(uuid,uuid), public.erase_display_payloads_v1(uuid,uuid) to postgres;',verify,
 assertion('(select count(*)=0 from ai_experience_policy.releases)','UNIFIED_POLICY_MUST_REMAIN_INACTIVE'),
 `select json_build_object('status','unified-schema-installed','schema',${literal(head)},'migrations',9,'messageCenter',true,'experiencePolicy',true,'experienceRuntime',true,'policyActivated',false);`,'COMMIT;');
mkdirSync(out,{recursive:true});
const files={'install.sql':Buffer.from(sql.join('\n')+'\n'),'verify.sql':Buffer.from(verify+`select json_build_object('status','unified-schema-verified','schema',${literal(head)});\n`)};
for(const [name,bytes]of Object.entries(files))writeFileSync(join(out,name),bytes,{flag:'wx'});
const record={format:'ido-unified-migration-v1',sourceCommit:'e6a90734c394ceb3b66236c9c619289207a2ab6d',before:ledger(before),after:ledger(after),files:Object.fromEntries(Object.entries(files).map(([n,b])=>[n,{bytes:b.length,sha256:sha(b)}])),extensionChecksums:{messageCenter:MESSAGE_CENTER_SCHEMA,experiencePolicy:experiencePolicyChecksum(),experienceRuntime:experienceRuntimeChecksum()},automaticRestore:false,policyActivated:false};
writeFileSync(join(out,'migration-inputs.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({migrations:9,files:record.files}));
