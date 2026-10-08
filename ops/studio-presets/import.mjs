import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('./', import.meta.url);
export const OWNER = '7a448f33-f112-447b-9f7a-2623cfd5ee69';
export const STORAGE = 'oss-v1:bb1abf4352c739fab4274af35a85bb72783683f2a15a81e92888ba23e7e8a606';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const require = condition => { if (condition !== true) throw Error('STUDIO_MODEL_IMPORT_REFUSED'); };
const manifestSha256 = 'e9408d2f06c20ba556c3e01e33d3763eead01c1041db72825f21fae917dd64c7';
/** Verify every byte before creating any review, storage write or catalog row. */
export async function verifyBundle(read = name => readFile(new URL(name, root))) {
  const raw = await read('manifest.json'); require(hash(raw) === manifestSha256);
  const manifest = JSON.parse(raw.toString('utf8'));
  require(manifest.models.length === 4 && new Set(manifest.models.map(m => m.id)).size === 4);
  const images = new Map();
  for (const model of manifest.models) {
    require(/^assets\/[a-z-]+\.webp$/.test(model.file) && model.contentType === 'image/webp');
    const bytes = await read(model.file);
    require(bytes.length === model.byteLength && hash(bytes) === model.sha256);
    require(bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP');
    images.set(model.id, bytes);
  }
  return { manifest, images };
}
/** Uses the existing private company asset review/import port. No generation or user credit call. */
export async function importStudioModels({ database, storage, operations, media, signal, read }) {
  const { manifest, images } = await verifyBundle(read); signal.throwIfAborted();
  require(storage.storageIdentity === STORAGE);
  const owners = (await database.query('select account_status from profiles where id=$1::uuid', [OWNER])).rows;
  require(owners.length === 1 && owners[0].account_status === 'active');
  for (const model of manifest.models) {
    signal.throwIfAborted();
    await operations.ingest({ assetId: model.assetId, userId: OWNER, rightsRef: manifest.rightsRef, sha256: model.sha256,
      byteLength: model.byteLength, contentType: model.contentType, storageIdentity: STORAGE, expiresAt: null, retention: 'until_revoked' }, images.get(model.id), signal);
  }
  const catalog = { version: 1, batchId: manifest.batchId, ownerId: OWNER, models: manifest.models.map(model => ({
    id: model.id, title: model.title, assetId: model.assetId, sha256: model.sha256, approvalRef: manifest.rightsRef })) };
  const plan = await operations.prepareImport(catalog, signal);
  await operations.executeImport(catalog, plan.planSha256, signal);
  const available = await media.listModels(OWNER);
  for (const model of manifest.models) {
    require(available.some(item => item.id === model.id && item.title === model.title));
    const result = await media.readModel(OWNER, model.id, signal);
    require(result.bytes.length === model.byteLength && hash(result.bytes) === model.sha256);
  }
  return { status: 'studio-models-imported', batchId: manifest.batchId, modelCount: 4, generationCalls: 0, userCreditCharges: 0 };
}
/** Trusted operator only, run inside the already verified API container. Credential frame arrives over stdin. */
export async function run(input) {
  let database, storage, raw, frame, received; const chunks = []; let length = 0, posts = 0;
  try {
    for await (const received of input) {
      const chunk = Buffer.from(received); length += chunk.length; require(length <= 750000); chunks.push(chunk);
    }
    raw = Buffer.concat(chunks); received = JSON.parse(raw.toString('utf8')); raw.fill(0);
    require(Object.keys(received).sort().join(',') === 'files,frame');
    const entries = Object.entries(received.files); require(entries.length === 5);
    const files = new Map(entries.map(([name, value]) => [name, Buffer.from(value, 'base64')]));
    const read = async name => { const bytes = files.get(name); require(!!bytes); return bytes; };
    await verifyBundle(read);
    const { parseApiFrame, applyApiFrame } = await import('/candidate-start.mjs');
    const env = { ...process.env }; frame = Buffer.from(received.frame, 'ascii'); received.frame = undefined;
    applyApiFrame(parseApiFrame(frame), env); frame.fill(0);
    require(env.AI_OPERATIONS_ENABLED === 'true');
    const app = name => import(new URL(name, 'file:///app/server/').href);
    const { loadAgentAppResourceConfiguration } = await app('candidates/agent-app-resource-configuration.ts');
    const { loadAgentSafetyConfiguration } = await app('candidates/agent-safety-configuration.ts');
    const { createPostgresDatabase } = await app('storage/postgres/database.ts');
    const { verifyManagedCompanyAssets } = await app('storage/postgres/managed-company-assets-candidate.ts');
    const { createOssPrivateResultStorage } = await app('engines/oss-private-result-storage.ts');
    const { createAgentSafetyProvider } = await app('candidates/agent-safety-provider.ts');
    const { createPostgresSafetyReviewJournal } = await app('storage/postgres/agent-safety-review-repository.ts');
    const { createAgentSafetyReviewService } = await app('orchestration/agent-safety-review-service.ts');
    const { createAgentCompanyAssetOperations } = await app('candidates/agent-company-model-import.ts');
    const { createAgentMediaService } = await app('orchestration/agent-app-media-service.ts');
    const { createPostgresAgentMediaRepository } = await app('storage/postgres/agent-app-media-repository.ts');
    const { loadAgentAppMediaConfiguration } = await app('candidates/agent-app-media-configuration.ts');
    const config = loadAgentAppResourceConfiguration(env), safety = loadAgentSafetyConfiguration(env), mediaConfig = loadAgentAppMediaConfiguration(env);
    require(config.storage.provider === 'aliyun-oss' && safety.provider === 'aliyun-green' && mediaConfig.origin === 'https://staging.fcztcx.com');
    const address = new URL(config.databaseUrl); require(/^ido_mobile_candidate_[a-f0-9]+$/.test(address.pathname.slice(1)));
    address.searchParams.set('options', '-c statement_timeout=10000 -c lock_timeout=5000');
    database = createPostgresDatabase({ connectionString: address.href, maxConnections: 2, connectionTimeoutMs: 5000 });
    await verifyManagedCompanyAssets(database); storage = createOssPrivateResultStorage(config.storage); require(storage.storageIdentity === STORAGE);
    const provider = createAgentSafetyProvider(safety, async (url, init) => {
      if (new URLSearchParams(typeof init?.body === 'string' ? init.body : '').get('Action') === 'ImageModeration') { require(posts < 4); posts++; }
      return fetch(url, { ...init, redirect: 'error' });
    });
    const review = createAgentSafetyReviewService(createPostgresSafetyReviewJournal(database, true), provider, safety);
    const operations = createAgentCompanyAssetOperations(database, storage, review);
    const media = createAgentMediaService(createPostgresAgentMediaRepository(database), storage, { ...mediaConfig, timeoutMs: config.timeoutMs });
    const result = await importStudioModels({ database, storage, operations, media, read, signal: AbortSignal.timeout(180000) });
    return { ...result, moderationPosts: posts };
  } finally { if (received) received.frame = undefined; frame?.fill(0); raw?.fill(0); chunks.forEach(b => b.fill(0)); await database?.close(); storage?.close(); }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const action = process.argv[2];
  try {
    if (action === '--check') { const { manifest } = await verifyBundle(); console.log(JSON.stringify({ status: 'studio-model-bundle-verified', modelCount: manifest.models.length, remoteWrites: 0 })); }
    else if (action === '--import') console.log(JSON.stringify(await run(process.stdin)));
    else throw Error('ACTION_REQUIRED');
  } catch { console.log(JSON.stringify({ status: 'studio-model-import-unconfirmed', automaticRetry: false })); process.exitCode = 1; }
}
