/** Offline source inventory and import check. Does not start services or install schema. */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = '/app';
function requireValue(ok, code) { if (!ok) throw new Error(code); }
const original = JSON.parse(readFileSync(join(root, 'ai-operations-source.json')));
const patch = JSON.parse(readFileSync(join(root, 'designer-flow-source.json')));
requireValue(patch.format === 'ido-designer-flow-overlay-v1' && patch.role === 'api'
  && /^[a-f0-9]{40}$/.test(patch.sourceCommit)
  && patch.baseImage === 'sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d', 'IMAGE_OVERLAY_INVALID');
const expected = new Map(original.files.map(({ path, bytes, sha256 }) => [path, { bytes, sha256 }]));
for (const [name, item] of Object.entries(patch.patches)) expected.set(name, item);
const found = new Set();
function walk(name) {
  const stat = lstatSync(join(root, name));
  requireValue(!stat.isSymbolicLink(), 'IMAGE_SOURCE_LINK');
  if (stat.isDirectory()) for (const child of readdirSync(join(root, name))) walk(`${name}/${child}`);
  else { requireValue(stat.isFile(), 'IMAGE_SOURCE_TYPE'); found.add(name); }
}
walk('server');
requireValue(found.size === expected.size && [...found].every(name => expected.has(name)), 'IMAGE_SOURCE_SET');
for (const [name, item] of expected) {
  const raw = readFileSync(join(root, name));
  requireValue(raw.length === item.bytes && createHash('sha256').update(raw).digest('hex') === item.sha256, 'IMAGE_SOURCE_BYTES');
}
const { designerGenerationChecksum, installDesignerGenerationSchema, verifyDesignerGenerationSchema } =
  await import('./server/storage/postgres/designer-generation-schema.ts');
const { createAgentAppRuntime } = await import('./server/candidates/agent-app-runtime.ts');
requireValue([installDesignerGenerationSchema, verifyDesignerGenerationSchema, createAgentAppRuntime]
  .every(value => typeof value === 'function'), 'IMAGE_IMPORT_FAILED');
console.log(JSON.stringify({ status: 'offline-image-verified', role: 'api', sourceCommit: patch.sourceCommit,
  files: found.size, schemaChecksum: designerGenerationChecksum, databaseWrites: 0, paidCalls: 0, runtimeStarted: false }));
