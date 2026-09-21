import { createHash } from 'node:crypto';
import { openSync, closeSync, fstatSync, readFileSync, constants } from 'node:fs';
import { isAbsolute } from 'node:path';

export const deploymentKeys = ['CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE', 'DESIGNER_DEPLOYMENT_CONTRACT_PATH', 'DESIGNER_DEPLOYMENT_CONTRACT_SHA256'];
const invalid = () => Error('DESIGNER_DEPLOYMENT_CONTRACT_REQUIRED');
/** Separate staging lane. A pinned, installer-owned contract is necessary, never sufficient for release. */
export function designerDeploymentEnabled(environment) {
  if (deploymentKeys.every(key => environment[key] === undefined)) return false;
  if (environment.CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE !== 'staging-edge-0138'
    || environment.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE !== 'designer-orders-0138'
    || environment.APP_RUNTIME_MODE !== 'staging' || environment.API_HOST !== '0.0.0.0' || environment.API_PORT !== '8787'
    || environment.CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE !== 'alipay-edge-acceptance'
    || environment.CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED !== 'local-acceptance-only'
    || environment.CANDIDATE_AGENT_APP_ENABLED !== 'local-acceptance-only'
    || !/^[a-f0-9]{40}$/u.test(environment.APP_RELEASE_SHA ?? '')
    || !/^[a-f0-9]{64}$/u.test(environment.CANDIDATE_PRIVATE_OPERATIONS_SCOPE ?? '')
    || !/^[a-f0-9]{64}$/u.test(environment.DESIGNER_DEPLOYMENT_CONTRACT_SHA256 ?? '')) throw invalid();
  const path = environment.DESIGNER_DEPLOYMENT_CONTRACT_PATH;
  if (typeof path !== 'string' || !isAbsolute(path) || path.startsWith('//') || path.startsWith('\\\\')) throw invalid();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== 0 || stat.nlink !== 1 || (stat.mode & 0o777) !== 0o444 || stat.size > 8192) throw invalid();
    const bytes = readFileSync(fd);
    if (bytes.length !== stat.size || createHash('sha256').update(bytes).digest('hex') !== environment.DESIGNER_DEPLOYMENT_CONTRACT_SHA256) throw invalid();
    const expected = { format: 'ido-designer-edge-contract-v1', sourceCommit: environment.APP_RELEASE_SHA,
      submissionScope: environment.CANDIDATE_PRIVATE_OPERATIONS_SCOPE, schema: '0138_designer_order_intents',
      api: { host: '0.0.0.0', port: 8787, publishedPorts: [] }, edge: { host: '127.0.0.1', port: 18443, admission: 'required' } };
    if (bytes.toString() !== JSON.stringify(expected)) throw invalid();
    return true;
  } finally { closeSync(fd); }
}
