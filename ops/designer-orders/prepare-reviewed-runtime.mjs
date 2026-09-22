/** Derive public source only; never install, activate, review or build images. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, realpathSync, lstatSync } from 'node:fs';
import { resolve, relative, isAbsolute, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { designerReview, designerAcceptanceId, rebindDesignerLauncher } from './review-binding.mjs';

export const parentManifest = '0a6df9ccbefab4484a625eec3f3aa4986cc5235e6a5fd73cb2352d4c47603ab4';
export const destination = '/srv/ido-mobile-candidate-v1/designer-orders-0138-review-20260922-v1';
const before = '/srv/ido-mobile-candidate-v1/designer-orders-0138-20260921-v1';
const executionId = '34bcd68236c945dcaa6c181b1d505867';
const manifestName = 'ai-deployment-manifest.json', templateName = 'runtime/linux-runtime-template.json';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const spec = bytes => ({ bytes: Buffer.byteLength(bytes), sha256: sha(bytes) });
const require = ok => { if (!ok) throw Error('DESIGNER_REVIEW_RUNTIME_REFUSED'); };
const canonical = value => {
  const text = Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
    : value !== null && typeof value === 'object'
      ? '{' + Object.keys(value).sort().map(key => canonical(key) + ':' + canonical(value[key])).join(',') + '}'
      : JSON.stringify(value);
  return text.replace(/[\u007f-\uffff]/g, character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
};
const encode = value => Buffer.from(canonical(value), 'ascii');

export function deriveReviewedRuntime(read) {
  const raw = read(manifestName); require(sha(raw) === parentManifest);
  const parent = JSON.parse(raw);
  require(parent.destination === before && parent.executionId === executionId
    && parent.schema === '0138_designer_order_intents' && Object.keys(parent.files).length === 84);
  const original = {}, files = {};
  for (const [name, pin] of Object.entries(parent.files)) {
    require(!isAbsolute(name) && !name.includes('\\') && !name.includes(':') && !name.split('/').some(part => !part || part === '.' || part === '..'));
    const bytes = read(name); require(canonical(spec(bytes)) === canonical(pin));
    original[name] = bytes;
    files[name] = /\.(py|mjs|json)$/u.test(name)
      ? Buffer.from(bytes.toString().replaceAll(before, destination).replaceAll(before.split('/').at(-1), destination.split('/').at(-1))) : bytes;
  }
  require(sha(original[templateName]) === parent.newTemplateSha256);
  for (const name of ['operations/api-start.mjs', `release/${executionId}/api-start.mjs`]) {
    files[name] = Buffer.from(rebindDesignerLauncher(files[name].toString()));
  }
  require(files['operations/api-start.mjs'].equals(files[`release/${executionId}/api-start.mjs`]));
  const template = JSON.parse(files[templateName]);
  const launcher = template.launchers.filter(item => item.name === 'api-start.mjs');
  require(launcher.length === 1);
  Object.assign(launcher[0], spec(files['operations/api-start.mjs']));
  files[templateName] = encode(template);
  const runtime = files['runtime/linux-runtime.py'].toString();
  require(runtime.split(parent.newTemplateSha256).length === 2);
  files['runtime/linux-runtime.py'] = Buffer.from(runtime.replace(parent.newTemplateSha256, sha(files[templateName])));
  // Image, environment, service topology, contract and schema are unchanged
  // except for relocation and the single API launcher digest.
  const restored = JSON.parse(canonical(template).replaceAll(destination, before));
  Object.assign(restored.launchers.find(item => item.name === 'api-start.mjs'), spec(original['operations/api-start.mjs']));
  require(canonical(restored) === canonical(JSON.parse(original[templateName])));
  files[manifestName] = encode({ ...parent, destination, parentManifestSha256: parentManifest,
    newTemplateSha256: sha(files[templateName]),
    reviewRenewal: { probeId: designerReview.probeId, acceptanceId: designerAcceptanceId,
      scopeHash: designerReview.scopeHash, maximumAdditionalCalls: 1, freshnessHours: 24,
      requiresRealSuccessfulProbe: true, proofObtained: false, servicesStarted: false },
    files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, spec(bytes)])) });
  return files;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  require(process.argv.length === 4);
  const source = realpathSync(process.argv[2]), output = resolve(process.argv[3]);
  const allowed = resolve(fileURLToPath(new URL('../../', import.meta.url)), '.tmp/business-release');
  const child = relative(allowed, output); require(child && !child.startsWith('..') && !isAbsolute(child));
  const files = deriveReviewedRuntime(name => {
    const path = resolve(source, name), inside = relative(source, realpathSync(path));
    require(inside && !inside.startsWith('..') && !isAbsolute(inside) && !lstatSync(path).isSymbolicLink());
    return readFileSync(path);
  });
  mkdirSync(output);
  for (const [name, bytes] of Object.entries(files)) {
    const path = resolve(output, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes, { flag: 'wx' });
  }
  console.log(JSON.stringify({ status: 'source-prepared-not-installed', destination, files: Object.keys(files).length,
    manifestSha256: sha(files[manifestName]), templateSha256: sha(files[templateName]),
    acceptanceId: designerAcceptanceId, imageBuilt: false, moderationCalls: 0 }));
}
