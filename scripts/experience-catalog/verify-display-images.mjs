// Release gate for any mobile build that loads `.display-v1.jpg`: every derivative must be served
// byte-exact before the APP may request it. Read-only public GETs; writes the verification record on success.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root = new URL('./', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('display-images-manifest.json', root), 'utf8'));
const files = [...manifest.files], verified = [], failures = [];
async function worker() {
  while (files.length) {
    const item = files.shift();
    try {
      const response = await fetch(`https://staging.fcztcx.com${manifest.basePath}${item.name}`, { signal: AbortSignal.timeout(20000), redirect: 'error' });
      const bytes = Buffer.from(await response.arrayBuffer());
      if (response.status !== 200 || response.headers.get('content-type') !== 'image/jpeg' || bytes.length !== item.bytes || createHash('sha256').update(bytes).digest('hex') !== item.sha256) failures.push(`${item.name}:${response.status}`);
      else verified.push(item.name);
    } catch (error) { failures.push(`${item.name}:${error.name}`); }
  }
}
await Promise.all([worker(), worker(), worker()]);
if (failures.length) { console.log(JSON.stringify({ status: 'display-images-not-ready', failed: failures.length, sample: failures.sort().slice(0, 3) })); process.exit(1); }
const result = { version: manifest.version, checkedAt: new Date().toISOString(), count: verified.length, files: verified.sort(), bytes: manifest.bytes };
await writeFile(new URL('delivery/display-images-verification.json', root), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ status: 'display-images-ready', count: result.count, bytes: result.bytes }));
