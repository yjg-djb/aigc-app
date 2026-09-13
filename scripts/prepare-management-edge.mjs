import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { loadManagementWeb } from '../ops/management/web-assets.mjs';

const [webDirectory, output, ...extra] = process.argv.slice(2);
if (!webDirectory || !output || extra.length) throw Error('USAGE: verified-web-directory new-edge-output-directory');
const manifestBytes = await readFile(join(webDirectory, 'management-web-manifest.json'));
const manifest = JSON.parse(manifestBytes.toString());
if (manifest.origin !== 'https://staging.fcztcx.com') throw Error('STAGING_ORIGIN_REQUIRED');
const manifestSha = createHash('sha256').update(manifestBytes).digest('hex');
await loadManagementWeb(webDirectory, manifestSha, manifest.origin);
const require = createRequire(import.meta.resolve('vite'));
const { build } = require('esbuild');
const source = `import { remoteCandidateTlsOrigin, remoteCandidateProxyHeaders, REMOTE_CANDIDATE_SERVER_NAME } from './scripts/mobile-candidate-remote-tls-policy.ts';
import { runCandidateEdge } from './ops/mobile-candidate/edge-runtime.ts';
import { admitAiRoute } from './ops/agent-experience/edge-admission.ts';
import { managementProxyRoute } from './ops/management/edge-routes.ts';
import { loadManagementWeb } from './ops/management/web-assets.mjs';
try {
  const localResponse = await loadManagementWeb('/candidate-management-web', '${manifestSha}', 'https://staging.fcztcx.com');
  await runCandidateEdge({origin: remoteCandidateTlsOrigin, headers: remoteCandidateProxyHeaders, serverName: REMOTE_CANDIDATE_SERVER_NAME,
    agentRuntime: true, preserveStagingLoginImage: true, admit: admitAiRoute, route: managementProxyRoute, localResponse});
} catch { process.stderr.write('MANAGEMENT_EDGE_START_FAILED\\n'); process.exitCode=1; }
`;
const result = await build({ stdin: { contents: source, resolveDir: process.cwd(), sourcefile: 'management-edge.ts', loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', target: 'node24', packages: 'external', write: false, minify: true, legalComments: 'none' });
if (result.outputFiles.length !== 1) throw Error('EDGE_OUTPUT_INVALID');
const raw = result.outputFiles[0].contents, sha256 = createHash('sha256').update(raw).digest('hex');
await mkdir(resolve(output));
await writeFile(join(output, 'remote-edge.mjs'), raw, { flag: 'wx' });
await writeFile(join(output, 'management-edge-manifest.json'), JSON.stringify({ format: 'ido-management-edge-v1', bytes: raw.length, sha256,
  baselineSha256: 'b64bf3e5fcc2c235345c4741f335e500836d5699438afe58cc9e7c248bb5e1f3',
  webManifestSha256: manifestSha, webMount: '/candidate-management-web', realmAdditions: ['ido-store', 'ido-platform'], deploymentReady: false }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ directory: resolve(output), bytes: raw.length, sha256, webManifestSha256: manifestSha, deploymentReady: false }));
