// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { OWNER, STORAGE, verifyBundle, importStudioModels } from './import.mjs';
const signal = () => new AbortController().signal;
const read = name => readFile(new URL(name, import.meta.url));
async function fixture() {
 const verified = await verifyBundle();
 const operations = { ingest: vi.fn(async () => {}), prepareImport: vi.fn(async () => ({ planSha256: 'a'.repeat(64) })), executeImport: vi.fn(async () => {}) };
 const database = { query: vi.fn(async () => ({ rows: [{ account_status: 'active' }] })) };
 const media = { listModels: vi.fn(async () => verified.manifest.models), readModel: vi.fn(async (_, id) => ({ bytes: verified.images.get(id) })) };
 return { verified, operations, database, media, storage: { storageIdentity: STORAGE }, signal: signal() };
}
it('verifies all four generated model hashes before invoking any write', async () => {
 const f = await fixture(); const damaged = async name => name.endsWith('man-curly.webp') ? Buffer.alloc(32) : read(name);
 await expect(importStudioModels({ ...f, read: damaged })).rejects.toThrow();
 expect(f.operations.ingest).not.toHaveBeenCalled(); expect(f.database.query).not.toHaveBeenCalled();
});
it('rejects the wrong store or inactive owner before reviewing images', async () => {
 const f = await fixture(); await expect(importStudioModels({ ...f, storage: { storageIdentity: 'other' } })).rejects.toThrow();
 f.database.query.mockResolvedValueOnce({ rows: [{ account_status: 'restricted' }] });
 await expect(importStudioModels(f)).rejects.toThrow(); expect(f.operations.ingest).not.toHaveBeenCalled();
});
it('imports immutable IDs under the platform owner and reads all catalog images back', async () => {
 const f = await fixture(); expect(await importStudioModels(f)).toMatchObject({ status: 'studio-models-imported', modelCount: 4, generationCalls: 0, userCreditCharges: 0 });
 for (const [source, bytes] of f.operations.ingest.mock.calls) {
  expect(source).toMatchObject({ userId: OWNER, storageIdentity: STORAGE, expiresAt: null, retention: 'until_revoked' });
  expect(bytes.length).toBe(source.byteLength);
 }
 const catalog = f.operations.prepareImport.mock.calls[0][0];
 expect(f.operations.executeImport).toHaveBeenCalledWith(catalog, 'a'.repeat(64), expect.any(AbortSignal));
 expect(f.media.readModel).toHaveBeenCalledTimes(4);
});
it('does not publish a partially reviewed batch or report success on corrupt read-back', async () => {
 const f = await fixture(); f.operations.ingest.mockRejectedValueOnce(Error('review unknown'));
 await expect(importStudioModels(f)).rejects.toThrow(); expect(f.operations.executeImport).not.toHaveBeenCalled();
 const g = await fixture(); g.media.readModel.mockResolvedValueOnce({ bytes: Buffer.alloc(32) });
 await expect(importStudioModels(g)).rejects.toThrow();
});
