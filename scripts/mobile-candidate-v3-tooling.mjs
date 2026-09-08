import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export const candidateV3ToolFiles = [
  'scripts/mobile-candidate-v3-runtime.mjs', 'scripts/mobile-candidate-v3-tooling.mjs',
  'scripts/mobile-candidate-tls-runtime.ts', 'scripts/mobile-candidate-tls-transport.ts', 'scripts/mobile-candidate-tls-policy.ts',
  'scripts/mobile-candidate-package.ts', 'scripts/postgres-verification-policy.ts', 'scripts/mobile-candidate-forwarding-headers.ts',
  'scripts/mobile-candidate-secret-input.ts', 'scripts/mobile-candidate-oidc.ts', 'scripts/mobile-candidate-v3-commerce.mjs',
  'scripts/verify-mobile-candidate-v3.mjs', 'scripts/run-mobile-candidate-v3.mjs',
  'scripts/verify-mobile-candidate-private-v3.mjs',
  'ops/mobile-candidate/private-edge.ts', 'ops/mobile-candidate/edge-runtime.ts', 'ops/mobile-candidate/edge-input.ts',
  'ops/mobile-candidate/create-local-certificate.py', 'ops/mobile-candidate/runtime-public/service-start.sh',
  'ops/mobile-candidate/api-start-v3.mjs', 'ops/mobile-candidate/initialize-v3.mjs',
];

export async function verifyCandidateV3Tooling(root, commit) {
  if (!/^[a-f0-9]{40}$/.test(commit ?? '')) throw Error('A4_TOOLS_COMMIT_INVALID');
  const allowed = new Set(['path', 'systemroot', 'windir', 'comspec', 'pathext', 'temp', 'tmp', 'userprofile', 'appdata', 'localappdata', 'home']);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => allowed.has(k.toLowerCase())));
  const digest = b => createHash('sha256').update(b).digest('hex');
  const result = [];
  for (const file of candidateV3ToolFiles) {
    const actual = await readFile(join(root, file));
    let blob;
    try { blob = execFileSync('git', ['--no-replace-objects', '-c', `safe.directory=${root.replaceAll('\\', '/')}`, 'cat-file', 'blob', `${commit}:${file}`],
      { cwd: root, env, timeout: 10000, maxBuffer: 4_194_304, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch { throw Error('A4_TOOLING_COMMIT_UNAVAILABLE'); }
    // Fixed text-only tooling list allows Git's Windows checkout line-ending conversion, no other transformation.
    if (actual.toString('utf8').replaceAll('\r\n', '\n') !== blob.toString('utf8').replaceAll('\r\n', '\n')) throw Error('A4_TOOLING_BLOB_MISMATCH');
    result.push({ path: file, sha256: digest(actual), commitBlobSha256: digest(blob) });
  }
  return { toolsCommit: commit, files: result };
}
