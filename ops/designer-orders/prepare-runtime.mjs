// Public files only; does not install, activate, migrate or read credentials.
import { readFileSync, mkdirSync, writeFileSync, lstatSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { deriveLauncher } from './prepare-launcher.mjs';
import { bindDesignerOrderResources } from './bind-resources.mjs';
import { inspectDesignerStartup } from './check-startup.mjs';
import { inspectDesignerIngress } from './check-ingress.mjs';

const fail = () => { throw Error('DESIGNER_RUNTIME_PREPARATION_REFUSED'); };
const require = value => { if (!value) fail(); };
const sha = value => createHash('sha256').update(value).digest('hex');
const spec = value => ({ bytes: Buffer.byteLength(value), sha256: sha(value) });
const encode = value => Buffer.from(JSON.stringify(value));
const pin = '426b0e8e90f0421c72b4cdf6e3374133b62970816ced53728016c0b4bcf3f4e5';
const before = '/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1';
const after = '/srv/ido-mobile-candidate-v1/designer-orders-0138-20260921-v1';
const id = '34bcd68236c945dcaa6c181b1d505867';
const templateName = 'runtime/linux-runtime-template.json';
require(process.argv.length === 4);
const source = realpathSync(process.argv[2]), output = resolve(process.argv[3]);
const allowed = resolve(fileURLToPath(new URL('../../', import.meta.url)), '.tmp/business-release');
const child = relative(allowed, output);
require(child && !child.startsWith('..') && !isAbsolute(child));
function read(name) {
  require(!isAbsolute(name) && !name.includes('\\') && !name.split('/').some(part => part === '..' || part === '.'));
  const path = resolve(source, name), inside = relative(source, realpathSync(path));
  require(inside && !inside.startsWith('..') && !isAbsolute(inside) && !lstatSync(path).isSymbolicLink());
  return readFileSync(path);
}
const raw = read('ai-deployment-manifest.json'); require(sha(raw) === pin);
const parent = JSON.parse(raw); require(parent.destination === before && parent.schema === '0123_management_account_domains');
const original = {};
for (const [name, expected] of Object.entries(parent.files)) {
  original[name] = read(name); const actual = spec(original[name]);
  require(actual.bytes === expected.bytes && actual.sha256 === expected.sha256);
}
require(Object.keys(original).length === 80 && sha(original[templateName]) === parent.newTemplateSha256);
const files = Object.fromEntries(Object.entries(original).map(([name, bytes]) => [name,
  /\.(py|mjs|json)$/u.test(name) ? Buffer.from(bytes.toString().replaceAll(before, after)) : bytes]));
const launchers = deriveLauncher(original['operations/api-start.mjs'], readFileSync(new URL('./bind-resources.mjs', import.meta.url)));
for (const [name, content] of Object.entries(launchers)) {
  files['operations/' + name] = Buffer.from(content); files[`release/${id}/${name}`] = Buffer.from(content);
}
const prior = JSON.parse(original[templateName]), template = JSON.parse(files[templateName]);
const api = template.compose.services.api, originalApi = prior.compose.services.api;
require(inspectDesignerIngress(prior).status === 'topology_matched');
require(api.image === parent.images['api-image.tar.gz'].image && api.environment.APP_RELEASE_SHA === parent.apiSourceCommit);
const overlay = JSON.parse(readFileSync(new URL('./runtime-overlay.json', import.meta.url)));
api.environment = { ...api.environment, ...overlay.fixedEnvironment,
  DESIGNER_ORDERS_OSS_TIMEOUT_MS: api.environment.AGENT_APP_OSS_TIMEOUT_MS };
files['operations/api-environment.json'] = encode(api.environment);
api.volumes.push({ type: 'bind', source: `${after}/release/${id}/designer-bind-resources.mjs`,
  target: '/designer-bind-resources.mjs', read_only: true, bind: { create_host_path: false } });
const startup = template.launchers.find(item => item.name === 'api-start.mjs'); require(startup);
Object.assign(startup, spec(files['operations/api-start.mjs']));
template.launchers.push({ name: 'designer-bind-resources.mjs', ...spec(files['operations/designer-bind-resources.mjs']) });
// Prove all other services, API security/network/image/payment settings and review fields remain unchanged.
const restored = JSON.parse(JSON.stringify(template).replaceAll(after, before));
restored.compose.services.api.environment = originalApi.environment;
restored.compose.services.api.volumes = originalApi.volumes;
restored.launchers = prior.launchers;
require(JSON.stringify(restored) === JSON.stringify(prior));
for (const [key, value] of Object.entries(originalApi.environment)) {
  if (!(key in overlay.fixedEnvironment)) require(api.environment[key] === value);
}
files[templateName] = encode(template);
const planner = files['runtime/linux-runtime.py'].toString();
require(planner.split(parent.newTemplateSha256).length === 2);
files['runtime/linux-runtime.py'] = Buffer.from(planner.replace(parent.newTemplateSha256, sha(files[templateName])));
const manifest = { ...parent, destination: after, schema: '0138_designer_order_intents', parentManifestSha256: pin,
  oldTemplateSha256: parent.newTemplateSha256, newTemplateSha256: sha(files[templateName]),
  designerOrdersPreparation: { deploymentReady: false, imageReused: true, migrationsExecuted: false,
    requires: ['image-0138-verification', 'real-resource-preflight', 'restored-target-data-rehearsal', 'migration-bound-maintenance-operator'] },
  files: Object.fromEntries(Object.entries(files).map(([name, value]) => [name, spec(value)])) };
delete manifest.orderExpiryUpdate;
files['ai-deployment-manifest.json'] = encode(manifest);
// Do not carry over the image-only deployment CLI into a schema migration delivery.
files['deploy.py'] = Buffer.from('raise SystemExit("DESIGNER_0138_MIGRATION_OPERATOR_REQUIRED")\n');
// Exercise actual startup gates using public configuration plus synthetic injected secrets.
// Passing the resource/profile checker alone does not establish combined host compatibility.
const injected = bindDesignerOrderResources({ ...api.environment,
  DATABASE_URL: `postgresql://postgres:${'a'.repeat(64)}@app-db:5432/ido_mobile_candidate_${id}`,
  AGENT_APP_OSS_ACCESS_KEY_ID: 'LTAIsyntheticKey', AGENT_APP_OSS_SECRET_ACCESS_KEY: 'syntheticSecretKey' });
const startupReport = inspectDesignerStartup(injected);
if (startupReport.status !== 'configuration_passed') {
  console.log(JSON.stringify({ syntheticCredentials: true, ...startupReport }));
  throw Error('DESIGNER_FULL_STARTUP_CONFIGURATION_REQUIRED');
}
mkdirSync(allowed, { recursive: true }); mkdirSync(output);
for (const [name, bytes] of Object.entries(files)) {
  const path = resolve(output, name); mkdirSync(resolve(path, '..'), { recursive: true }); writeFileSync(path, bytes, { flag: 'wx' });
}
console.log(JSON.stringify({ status: 'prepared-not-deployable', files: Object.keys(files).length,
  manifestSha256: sha(files['ai-deployment-manifest.json']), templateSha256: manifest.newTemplateSha256,
  apiImage: api.image, apiSourceCommit: parent.apiSourceCommit }));
