import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root = new URL('./', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('mobile-images-manifest.json', root), 'utf8'));
const files = [...manifest.files], verified = [];
async function worker() {
  while (files.length) {
    const item = files.shift();
    const response = await fetch(`https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/${item.name}`, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    const bytes = Buffer.from(await response.arrayBuffer());
    if (response.status !== 200 || response.headers.get('content-type') !== 'image/jpeg' || bytes.length !== item.bytes || createHash('sha256').update(bytes).digest('hex') !== item.sha256) throw Error(`IMAGE_MISMATCH:${item.name}`);
    verified.push(item.name);
  }
}
await Promise.all([worker(), worker(), worker()]);
const result = { version: manifest.version, checkedAt: new Date().toISOString(), count: verified.length, files: verified.sort(), bytes: manifest.files.reduce((n, item) => n + item.bytes, 0) };
await writeFile(new URL('delivery/mobile-images-verification.json', root), JSON.stringify(result, null, 2)+'\n');
console.log(JSON.stringify({ count: result.count, bytes: result.bytes }));
