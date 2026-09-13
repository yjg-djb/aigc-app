// @vitest-environment node
import { expect,it } from 'vitest';
import { managementAppUpgradePlan } from '../../server/candidates/management-app-upgrade.ts';
import { parseManagementUpgradeArguments,managementUpgradeDatabaseConfiguration } from '../../scripts/management-app-upgrade.mjs';
it('pins the complete current App ledger and only the two management additions',()=>{
  const plan=managementAppUpgradePlan();
  expect(plan.source).toHaveLength(121);expect(plan.target).toHaveLength(123);
  expect(plan.additions.map(row=>row.id)).toEqual(['0122_platform_supervision','0123_management_account_domains']);
  expect(plan.planSha256).toBe(managementAppUpgradePlan().planSha256);
  expect(parseManagementUpgradeArguments([])).toEqual({mode:'plan'});
});
it('requires an exact reviewed plan for mutating modes',()=>{
  for(const args of [['--apply'],['--rehearse'],['--apply','--expected-plan','stale'],['--inspect','--apply']])expect(()=>parseManagementUpgradeArguments(args)).toThrow();
  expect(parseManagementUpgradeArguments(['--rehearse','--expected-plan',managementAppUpgradePlan().planSha256])).toMatchObject({mode:'rehearse'});
});
const env={APP_RUNTIME_MODE:'staging',SKIP_LOCAL_ENV_FILE:'true',MANAGEMENT_UPGRADE_WRITERS_STOPPED:'true',MANAGEMENT_UPGRADE_EXPECTED_HOST:'127.0.0.1',
  DATABASE_URL:'postgres://fixture:synthetic@127.0.0.1/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'};
it('pins host, database, explicit staging and maintenance mode without loading local environment',()=>{
  expect(managementUpgradeDatabaseConfiguration(env,'apply').maxConnections).toBe(1);
  for(const change of [{APP_RUNTIME_MODE:'production'},{SKIP_LOCAL_ENV_FILE:'false'},{MANAGEMENT_UPGRADE_WRITERS_STOPPED:'false'},
    {MANAGEMENT_UPGRADE_EXPECTED_HOST:'other'},{DATABASE_URL:'postgres://fixture:synthetic@127.0.0.1/production'}])
    expect(()=>managementUpgradeDatabaseConfiguration({...env,...change},'apply')).toThrow();
  expect(managementUpgradeDatabaseConfiguration({...env,MANAGEMENT_UPGRADE_WRITERS_STOPPED:undefined},'inspect').maxConnections).toBe(1);
});
