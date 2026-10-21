import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { PINS, safePath, parseTar, decodeStoreRecord, verifyPackage, compatiblePackage, readSourceArchive, packageLocation, verifyWebResult, main } from './build-management-web.mjs';

// Synthetic fixtures exercise refusal boundaries; they are not production build evidence.
const digest = (bytes) => createHash('sha512').update(bytes).digest('hex');
function encode(value) {
  if (typeof value === 'string') { const raw = Buffer.from(value); if (raw.length < 32) return Buffer.concat([Buffer.from([0xa0 + raw.length]), raw]); assert(raw.length < 256); return Buffer.concat([Buffer.from([0xd9, raw.length]), raw]); }
  if (typeof value === 'number') { const raw = Buffer.alloc(5); raw[0] = 0xce; raw.writeUInt32BE(value, 1); return raw; }
  if (Array.isArray(value)) return Buffer.concat([Buffer.from([0x90 + value.length]), ...value.map(encode)]);
  if (value === false) return Buffer.from([0xc2]);
  const entries = Object.entries(value); assert(entries.length < 16);
  return Buffer.concat([Buffer.from([0x80 + entries.length]), ...entries.flatMap(([key, item]) => [encode(key), encode(item)])]);
}
function tarMember(name, content = Buffer.from('hello'), type = '0') {
  const header = Buffer.alloc(512);
  const put = (text, offset, length) => header.write(text, offset, length, 'ascii');
  put(name, 0, 100); put('0000644\0', 100, 8); put('0000000\0', 108, 8); put('0000000\0', 116, 8);
  put(`${content.length.toString(8).padStart(11, '0')}\0`, 124, 12); put('00000000000\0', 136, 12);
  put('        ', 148, 8); put(type, 156, 1); put('ustar\0', 257, 6); put('00', 263, 2);
  const checksum = header.reduce((sum, byte) => sum + byte, 0); put(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8);
  return Buffer.concat([header, content, Buffer.alloc((512 - content.length % 512) % 512)]);
}
const tar = (...members) => Buffer.concat([...members, Buffer.alloc(1024)]);

test('safe paths reject traversal, absolute paths, ADS, backslashes and empty segments', () => {
  assert.equal(safePath('src/app/a.ts'), 'src/app/a.ts');
  for (const value of ['../a', '/a', 'C:/a', 'a:stream', 'a\\b', 'a//b', './a', 'a/../b', 'a\0b', '']) assert.throws(() => safePath(value), /WEB_UNSAFE_PATH/);
});
test('USTAR regular members are read in memory with exact bytes', () => {
  const result = parseTar(tar(tarMember('web/source/a.txt'))); assert.equal(result.get('web/source/a.txt').toString(), 'hello');
});
test('archive links, duplicates, traversal, checksum corruption and nonzero trailing bytes are refused', () => {
  assert.throws(() => parseTar(tar(tarMember('a', Buffer.alloc(0), '2'))), /WEB_TAR_NON_REGULAR/);
  assert.throws(() => parseTar(tar(tarMember('a'), tarMember('a'))), /WEB_TAR_DUPLICATE/);
  assert.throws(() => parseTar(tar(tarMember('../a'))), /WEB_UNSAFE_PATH/);
  const corrupt = tar(tarMember('a')); corrupt[50] = 1; assert.throws(() => parseTar(corrupt), /WEB_TAR_CHECKSUM/);
  const trailing = tar(tarMember('a')); trailing[trailing.length - 1] = 1; assert.throws(() => parseTar(trailing), /WEB_TAR_TRAILING_DATA/);
});
test('pnpm record definitions reuse keys and preserve integer sizes', () => {
  const record = Buffer.concat([Buffer.from([0xd4, 0x72, 0x40]), encode(['name', 'files']), encode('fixture'), encode({ 'a.js': { size: 4, mode: 420, digest: 'abcd' } })]);
  const value = decodeStoreRecord(record); assert.equal(value.name, 'fixture'); assert.equal(value.files['a.js'].size, 4);
});
test('store decoder refuses unknown extensions, truncated records and extra bytes', () => {
  assert.throws(() => decodeStoreRecord(Buffer.from([0xd4, 0x73, 0x40])), /WEB_STORE_EXTENSION/);
  assert.throws(() => decodeStoreRecord(Buffer.from([0xd9, 5, 1])), /WEB_STORE_TRUNCATED/);
  assert.throws(() => decodeStoreRecord(Buffer.from([0x80, 1])), /WEB_STORE_TRAILING_DATA/);
});
test('optional platform filter respects allow and deny lists, never ignores required native targets', () => {
  assert.equal(compatiblePackage({ os: ['linux'], cpu: ['x64'] }, 'win32', 'x64'), false);
  assert.equal(compatiblePackage({ os: ['win32'], cpu: ['arm64'] }, 'win32', 'x64'), false);
  assert.equal(compatiblePackage({ os: ['!win32'] }, 'win32', 'x64'), false);
  assert.equal(compatiblePackage({ os: ['!linux'] }, 'win32', 'x64'), true);
  assert.equal(compatiblePackage({ os: ['win32'], cpu: ['x64'] }, 'win32', 'x64'), true);
});
test('isolated package paths retain Vite node_modules and package-name semantics', () => {
  const path = packageLocation('isolated', 4, 'react').replaceAll('\\', '/');
  assert.match(path, /\/node_modules\/\.review11\/p4\/node_modules\/react$/);
  assert.match(packageLocation('isolated', 2, '@babel/core').replaceAll('\\', '/'), /\/node_modules\/@babel\/core$/);
  assert.throws(() => packageLocation('isolated', -1, 'react'), /WEB_PACKAGE_SLOT/);
});

