import { inspectDesignerIngress } from './check-ingress.mjs';

/** Public contract bytes; installer must independently verify live topology and mount root-owned 0444. */
export function prepareDesignerDeploymentContract(template) {
  if (inspectDesignerIngress(template).status !== 'topology_matched') throw Error('DESIGNER_INGRESS_REQUIRED');
  const env = template.compose.services.api.environment;
  if (!/^[a-f0-9]{40}$/u.test(env.APP_RELEASE_SHA ?? '') || !/^[a-f0-9]{64}$/u.test(env.CANDIDATE_PRIVATE_OPERATIONS_SCOPE ?? '')) throw Error('DESIGNER_SOURCE_BINDING_REQUIRED');
  return JSON.stringify({ format: 'ido-designer-edge-contract-v1', sourceCommit: env.APP_RELEASE_SHA,
    submissionScope: env.CANDIDATE_PRIVATE_OPERATIONS_SCOPE, schema: '0138_designer_order_intents',
    api: { host: '0.0.0.0', port: 8787, publishedPorts: [] }, edge: { host: '127.0.0.1', port: 18443, admission: 'required' } });
}
