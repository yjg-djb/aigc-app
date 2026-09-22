import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rebindDesignerLauncher } from './review-binding.mjs';

export const parentSha256 = '7e2405d4ee65fdb45e607d344100dd9c9f0672c8fe4c62354746d2c42dea35ba';
const sha = value => createHash('sha256').update(value).digest('hex');
const refuse = () => Error('DESIGNER_LAUNCHER_PREPARATION_REFUSED');
function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw refuse();
  return source.replace(before, after);
}
export function deriveLauncher(parent, binding) {
  if (sha(parent) !== parentSha256) throw refuse();
  let launcher = parent.toString('utf8');
  launcher = replaceOnce(launcher, 'import { pathToFileURL } from "node:url";',
    'import { pathToFileURL } from "node:url";\nimport { bindDesignerOrderResources } from "./designer-bind-resources.mjs";');
  launcher = replaceOnce(launcher, 'environment.APP_SCHEMA_VERSION !== "0123_management_account_domains"',
    'environment.APP_SCHEMA_VERSION !== "0138_designer_order_intents"');
  launcher = replaceOnce(launcher, 'Object.assign(environment, fields);',
    'const bound = bindDesignerOrderResources({ ...environment, ...fields });\n  Object.assign(environment, bound);');
  const companion = replaceOnce(binding.toString('utf8'),
    "'../../server/candidates/designer-order-offline-check.ts'", "'/app/server/candidates/designer-order-offline-check.ts'");
  return Object.freeze({ 'api-start.mjs': launcher, 'designer-bind-resources.mjs': companion });
}

// Explicit separate derivation: never change an already approved v5 payload.
export function deriveReviewedLauncher(parent, binding) {
  const files = deriveLauncher(parent, binding);
  return Object.freeze({ ...files, 'api-start.mjs': rebindDesignerLauncher(files['api-start.mjs']) });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) throw refuse();
  const root = fileURLToPath(new URL('../../', import.meta.url)), allowed = resolve(root, '.tmp/business-release');
  const output = resolve(process.argv[2]), child = relative(allowed, output);
  if (!child || child.startsWith('..') || isAbsolute(child)) throw refuse();
  const files = deriveLauncher(readFileSync(new URL('./startup-0123.mjs', import.meta.url)),
    readFileSync(new URL('./bind-resources.mjs', import.meta.url)));
  mkdirSync(allowed, { recursive: true }); mkdirSync(output);
  for (const [name, content] of Object.entries(files)) writeFileSync(resolve(output, name), content, { flag: 'wx' });
  const manifest = { format: 'ido-designer-launcher-preparation-v1', parentSha256,
    schema: '0138_designer_order_intents', deploymentReady: false, imageBuilt: false,
    requires: ['compatible-api-image', 'complete-runtime-manifest-and-readonly-mounts', 'verified-0138-database', 'valid-original-review-proof', 'authorized-maintenance'],
    files: Object.fromEntries(Object.entries(files).map(([name, content]) => [name, { bytes: Buffer.byteLength(content), sha256: sha(content) }])) };
  writeFileSync(resolve(output, 'launcher-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(manifest));
}
