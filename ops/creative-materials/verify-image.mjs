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
  const raw = readFileSync(join(root, 'materials-source.json'));
  requireValue(process.argv.length === 3 && sha(raw) === process.argv[2], 'MATERIALS_MANIFEST_CHANGED');
  const source = JSON.parse(raw);
  requireValue(source.format === 'ido-materials-overlay-v1' && source.serverFiles === 545
    && source.runtimeFlagDefault === false && source.requiredSchema.join(',') === 'content_mutation_receipts,creative_material_internal', 'MATERIALS_MANIFEST_SCOPE');
  const found = new Set();
  function walk(name) {
    const info = lstatSync(join(root, name));
    requireValue(!info.isSymbolicLink(), 'MATERIALS_SOURCE_LINK');
    if (info.isDirectory()) for (const child of readdirSync(join(root, name))) walk(name + '/' + child);
    else { requireValue(info.isFile(), 'MATERIALS_SOURCE_TYPE'); found.add(name); }
  }
  walk('server'); walk('ops/designer-orders'); walk('ops/creative-materials');
  for (const name of Object.keys(source.files)) {
    requireValue(!name.includes('..') && !name.includes('\\') && !name.includes(':') && !name.startsWith('/'), 'MATERIALS_SOURCE_PATH');
    const location=join(root,name), expected=source.files[name], stat=lstatSync(location);
    requireValue(stat.isFile() && !stat.isSymbolicLink(), 'MATERIALS_SOURCE_TYPE');
    const bytes=readFileSync(location);
    requireValue(bytes.length===expected.bytes && sha(bytes)===expected.sha256, 'MATERIALS_SOURCE_CHANGED');
    found.delete(name);
  }
  requireValue(found.size === 0 && Object.keys(source.files).filter(n => n.startsWith('server/')).length === 545, 'MATERIALS_SOURCE_MEMBERSHIP');
  const load=name=>import(pathToFileURL(resolve(root,name)).href);
  const commerce=await load('server/context/commerce.ts');
  requireValue(commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract==='commerce-checkout-v2', 'MATERIALS_CHECKOUT_REGRESSION');
  const uuid='76000000-0000-4000-8000-000000000001';
  requireValue(commerce.normalizeCheckoutInput({source:'direct',expected_cart_version:null,address_id:uuid,items:[{product_id:uuid,variant_id:null,quantity:1,expected_price_version:uuid}]}).source==='direct', 'MATERIALS_CHECKOUT_REGRESSION');
  const material=await load('server/context/creative-material.ts');
  requireValue(material.IMAGE_LIMIT===8388608 && material.VIDEO_LIMIT===52428800, 'MATERIALS_LIMITS');
  const routing=await load('server/api/agent-app-routing.ts');
  requireValue(routing.isManagedAgentPath('/api/ai/materials/ip')
    && routing.isAnonymousMaterialRead({url:'/api/ai/materials/'+uuid+'/public',method:'GET',headers:{}})
    && !routing.isAnonymousMaterialRead({url:'/api/ai/materials/'+uuid+'/public',method:'POST',headers:{}})
    && !routing.isAnonymousMaterialRead({url:'/api/ai/materials/ip',method:'GET',headers:{}}), 'MATERIALS_ROUTING');
  const schema=await load('ops/creative-materials/schema.ts');
  requireValue(typeof schema.installPublicationMaterials==='function' && typeof schema.verifyPublicationMaterials==='function'
    && Object.values(schema.publicationMaterialChecksums).every(v=>/^[a-f0-9]{64}$/u.test(v)), 'MATERIALS_SCHEMA_IMPORT');
  const bootstrap=verifyCheckoutBootstrap(new URL('.',import.meta.url));
  console.log(JSON.stringify({status:'materials-image-source-verified',sourceCommit:source.sourceCommit,
    contract:commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract,bootstrap,serverFiles:545,
    patchedServerFiles:Object.keys(source.patches).length,schemaInstalled:false,materialsEnabled:false,databaseWrites:0,paymentCalled:false}));
} catch (error) {
  console.error(/^MATERIALS_[A-Z_]+$/u.test(error?.message??'') ? error.message : 'MATERIALS_IMAGE_VERIFY_FAILED');
  process.exitCode=1;
}
