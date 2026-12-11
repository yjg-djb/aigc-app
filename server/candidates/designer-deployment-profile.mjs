import { DESIGNER_ORDER_SCHEMA, DISPLAY_RELEASE_SCHEMA, AI_EXPERIENCE_RELEASE_SCHEMA } from "./designer-order-ledger.ts";
import { createHash } from 'node:crypto';
import { openSync, closeSync, fstatSync, readFileSync, constants } from 'node:fs';
import { isAbsolute } from 'node:path';

export const deploymentKeys = ['CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE', 'DESIGNER_DEPLOYMENT_CONTRACT_PATH', 'DESIGNER_DEPLOYMENT_CONTRACT_SHA256'];
const invalid = () => Error('DESIGNER_DEPLOYMENT_CONTRACT_REQUIRED');
const productionProfile = 'production-edge-0149';
const productionOrigin = 'https://api.fcztcx.com';

/** Only the companion's private listener differs from the admitted API endpoint. */
export function designerRuntimeModeAllowed(environment) {
  if (environment.APP_RUNTIME_MODE === 'staging') return environment.CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE !== productionProfile;
  if (environment.APP_RUNTIME_MODE !== 'production' || environment.CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE !== productionProfile) return false;
  return verifyDeployment(environment, true);
}

export function designerDeploymentEnabled(environment) {
  return verifyDeployment(environment, false);
}

function verifyDeployment(environment, allowPrivateListener) {
  if (deploymentKeys.every(key => environment[key] === undefined)) return false;
  const experience = environment.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE === 'display-products-0149';
  const display = environment.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE === 'display-products-0148';
  const schema = experience ? AI_EXPERIENCE_RELEASE_SCHEMA : display ? DISPLAY_RELEASE_SCHEMA : DESIGNER_ORDER_SCHEMA;
  const production = environment.CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE === productionProfile;
  const privateListener = allowPrivateListener && environment.API_HOST === '127.0.0.1' && environment.API_PORT === '0';
  if (production) {
    const issuer = productionOrigin + '/auth/realms/ido-production';
    if (!experience || environment.APP_ORIGIN !== productionOrigin || environment.OIDC_ISSUER_URL !== issuer
      || environment.OIDC_JWKS_URL !== issuer + '/protocol/openid-connect/certs'
      || environment.AGENT_APP_MEDIA_ORIGIN !== productionOrigin || environment.AGENT_APP_MEDIA_PATH_PREFIX !== '/app-api'
      || environment.APP_ENV !== 'production' || environment.NODE_ENV !== 'production') throw invalid();
    const worker = environment.AGENT_APP_PROCESS_MODE === 'worker';
    if (worker ? !privateListener : environment.AGENT_APP_PROCESS_MODE !== 'external'
      || environment.PAYMENT_RUNTIME_MODE !== 'external' || environment.WEB_CONSUMER_IDENTITY_SYNC !== 'restricted-v1') throw invalid();
    let database;
    try { database = new URL(environment.DATABASE_URL); } catch { throw invalid(); }
    if (!['postgres:', 'postgresql:'].includes(database.protocol) || database.hostname !== 'ido-production-business-pg16'
      || database.pathname !== '/ido_production' || database.username !== (worker ? 'ido_ai_worker' : 'ido_consumer_web')
      || !database.password || database.search || database.hash) throw invalid();
  }
  if (environment.CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE !== (production ? productionProfile : experience ? 'staging-edge-0149' : display ? 'staging-edge-0148' : 'staging-edge-0138')
    || environment.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE !== (experience ? 'display-products-0149' : display ? 'display-products-0148' : 'designer-orders-0138')
    || environment.APP_SCHEMA_VERSION !== schema
    || environment.APP_RUNTIME_MODE !== (production ? 'production' : 'staging') || !privateListener && (environment.API_HOST !== '0.0.0.0' || environment.API_PORT !== '8787')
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
    const expected = { format: production ? 'ido-production-edge-contract-v1' : 'ido-designer-edge-contract-v1', ...(production ? { origin: productionOrigin } : {}), sourceCommit: environment.APP_RELEASE_SHA,
      submissionScope: environment.CANDIDATE_PRIVATE_OPERATIONS_SCOPE, schema,
      api: { host: '0.0.0.0', port: 8787, publishedPorts: [] }, edge: { host: '127.0.0.1', port: production ? 18444 : 18443, admission: 'required' } };
    if (bytes.toString() !== JSON.stringify(expected)) throw invalid();
    return true;
  } finally { closeSync(fd); }
}
