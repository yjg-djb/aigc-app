// Read-only probe in a verified transient container; secrets arrive only via stdin.
import { readApiFrame } from '/candidate/api-start.mjs';
import { createOssPrivateResultStorage } from '/app/server/engines/oss-private-result-storage.ts';
import { createIdentityKeySetLoader } from '/app/server/engines/identity-jwks.ts';
import { selectIdentityVerificationKey } from '/app/server/engines/identity-verification-key.ts';
import { ossPrivateStorageIdentity } from '/app/server/context/ai-private-storage-identity.ts';

let storage;
try {
  const env = process.env;
  if (env.DESIGNER_READONLY_PROBE !== 'yes' || env.AGENT_APP_STORAGE_PROVIDER !== 'aliyun-oss'
    || !['true', 'false'].includes(env.AGENT_APP_OSS_INTERNAL)) throw Error('PROBE_SCOPE_INVALID');
  const frame = await readApiFrame(process.stdin);
  const input = { provider: 'aliyun-oss', region: env.AGENT_APP_OSS_REGION, bucket: env.AGENT_APP_OSS_BUCKET,
    expectedBucketOwner: env.AGENT_APP_OSS_EXPECTED_OWNER, internal: env.AGENT_APP_OSS_INTERNAL === 'true',
    timeoutMs: 10000, credentials: { accessKeyId: frame.accessKeyId, secretAccessKey: frame.secretAccessKey } };
  if (ossPrivateStorageIdentity(input) !== env.AGENT_APP_STORAGE_IDENTITY) throw Error('PROBE_STORAGE_MISMATCH');
  const issuer = 'https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867';
  if (env.OIDC_ISSUER_URL !== issuer || env.OIDC_JWKS_URL !== issuer + '/protocol/openid-connect/certs'
    || env.OIDC_AUDIENCE !== 'ido-app-api') throw Error('PROBE_IDENTITY_MISMATCH');
  let gets = 0;
  const getOnly = (url, init = {}) => {
    if ((init.method ?? 'GET') !== 'GET' || init.body !== undefined) throw Error('PROBE_WRITE_REFUSED');
    gets += 1;
    return fetch(url, { ...init, redirect: 'error', signal: AbortSignal.any([...(init.signal ? [init.signal] : []), AbortSignal.timeout(10000)]) });
  };
  storage = createOssPrivateResultStorage(input, getOnly);
  await storage.preflight(AbortSignal.timeout(30000));
  const keys = createIdentityKeySetLoader({ url: env.OIDC_JWKS_URL, fetcher: getOnly, cacheTtlMs: 300000 });
  const { snapshot } = await keys.read();
  if (!snapshot.keys.some(key => typeof key.kid === 'string' && ['RS256', 'ES256', 'EdDSA'].some(alg => {
    try { return selectIdentityVerificationKey(snapshot.keys, key.kid, alg) !== null; } catch { return false; }
  }))) throw Error('PROBE_JWKS_REQUIRED');
  console.log(JSON.stringify({ status: 'designer-live-readonly-resources-passed', storagePolicy: true, storageIdentity: true,
    consumerJwks: true, getRequests: gets, writeRequests: 0, objectRead: false, realUserToken: false, moderationPosts: 0 }));
} catch {
  process.stderr.write('DESIGNER_LIVE_READONLY_RESOURCE_PROBE_FAILED\n'); process.exitCode = 1;
} finally { storage?.close(); }
