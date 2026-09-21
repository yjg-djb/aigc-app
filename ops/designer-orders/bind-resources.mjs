import { inspectDesignerOrderOfflineConfiguration } from '../../server/candidates/designer-order-offline-check.ts';

const mapping = Object.freeze({
  DESIGNER_ORDERS_DATABASE_URL: 'DATABASE_URL',
  DESIGNER_ORDERS_OIDC_ISSUER_URL: 'OIDC_ISSUER_URL',
  DESIGNER_ORDERS_OIDC_AUDIENCE: 'OIDC_AUDIENCE',
  DESIGNER_ORDERS_OIDC_JWKS_URL: 'OIDC_JWKS_URL',
  DESIGNER_ORDERS_STORAGE_IDENTITY: 'AGENT_APP_STORAGE_IDENTITY',
  DESIGNER_ORDERS_STORAGE_PROVIDER: 'AGENT_APP_STORAGE_PROVIDER',
  ...Object.fromEntries(['REGION', 'BUCKET', 'EXPECTED_OWNER', 'INTERNAL', 'TIMEOUT_MS', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY']
    .map(suffix => [`DESIGNER_ORDERS_OSS_${suffix}`, `AGENT_APP_OSS_${suffix}`])),
});
const fail = () => Error('DESIGNER_RESOURCE_BINDING_REFUSED');

/** Explicit opt-in after trusted startup-frame injection. Pure: no env/file/network mutation.
 * The caller must already verify the consumer issuer and same-database deployment binding.
 * This cannot upgrade the existing 0123 launcher or authorize migration/startup.
 */
export function bindDesignerOrderResources(source) {
  if (!source || source.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE !== 'designer-orders-0138'
    || source.CANDIDATE_DESIGNER_ORDERS_ENABLED !== 'local-acceptance-only'
    || source.DESIGNER_ORDERS_IDENTITY_DOMAIN !== 'consumer'
    || source.AGENT_APP_STORAGE_PROVIDER !== 'aliyun-oss') throw fail();
  const result = { ...source };
  for (const [target, original] of Object.entries(mapping)) {
    const value = source[original];
    if (typeof value !== 'string' || !value || (Object.hasOwn(source, target) && source[target] !== value)) throw fail();
    result[target] = value;
  }
  const target = 'DESIGNER_ORDERS_OSS_SESSION_TOKEN', original = 'AGENT_APP_OSS_SESSION_TOKEN';
  if (Object.hasOwn(source, target) && source[target] !== source[original]) throw fail();
  if (Object.hasOwn(source, original)) result[target] = source[original];
  const report = inspectDesignerOrderOfflineConfiguration(result);
  if (report.status !== 'configuration_valid' || report.hostProfileStatus !== 'configuration_valid') throw fail();
  return Object.freeze(result);
}
