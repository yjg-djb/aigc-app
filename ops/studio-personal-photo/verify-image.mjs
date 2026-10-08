/** Read-only inventory + isolated startup. Does not install a schema or upload. */
import { createHash } from 'node:crypto';
import { readFileSync, lstatSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyCheckoutBootstrap } from './verify-checkout-bootstrap.mjs';
const requireValue = (value, code) => { if (!value) throw Error(code); };
const sha = raw => createHash('sha256').update(raw).digest('hex');
try {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const raw = readFileSync(join(root, 'photo-compat-source.json'));
  requireValue(process.argv.length === 3 && sha(raw) === process.argv[2], 'PHOTO_COMPAT_MANIFEST_CHANGED');
  const source = JSON.parse(raw);
  requireValue(source.format === 'ido-photo-compat-overlay-v1' && source.serverFiles === 545
    && source.migrations === 0 && source.nativeChanges === 0 && source.paymentProviderChanges === 0
    && source.parentMaterialsManifestSha256 === '0691bd5775dbdaab9a4c2ab60f95be76605aa7e58ea245685c3fb8b646553202'
    && Object.keys(source.patches).join(',') === 'server/candidates/agent-app-resources.ts', 'PHOTO_COMPAT_MANIFEST_SCOPE');
  const found = new Set();
  function walk(name) {
    const info = lstatSync(join(root, name));
    requireValue(!info.isSymbolicLink(), 'PHOTO_COMPAT_SOURCE_LINK');
    if (info.isDirectory()) for (const child of readdirSync(join(root, name))) walk(name + '/' + child);
    else { requireValue(info.isFile(), 'PHOTO_COMPAT_SOURCE_TYPE'); found.add(name); }
  }
  walk('server'); walk('ops/designer-orders'); walk('ops/creative-materials');
  for (const name of Object.keys(source.files)) {
    requireValue(!name.includes('..') && !name.includes('\\') && !name.includes(':') && !name.startsWith('/'), 'PHOTO_COMPAT_SOURCE_PATH');
    const location=join(root,name), expected=source.files[name], stat=lstatSync(location);
    requireValue(stat.isFile() && !stat.isSymbolicLink(), 'PHOTO_COMPAT_SOURCE_TYPE');
    const bytes=readFileSync(location);
    requireValue(bytes.length===expected.bytes && sha(bytes)===expected.sha256, 'PHOTO_COMPAT_SOURCE_CHANGED');
    found.delete(name);
  }
  requireValue(found.size === 0 && Object.keys(source.files).filter(n => n.startsWith('server/')).length === 545, 'PHOTO_COMPAT_SOURCE_MEMBERSHIP');
  const resolverSource=readFileSync(join(root,'server/candidates/agent-app-resources.ts'),'utf8');
  requireValue(resolverSource.includes('models: tryOn ? { resolve: (userId, modelId) => tryOn!.media.resolveModel(userId, modelId) } : media?.models ?? services.models!,'), 'PHOTO_COMPAT_RESOLVER_SOURCE');
  const load=name=>import(pathToFileURL(resolve(root,name)).href);
  const commerce=await load('server/context/commerce.ts');
  requireValue(commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract==='commerce-checkout-v2', 'PHOTO_COMPAT_CHECKOUT_REGRESSION');
  const uuid='76000000-0000-4000-8000-000000000001';
  requireValue(commerce.normalizeCheckoutInput({source:'direct',expected_cart_version:null,address_id:uuid,items:[{product_id:uuid,variant_id:null,quantity:1,expected_price_version:uuid}]}).source==='direct', 'PHOTO_COMPAT_CHECKOUT_REGRESSION');
  const material=await load('server/context/creative-material.ts');
  requireValue(material.IMAGE_LIMIT===8388608 && material.VIDEO_LIMIT===52428800, 'PHOTO_COMPAT_LIMITS');
  const routing=await load('server/api/agent-app-routing.ts');
  requireValue(routing.isManagedAgentPath('/api/ai/materials/ip')
    && routing.isAnonymousMaterialRead({url:'/api/ai/materials/'+uuid+'/public',method:'GET',headers:{}})
    && !routing.isAnonymousMaterialRead({url:'/api/ai/materials/'+uuid+'/public',method:'POST',headers:{}})
    && !routing.isAnonymousMaterialRead({url:'/api/ai/materials/ip',method:'GET',headers:{}}), 'PHOTO_COMPAT_ROUTING');
  const schema=await load('ops/creative-materials/schema.ts');
  requireValue(typeof schema.installPublicationMaterials==='function' && typeof schema.verifyPublicationMaterials==='function'
    && Object.values(schema.publicationMaterialChecksums).every(v=>/^[a-f0-9]{64}$/u.test(v)), 'PHOTO_COMPAT_SCHEMA_IMPORT');
  const bootstrap=verifyCheckoutBootstrap(new URL('.',import.meta.url));
  console.log(JSON.stringify({status:'photo-compat-image-source-verified',sourceCommit:source.sourceCommit,
    contract:commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract,bootstrap,serverFiles:545,
    patchedServerFiles:Object.keys(source.patches).length,schemaChanges:0,resolverSourceVerified:true,databaseWrites:0,paymentCalled:false}));
} catch (error) {
  console.error(/^PHOTO_COMPAT_[A-Z_]+$/u.test(error?.message??'') ? error.message : 'PHOTO_COMPAT_IMAGE_VERIFY_FAILED');
  process.exitCode=1;
}
