import { createHash } from 'node:crypto';
import { readFile, lstat } from 'node:fs/promises';
import { join, resolve, extname } from 'node:path';

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

/** Load only a hash-pinned, read-only mounted build. No request can select a filesystem path. */
export async function loadManagementWeb(directory, expectedManifestSha256, expectedOrigin) {
  if (!/^[a-f0-9]{64}$/u.test(expectedManifestSha256)) throw Error('WEB_MANIFEST_PIN_REQUIRED');
  const root = resolve(directory);
  if (!(await lstat(root)).isDirectory() || (await lstat(root)).isSymbolicLink()) throw Error('WEB_ROOT_REJECTED');
  const read = async path => {
    let current = root;
    for (const part of path.split('/')) {
      current = join(current, part);
      if ((await lstat(current)).isSymbolicLink()) throw Error('WEB_LINK_REJECTED');
    }
    const stat = await lstat(current);
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error('WEB_FILE_LIMIT');
    return readFile(current);
  };
  const manifestRaw = await read('management-web-manifest.json');
  if (manifestRaw.length > 262144 || sha(manifestRaw) !== expectedManifestSha256) throw Error('WEB_MANIFEST_MISMATCH');
  const manifest = JSON.parse(manifestRaw.toString());
  if (manifest.format !== 'ido-management-web-v1' || manifest.origin !== expectedOrigin || manifest.basePath !== '/manage/'
    || manifest.environment?.VITE_APP_RUNTIME_MODE !== 'staging' || !Array.isArray(manifest.files)
    || manifest.files.length < 2 || manifest.files.length > 1024) throw Error('WEB_MANIFEST_INVALID');
  const assets = new Map(), seen = new Set();
  let total = 0;
  for (const file of manifest.files) {
    if (typeof file.path !== 'string' || !/^(?:index\.html|\.vite\/manifest\.json|assets\/[A-Za-z0-9_-]+\.[A-Za-z0-9]+)$/u.test(file.path)
      || seen.has(file.path)) throw Error('WEB_FILE_PATH_REJECTED');
    seen.add(file.path);
    const bytes = await read(file.path);
    total += bytes.length;
    if (total > 32 * 1024 * 1024 || bytes.length !== file.bytes || sha(bytes) !== file.sha256) throw Error('WEB_FILE_MISMATCH');
    if (file.path === '.vite/manifest.json') continue;
    const type = mime[extname(file.path)];
    if (!type) throw Error('WEB_FILE_TYPE_REJECTED');
    assets.set(`/manage/${file.path}`, { bytes, type });
  }
  if (!assets.has('/manage/index.html')) throw Error('WEB_INDEX_REQUIRED');
  return (request, response) => {
    const raw = request.url ?? '', path = raw.split('?', 1)[0];
    if (path !== '/manage' && !path.startsWith('/manage/')) return false;
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('x-frame-options', 'DENY');
    response.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405, { allow: 'GET, HEAD' }); response.end(); return true; }
    const valid = raw.length <= 8192 && !raw.includes('#') && !/[%\\;]/u.test(path)
      && ![...path].some(char => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127)
      && !path.includes('//') && !path.split('/').some(part => part === '.' || part === '..');
    const page = valid && /^\/manage(?:\/?|\/(?:store|platform)(?:\/[A-Za-z0-9_-]+)*\/?)$/u.test(path);
    const item = valid ? assets.get(page ? '/manage/index.html' : path) : undefined;
    if (!item) { response.writeHead(404); response.end(); return true; }
    response.writeHead(200, { 'content-type': item.type, 'content-length': item.bytes.length });
    response.end(request.method === 'HEAD' ? undefined : item.bytes);
    return true;
  };
}