async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), 'review11-web-test-'));
  context.after(() => {
    assert(resolve(root).startsWith(`${resolve(tmpdir())}${sep}`));
    assert(basename(root).startsWith('review11-web-test-'));
    return rm(root, { recursive: true, force: true });
  });
  const packageDirectory = join(root, 'package'); const store = join(root, 'store');
  await mkdir(packageDirectory); const files = { 'package.json': Buffer.from('{"name":"fixture","version":"1.0.0"}\n'), 'index.js': Buffer.from('export const value = 1;\n') };
  const index = { requiresBuild: false, manifest: { name: 'fixture', version: '1.0.0' }, algo: 'sha512', files: {} };
  for (const [name, raw] of Object.entries(files)) {
    const sha = digest(raw); index.files[name] = { digest: sha, size: raw.length, mode: 420 };
    await writeFile(join(packageDirectory, name), raw); const cache = join(store, 'files', sha.slice(0, 2), sha.slice(2)); await mkdir(join(store, 'files', sha.slice(0, 2)), { recursive: true }); await writeFile(cache, raw);
  }
  const integrity = `sha512-${Buffer.alloc(64, 42).toString('base64')}`;
  const database = { prepare: (sql) => { assert.equal(sql, 'SELECT data FROM package_index WHERE key = ?'); return { get: (key) => { assert.equal(key, `${integrity}\tfixture@1.0.0`); return { data: encode(index) }; } }; } };
  return { root, packageDirectory, store, integrity, index, database };
}
test('package verifier matches every installed and CAS file with the integrity-keyed index', async (context) => {
  const value = await fixture(context); const report = await verifyPackage(value.packageDirectory, 'fixture', '1.0.0', value.integrity, value.store, value.database); assert.equal(report.files.length, 2);
});
test('installed file mutation is refused even when manifest and lock identity are unchanged', async (context) => {
  const value = await fixture(context); await writeFile(join(value.packageDirectory, 'index.js'), 'export const value = 2;\n');
  await assert.rejects(verifyPackage(value.packageDirectory, 'fixture', '1.0.0', value.integrity, value.store, value.database), /WEB_PACKAGE_FILE_DIGEST/);
});
test('extra untracked package content is refused', async (context) => {
  const value = await fixture(context); await writeFile(join(value.packageDirectory, 'untracked.js'), '');
  await assert.rejects(verifyPackage(value.packageDirectory, 'fixture', '1.0.0', value.integrity, value.store, value.database), /WEB_PACKAGE_MEMBERS/);
});
test('missing and altered CAS entries are not treated as verified', async (context) => {
  const value = await fixture(context); const sha = value.index.files['index.js'].digest; await writeFile(join(value.store, 'files', sha.slice(0, 2), sha.slice(2)), 'corrupt');
  await assert.rejects(verifyPackage(value.packageDirectory, 'fixture', '1.0.0', value.integrity, value.store, value.database), /WEB_CAS_DIGEST/);
});
test('wrong package index identity and absent integrity records are refused', async (context) => {
  const value = await fixture(context); value.index.manifest.version = '2.0.0';
  await assert.rejects(verifyPackage(value.packageDirectory, 'fixture', '1.0.0', value.integrity, value.store, value.database), /WEB_STORE_INDEX_IDENTITY/);
  await assert.rejects(verifyPackage(value.packageDirectory, 'fixture', '1.0.0', value.integrity, value.store, { prepare: () => ({ get: () => undefined }) }), /WEB_STORE_INDEX_MISSING/);
});
test('source archive pin refuses synthetic bytes before parsing or running any build', async (context) => {
  const value = await fixture(context); const archive = join(value.root, 'wrong.tar.gz'); await writeFile(archive, 'not the sealed archive');
  await assert.rejects(readSourceArchive(archive), /WEB_ARCHIVE_PIN/);
});
test('failed audit records blocked status and never claims a build', async (context) => {
  const value = await fixture(context); const archive = join(value.root, 'wrong.tar.gz'); const output = join(value.root, 'out'); await writeFile(archive, 'bad');
  await assert.rejects(main(['audit', archive, value.packageDirectory, value.store, output]), /WEB_ARCHIVE_PIN/);
  const receipt = JSON.parse(await readFile(join(output, 'build-receipt.json'))); assert.equal(receipt.webBuilt, false); assert.equal(receipt.rolloutReady, false); assert.equal(receipt.status, 'blocked');
});
test('existing output is not overwritten', async (context) => {
  const value = await fixture(context); await assert.rejects(main(['audit', 'unused', value.packageDirectory, value.store, value.root]), { code: 'EEXIST' });
});

