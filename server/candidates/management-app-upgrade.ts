import { createHash } from 'node:crypto';
import type { Database, QueryExecutor } from '../core/database.ts';
import { initializePostgresSchemaGate, readPostgresSchemaGate } from '../storage/postgres/runtime-schema-gate.ts';
import { tryOnV2AppRuntimeMigrations as source, managementAppRuntimeMigrations as target } from './agent-app-migrations.ts';

const failure = (code:string) => Object.assign(Error(code),{code,statusCode:409});
const sourceSchema='0121_display_try_on_v2_candidate',targetSchema='0123_management_account_domains';
export function managementAppUpgradePlan(){
  if(source.length!==121 || target.length!==123 || source.at(-1)?.id!==sourceSchema || target.at(-1)?.id!==targetSchema
    || source.some((row,index)=>row.id!==target[index]?.id || row.checksum!==target[index]?.checksum))throw failure('MANAGEMENT_UPGRADE_SOURCE_CHANGED');
  const metadata=(rows:typeof source)=>rows.map(({id,checksum})=>({id,checksum}));
  const plan={format:'ido-management-app-upgrade-v1',sourceSchema,targetSchema,source:metadata(source),target:metadata(target),additions:metadata(target.slice(source.length))};
  return Object.freeze({...plan,planSha256:createHash('sha256').update(JSON.stringify(plan)).digest('hex')});
}

/** Public counts only: historical APP roles are retained, never converted into management identities. */
export async function inspectManagementAppUpgrade(database:QueryExecutor){
  const plan=managementAppUpgradePlan();
  const current=await readPostgresSchemaGate(database,target,targetSchema);
  if(!current.compatible && !(await readPostgresSchemaGate(database,source,sourceSchema)).compatible)throw failure('MANAGEMENT_UPGRADE_BASELINE_MISMATCH');
  const counts=await database.query<{profiles:string;stores:string;legacy_active_platform_roles:string}>(`
    select (select count(*)::text from profiles) as profiles,(select count(*)::text from stores) as stores,
    (select count(*)::text from platform_admin_role_assignments where status='active'${current.compatible ? " and user_id not in(select id from management_accounts where account_domain='platform')" : ''}) as legacy_active_platform_roles`);
  return {state:current.compatible ? 'current' as const : 'pending' as const,planSha256:plan.planSha256,
    additions:current.compatible ? [] : plan.additions.map(row=>row.id),counts:counts.rows[0],
    automaticIdentityConversion:false,oldRuntimeCompatible:!current.compatible};
}

/** Operator owns the stopped writers, backup and target connection. DDL and ledger are one transaction. */
export async function runManagementAppUpgrade(database:Database,options:{mode:'rehearse'|'apply';expectedPlanSha256:string}){
  const plan=managementAppUpgradePlan();
  if(!['rehearse','apply'].includes(options.mode)||options.expectedPlanSha256!==plan.planSha256)throw failure('MANAGEMENT_UPGRADE_PLAN_MISMATCH');
  const rollback=Error('MANAGEMENT_UPGRADE_REHEARSAL_ROLLBACK');
  let applied:readonly string[]=[];
  try{
    return await database.run(async tx=>{
      await tx.query("set local lock_timeout='5s'");await tx.query("set local statement_timeout='60s'");
      await tx.query('set local search_path=public,pg_catalog');
      await tx.query('select pg_advisory_xact_lock($1)',[1_908_202_608]);
      const before=await inspectManagementAppUpgrade(tx);
      if(before.state==='current')return {mode:options.mode,state:'already_current' as const,applied,planSha256:plan.planSha256};
      const bound:Database={query:(sql,args)=>tx.query(sql,args),run:operation=>operation(tx),health:()=>database.health(),close:async()=>{throw failure('MANAGEMENT_UPGRADE_POOL_OWNERSHIP');}};
      applied=(await initializePostgresSchemaGate(bound,target,targetSchema)).applied;
      if(JSON.stringify(applied)!==JSON.stringify(plan.additions.map(row=>row.id)))throw failure('MANAGEMENT_UPGRADE_APPLIED_SET_INVALID');
      if(options.mode==='rehearse')throw rollback;
      return {mode:options.mode,state:'applied' as const,applied,planSha256:plan.planSha256};
    });
  }catch(error){
    if(error!==rollback)throw failure('MANAGEMENT_UPGRADE_TRANSACTION_FAILED');
    if(!(await readPostgresSchemaGate(database,source,sourceSchema)).compatible)throw failure('MANAGEMENT_UPGRADE_ROLLBACK_UNVERIFIED');
    return {mode:options.mode,state:'rehearsed_and_rolled_back' as const,applied,planSha256:plan.planSha256};
  }
}
