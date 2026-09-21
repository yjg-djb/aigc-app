import { validateAgentAppApiEnvironment } from '../../server/candidates/agent-app-api-configuration.mjs';
import { loadAgentAppHostConfiguration } from '../../server/candidates/agent-app-configuration.ts';
import { designerDeploymentEnabled } from '../../server/candidates/designer-deployment-profile.mjs';

/** Pure pre-allocation gates, matching the real combined experience entry. No secrets in reports. */
export function inspectDesignerStartup(environment) {
  const issues = [];
  let deployed = false;
  try { deployed = designerDeploymentEnabled(environment); } catch { issues.push('DEPLOYMENT_CONTRACT_REFUSED'); }
  if (environment.CANDIDATE_DESIGNER_ORDER_API_ENABLED !== 'local-acceptance-only') issues.push('API_OPT_IN_REQUIRED');
  if (environment.CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED !== 'local-acceptance-only') issues.push('WORKER_OPT_IN_REQUIRED');
  if (!deployed && !['127.0.0.1', '::1'].includes(environment.API_HOST)) issues.push('API_LOOPBACK_REQUIRED');
  if (['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'].some(key => environment[key] !== undefined)
    || environment.ALIPAY_SERVER_CONFIG_PATH !== undefined && environment.CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE !== (deployed ? 'alipay-edge-acceptance' : 'alipay-loopback-acceptance')) issues.push('PAYMENT_RUNTIME_NOT_SUPPORTED');
  let api = false, worker = false;
  try { validateAgentAppApiEnvironment(environment); api = true; } catch { issues.push('API_STARTUP_GATE_REFUSED'); }
  // The experience entry creates the Agent listener privately, overriding only its host and port.
  try { loadAgentAppHostConfiguration({ ...environment, API_HOST: '127.0.0.1', API_PORT: '0' }); worker = true; }
  catch { issues.push('WORKER_STARTUP_GATE_REFUSED'); }
  return Object.freeze({ status: api && worker ? 'configuration_passed' : 'blocked', api, worker,
    issues: Object.freeze(issues), serviceStarted: false, networkRequests: 0, releaseReady: false });
}
