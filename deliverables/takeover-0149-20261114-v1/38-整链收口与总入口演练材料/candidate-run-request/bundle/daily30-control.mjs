// Fixed-image operator transport. Credentials enter only on stdin.
import {readFileSync} from 'node:fs';
import {createPostgresDatabase} from '/app/server/storage/postgres/database.ts';
import {planDaily30,applyDaily30,verifyDaily30,isDaily30Refusal} from '/app/ops/launch-readiness-20261111/daily30.ts';
const raw=readFileSync(0),v=JSON.parse(raw);raw.fill(0);
const db=createPostgresDatabase({connectionString:v.connection,maxConnections:1,applicationName:'ido-launch0149-daily30'});v.connection=null;
let output,dispatched=false;
try {
  const identity=(await db.query("select current_database() as database,(select oid::int from pg_database where datname=current_database()) as oid,(pg_control_system()).system_identifier::text as system_identifier,current_user as role")).rows[0];
  if(identity.database!==v.identity.database || identity.oid!==v.identity.oid || identity.system_identifier!==v.identity.systemIdentifier || identity.role!==v.identity.role)throw Error('DAILY30_DATABASE_IDENTITY_CHANGED');
  if(v.mode==='plan')output={status:'policy-plan',plan:await planDaily30(db,v.actor,v.operationId,v.reason)};
  else if(v.mode==='apply'){dispatched=true;output={status:'policy-applied',...await applyDaily30(db,v.plan)};}
  else if(v.mode==='verify')output={status:'policy-verified',verification:await verifyDaily30(db,v.plan)};
  else throw Error('DAILY30_CONTROL_MODE');
}catch(e){const code=String(e?.code??e?.message??'');output={status:'policy-failed',outcome:dispatched&&!isDaily30Refusal(e)?'unknown':'refused',code:/^[A-Z0-9_]{1,100}$/.test(code)?code:'DAILY30_CONTROL_FAILED'};}
try{await db.close();}catch{output={...output,cleanupFailed:true};}
console.log(JSON.stringify(output));
