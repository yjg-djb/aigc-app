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
  const raw = readFileSync(join(root, 'feed-recommendations-source.json'));
  requireValue(process.argv.length === 3 && sha(raw) === process.argv[2], 'FEED_RECOMMENDATIONS_MANIFEST_CHANGED');
  const source = JSON.parse(raw);
  requireValue(source.format === 'ido-feed-recommendations-overlay-v1' && source.serverFiles === 548
    && source.schemaTables === 3 && source.nativeChanges === 0 && source.paymentProviderChanges === 0
    && source.parentPhotoManifestSha256 === '4cabf2f06047fad51c6d9e0a9044cb2a96126ac22600a493cd29ec1d5b0709ba'
    && Object.keys(source.patches).join(',') === ['server/api/routes/content-community-routes.ts','server/bootstrap.mjs','server/context/content-recommendation.ts','server/orchestration/content-community-service.ts','server/storage/postgres/content-community-repository.ts','server/storage/postgres/content-recommendation-repository.ts','server/storage/postgres/content-recommendation-schema.ts'].join(','), 'FEED_RECOMMENDATIONS_MANIFEST_SCOPE');
  const found = new Set();
  function walk(name) {
    const info = lstatSync(join(root, name));
    requireValue(!info.isSymbolicLink(), 'FEED_RECOMMENDATIONS_SOURCE_LINK');
    if (info.isDirectory()) for (const child of readdirSync(join(root, name))) walk(name + '/' + child);
    else { requireValue(info.isFile(), 'FEED_RECOMMENDATIONS_SOURCE_TYPE'); found.add(name); }
  }
  walk('server'); walk('ops/designer-orders'); walk('ops/creative-materials');
  for (const name of Object.keys(source.files)) {
    requireValue(!name.includes('..') && !name.includes('\\') && !name.includes(':') && !name.startsWith('/'), 'FEED_RECOMMENDATIONS_SOURCE_PATH');
    const location=join(root,name), expected=source.files[name], stat=lstatSync(location);
    requireValue(stat.isFile() && !stat.isSymbolicLink(), 'FEED_RECOMMENDATIONS_SOURCE_TYPE');
    const bytes=readFileSync(location);
    requireValue(bytes.length===expected.bytes && sha(bytes)===expected.sha256, 'FEED_RECOMMENDATIONS_SOURCE_CHANGED');
    found.delete(name);
  }
  requireValue(found.size === 0 && Object.keys(source.files).filter(n => n.startsWith('server/')).length === 548, 'FEED_RECOMMENDATIONS_SOURCE_MEMBERSHIP');
  const resolverSource=readFileSync(join(root,'server/candidates/agent-app-resources.ts'),'utf8');
  requireValue(resolverSource.includes('models: tryOn ? { resolve: (userId, modelId) => tryOn!.media.resolveModel(userId, modelId) } : media?.models ?? services.models!,'), 'FEED_RECOMMENDATIONS_RESOLVER_SOURCE');
  const load=name=>import(pathToFileURL(resolve(root,name)).href);
  const commerce=await load('server/context/commerce.ts');
  requireValue(commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract==='commerce-checkout-v2', 'FEED_RECOMMENDATIONS_CHECKOUT_REGRESSION');
  const uuid='76000000-0000-4000-8000-000000000001';
  requireValue(commerce.normalizeCheckoutInput({source:'direct',expected_cart_version:null,address_id:uuid,items:[{product_id:uuid,variant_id:null,quantity:1,expected_price_version:uuid}]}).source==='direct', 'FEED_RECOMMENDATIONS_CHECKOUT_REGRESSION');
  const material=await load('server/context/creative-material.ts');
  requireValue(material.IMAGE_LIMIT===8388608 && material.VIDEO_LIMIT===52428800, 'FEED_RECOMMENDATIONS_LIMITS');
  const routing=await load('server/api/agent-app-routing.ts');
  requireValue(routing.isManagedAgentPath('/api/ai/materials/ip')
    && routing.isAnonymousMaterialRead({url:'/api/ai/materials/'+uuid+'/public',method:'GET',headers:{}})
    && !routing.isAnonymousMaterialRead({url:'/api/ai/materials/'+uuid+'/public',method:'POST',headers:{}})
    && !routing.isAnonymousMaterialRead({url:'/api/ai/materials/ip',method:'GET',headers:{}}), 'FEED_RECOMMENDATIONS_ROUTING');
  const schema=await load('ops/creative-materials/schema.ts');
  requireValue(typeof schema.installPublicationMaterials==='function' && typeof schema.verifyPublicationMaterials==='function'
    && Object.values(schema.publicationMaterialChecksums).every(v=>/^[a-f0-9]{64}$/u.test(v)), 'FEED_RECOMMENDATIONS_SCHEMA_IMPORT');
  const recommendation=await load('server/context/content-recommendation.ts');
  const recommendationSchema=await load('server/storage/postgres/content-recommendation-schema.ts');
  const repository=await load('server/storage/postgres/content-recommendation-repository.ts');
  requireValue(recommendation.RECOMMENDATION_VERSION==='rules-v1' && recommendation.RECOMMENDATION_WINDOW===100
    && typeof recommendationSchema.installContentRecommendationSchema==='function' && typeof repository.createContentRecommendationRepository==='function', 'FEED_RECOMMENDATIONS_MODULES');
  const next=recommendation.recommendationCursor(uuid,20);
  requireValue(recommendation.parseRecommendationCursor(next).position===20, 'FEED_RECOMMENDATIONS_CURSOR');
  const row={id:uuid,authorId:uuid,products:[],categories:[],publishedAt:'2026-10-08T00:00:00Z',version:1,views:0,engaged:0,likes:0,saves:0,shares:0,seen:false,following:false};
  requireValue(recommendation.rankRecommendations([row],{},Date.parse(row.publishedAt),false)[0].id===uuid, 'FEED_RECOMMENDATIONS_RANK');
  const bootstrap=verifyCheckoutBootstrap(new URL('.',import.meta.url));
  console.log(JSON.stringify({status:'feed-recommendations-image-source-verified',sourceCommit:source.sourceCommit,
    contract:commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract,bootstrap,serverFiles:548,
    patchedServerFiles:Object.keys(source.patches).length,schemaInstalled:false,recommendationsEnabled:false,featureCommit:source.featureCommit,resolverSourceVerified:true,databaseWrites:0,paymentCalled:false}));
} catch (error) {
  console.error(/^FEED_RECOMMENDATIONS_[A-Z_]+$/u.test(error?.message??'') ? error.message : 'FEED_RECOMMENDATIONS_IMAGE_VERIFY_FAILED');
  process.exitCode=1;
}