async function webFixture(context) {
  const value = await fixture(context); const directory = join(value.root, 'web'); await mkdir(join(directory, '.vite'), { recursive: true });
  const files = { 'index.html': Buffer.from('<!doctype html><title>Synthetic test only</title>'), '.vite/manifest.json': Buffer.from('{"management.html":{"file":"assets/test.js","isEntry":true}}'), 'assets/test.js': Buffer.from('export {};') };
  const manifest = { format: 'ido-purchase-management-web-v1', sourceManifestSha256: PINS.sourceManifestSha256, deploymentReady: false, mobileBuilds: 0, basePath: '/manage/', files: [] };
  for (const [path, raw] of Object.entries(files)) {
    await mkdir(join(directory, path, '..'), { recursive: true }); await writeFile(join(directory, path), raw);
    manifest.files.push({ path, bytes: raw.length, sha256: createHash('sha256').update(raw).digest('hex') });
  }
  await writeFile(join(directory, 'management-web-manifest.json'), JSON.stringify(manifest)); return directory;
}
test('web output verification checks manifest membership and every emitted file hash', async (context) => {
  const directory = await webFixture(context); assert.equal((await verifyWebResult(directory)).fileCount, 3);
  await writeFile(join(directory, 'assets/test.js'), 'export const altered = true;');
  await assert.rejects(verifyWebResult(directory), /WEB_RESULT_DIGEST/);
});
test('undeclared web outputs, including node_modules, fail result verification', async (context) => {
  const directory = await webFixture(context); await mkdir(join(directory, 'node_modules')); await writeFile(join(directory, 'node_modules', 'unexpected.js'), '');
  await assert.rejects(verifyWebResult(directory), /WEB_RESULT_MEMBERS/);
});
