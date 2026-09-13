import { pathToFileURL } from 'node:url';
import { managementAppUpgradePlan, inspectManagementAppUpgrade, runManagementAppUpgrade } from '../server/candidates/management-app-upgrade.ts';
import { createPostgresDatabase } from '../server/storage/postgres/database.ts';

export function parseManagementUpgradeArguments(args){
  if(args.length===0 || args.length===1&&args[0]==='--plan')return {mode:'plan'};
  if(args.length===1&&args[0]==='--inspect')return {mode:'inspect'};
  if(args.length===3&&['--rehearse','--apply'].includes(args[0])&&args[1]==='--expected-plan'&&/^[a-f0-9]{64}$/u.test(args[2]))
    return {mode:args[0].slice(2),expectedPlanSha256:args[2]};
  throw Error('MANAGEMENT_UPGRADE_ARGUMENT_INVALID');
}

export function managementUpgradeDatabaseConfiguration(env,mode){
  if(env.APP_RUNTIME_MODE!=='staging'||env.SKIP_LOCAL_ENV_FILE!=='true')throw Error('MANAGEMENT_UPGRADE_ENVIRONMENT_INVALID');
  // This is an operator assertion, not evidence that remote writers have been stopped.
  if(mode!=='inspect'&&env.MANAGEMENT_UPGRADE_WRITERS_STOPPED!=='true')throw Error('MANAGEMENT_UPGRADE_MAINTENANCE_REQUIRED');
  const url=new URL(env.DATABASE_URL);
  if(!['postgres:','postgresql:'].includes(url.protocol)||!url.hostname||!url.username||!url.password||url.search||url.hash
    ||url.pathname!=='/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
    ||!env.MANAGEMENT_UPGRADE_EXPECTED_HOST||url.hostname!==env.MANAGEMENT_UPGRADE_EXPECTED_HOST)throw Error('MANAGEMENT_UPGRADE_DATABASE_INVALID');
  return {connectionString:url.href,maxConnections:1,connectionTimeoutMs:5000,applicationName:'ido-management-app-upgrade'};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  let database;
  try{
    const action=parseManagementUpgradeArguments(process.argv.slice(2));
    if(action.mode==='plan')console.log(JSON.stringify(managementAppUpgradePlan(),null,2));
    else{
      database=createPostgresDatabase(managementUpgradeDatabaseConfiguration(process.env,action.mode));
      const result=action.mode==='inspect'?await inspectManagementAppUpgrade(database):await runManagementAppUpgrade(database,action);
      console.log(JSON.stringify(result,null,2));
    }
  }catch{console.error('MANAGEMENT_UPGRADE_FAILED');process.exitCode=1;}
  finally{if(database)try{await database.close();}catch{console.error('MANAGEMENT_UPGRADE_CLOSE_FAILED');process.exitCode=1;}}
}
