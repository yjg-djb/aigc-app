// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { managementAppEnabled, MANAGEMENT_APP_SCHEMA } from '../../server/candidates/management-app-configuration.mjs';
import { validateAgentAppApiEnvironment } from '../../server/candidates/agent-app-api-configuration.mjs';
import { loadAgentAppHostConfiguration } from '../../server/candidates/agent-app-configuration.ts';
import { agentApiFixtureEnvironment } from '../fixtures/agent-app-api.ts';
import { agentAppHostEnvironment } from '../fixtures/agent-app-host.ts';
const policy={scopeHash:'a'.repeat(64),provider:'synthetic',model:'synthetic',credits:1,priceVersion:'local-v1',dispatchTtlSeconds:300,undeliveredPolicy:'hold_for_review_v1' as const};
const env={...agentApiFixtureEnvironment('postgres://local:synthetic@127.0.0.1/local','http://127.0.0.1:1/consumer'),...agentAppHostEnvironment({creative:policy,display:policy}),
  MANAGEMENT_SUPERVISION_ENABLED:'true',MANAGEMENT_ACCOUNTS_ENABLED:'true',AGENT_APP_DESIGNER_ENABLED:'true',AGENT_APP_TRY_ON_ENABLED:'true',AGENT_APP_HELD_ADJUDICATION_ENABLED:'true',AGENT_APP_TRY_ON_V2_ENABLED:'true',
  APP_SCHEMA_VERSION:MANAGEMENT_APP_SCHEMA,AGENT_APP_WORKER_STALE_MS:'120000'};
describe('explicit current App supervision activation',()=>{
  it('keeps management off by default and rejects partial or malformed activation',()=>{
    expect(managementAppEnabled({})).toBe(false);
    for(const change of [{MANAGEMENT_SUPERVISION_ENABLED:'true'},{MANAGEMENT_ACCOUNTS_ENABLED:'true'},{MANAGEMENT_ACCOUNTS_ENABLED:'yes'}])expect(()=>managementAppEnabled(change)).toThrow();
  });
  it('requires complete current App features and exact management schema in both entry points',()=>{
    expect(loadAgentAppHostConfiguration(env).managementEnabled).toBe(true);expect(validateAgentAppApiEnvironment(env)).toBeDefined();
    for(const change of [{APP_SCHEMA_VERSION:'0121_display_try_on_v2_candidate'},{AGENT_APP_TRY_ON_V2_ENABLED:'false'},{MANAGEMENT_SUPERVISION_ENABLED:'false'}]){
      expect(()=>loadAgentAppHostConfiguration({...env,...change})).toThrow();expect(()=>validateAgentAppApiEnvironment({...env,...change})).toThrow();
    }
  });
  it('rejects an identity directory changed after bootstrap captured configuration',()=>{
    expect(()=>validateAgentAppApiEnvironment({...env,STORE_OIDC_ISSUER_URL:'https://changed.invalid/store'},undefined,env)).toThrow();
  });
  it.each(['0135_designer_purchase_versions','0136_designer_delivery_jobs','0137_designer_order_deliveries','0138_designer_order_intents'])('does not promote either existing entry to %s through the order candidate flag',schema=>{
    const candidate={...env,APP_SCHEMA_VERSION:schema,CANDIDATE_DESIGNER_ORDERS_ENABLED:'local-acceptance-only'};
    expect(()=>loadAgentAppHostConfiguration(candidate)).toThrow();
    expect(()=>validateAgentAppApiEnvironment(candidate)).toThrow();
    expect(loadAgentAppHostConfiguration(env).managementEnabled).toBe(true);
    expect(validateAgentAppApiEnvironment(env)).toBeDefined();
  });
});
