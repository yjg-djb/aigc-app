/** Fixed operator transport; credentials are stdin-only. Uses immutable image modules. */
import { readFileSync } from 'node:fs';
import { createPostgresDatabase } from '/app/server/storage/postgres/database.ts';
import { planMigration0149, applyMigration0149, captureMigration0149Plan, isMigration0149Refusal } from '/app/ops/launch-readiness-20261111/migration0149.ts';
import { TARGET_DATABASE, digest } from '/app/ops/launch-readiness-20261111/daily30.ts';
import { aiExperienceReleaseMigrations } from '/app/server/candidates/ai-experience-release-migrations.ts';
import { readPostgresSchemaGate } from '/app/server/storage/postgres/runtime-schema-gate.ts';
import { verifyExperienceAdmission } from '/app/server/storage/postgres/ai-experience-admission-schema.ts';
import { verifyExperiencePolicySchema } from '/app/server/storage/postgres/ai-experience-policy-schema.ts';
import { experienceRuntimeInstalled } from '/app/server/storage/postgres/ai-experience-runtime-schema.ts';

let db, applyDispatched=false, output;
try {
  const raw=readFileSync(0);if(raw.length>32768)throw Error('MIGRATION_CONTROL_INPUT_LIMIT');
  const v=JSON.parse(raw.toString('utf8'));raw.fill(0);
  if(!v || Object.keys(v).sort().join(',')!=='connection,expectedIdentity,installation,mode,operationId,plan'
      || !['plan','apply','check'].includes(v.mode)
      || !['require-installed','install-missing'].includes(v.installation)
      || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v.operationId))throw Error('MIGRATION_CONTROL_INPUT');
  const url=new URL(v.connection);
  if(url.protocol!=='postgresql:' || url.hostname!=='127.0.0.1' || url.port!=='5432'
      || decodeURIComponent(url.pathname)!=='/'+TARGET_DATABASE || url.search || url.hash)throw Error('MIGRATION_CONTROL_CONNECTION');
  const expected=v.expectedIdentity;
  if(!expected || Object.keys(expected).sort().join(',')!=='database,oid,role,systemIdentifier'
      || expected.database!==TARGET_DATABASE || !Number.isInteger(expected.oid) || expected.oid<=0
      || !/^[1-9][0-9]{0,19}$/.test(expected.systemIdentifier) || expected.role!==decodeURIComponent(url.username))throw Error('MIGRATION_CONTROL_IDENTITY');
  db=createPostgresDatabase({connectionString:v.connection,maxConnections:1,applicationName:'ido-launch0149-maintenance-migration'});
  v.connection=null;
  const identity=async tx=>{
    const r=(await tx.query("select current_database() database,(select oid::int from pg_database where datname=current_database()) oid,current_user role,(pg_control_system()).system_identifier::text as \"systemIdentifier\" ")).rows[0];
    if(digest(r)!==digest(expected))throw Error('MIGRATION_CONTROL_DATABASE_CHANGED');return r;
  };
  await db.run(async tx=>{await tx.query('set transaction read only');await identity(tx);});
  if(v.mode==='plan'){
    if(v.plan!==null)throw Error('MIGRATION_CONTROL_PLAN_INPUT');
    const plan=await planMigration0149(db,v.operationId,v.installation);
    if(digest(plan.identity)!==digest(expected))throw Error('MIGRATION_CONTROL_DATABASE_CHANGED');
    output={status:'migration-plan-ready',plan};
  }else if(v.mode==='apply'){
    const plan=captureMigration0149Plan(v.plan);
    if(plan.operationId!==v.operationId || plan.installation!==v.installation || digest(plan.identity)!==digest(expected))throw Error('MIGRATION_CONTROL_PLAN_BINDING');
    applyDispatched=true;
    output={status:'migration-result',result:await applyMigration0149(db,plan)};
  }else{
    if(v.plan!==null)throw Error('MIGRATION_CONTROL_PLAN_INPUT');
    output=await db.run(async tx=>{
      await tx.query('set transaction isolation level repeatable read read only');
      await tx.query("set local statement_timeout='30s'");
      const actual=await identity(tx);
      const ledger=(await tx.query('select id,checksum from app_schema_migrations order by id')).rows;
      if(!(await readPostgresSchemaGate(tx,aiExperienceReleaseMigrations,'0149_ai_experience_admission')).compatible)throw Error('MIGRATION_CONTROL_LEDGER');
      await verifyExperienceAdmission(tx);await verifyExperiencePolicySchema(tx);
      if(!await experienceRuntimeInstalled(tx))throw Error('MIGRATION_CONTROL_RUNTIME');
      return {status:'migration-readback-verified',identity:actual,ledgerRows:ledger.length,ledgerSha256:digest(ledger),
        schema:'0149_ai_experience_admission',operationOwnershipProven:false,readOnly:true};
    });
  }
}catch(error){
  const code=/^MIGRATION(?:0149|_CONTROL)_[A-Z0-9_]+$/.test(error?.code??error?.message)?error.code??error.message:'MIGRATION_CONTROL_FAILED';
  output={status:applyDispatched && !isMigration0149Refusal(error)?'migration-outcome-unknown':'migration-refused',code};
}
if(db)try{await db.close();}catch{output={...output,cleanupFailed:true};}
console.log(JSON.stringify(output));
