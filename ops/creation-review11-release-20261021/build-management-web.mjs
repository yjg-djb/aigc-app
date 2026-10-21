import { createHash } from 'node:crypto';
import { readFile, readdir, lstat, realpath, mkdir, writeFile, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

export const PINS = Object.freeze({
  sourceCommit: '631f201c90eafcd9560931a756e0b5f4a7f4556c',
  archiveBytes: 1515720,
  archiveSha256: 'eb0867bd58e9e86e8d65f793eb0152f5f6e11c84d2fbdca336bbf95ed81d74e9',
  sourceManifestSha256: '40c3171f11f94341e6fa1559bab3c68e9c58a71434aed6726ea2fc96df6a5c17',
  lockSha256: 'f17e3464e06d3868d050a4440bab52ad40470757efea5dc340a23b55f46d863f',
  builder: 'ops/designer-workspace/build-purchase-management.mjs',
  builderSha256: '8bd01896f8b7afcee720f9736682126b0c353e01fc47dcf919d354d5a3407167',
});
export const ROOT_PACKAGES = Object.freeze([
  '@tailwindcss/vite', '@vitejs/plugin-react', 'keycloak-js', 'lucide-react',
  'react', 'react-dom', 'react-router', 'tailwindcss', 'tw-animate-css', 'vite',
]);
const hash = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex');
const pin = (bytes) => ({ bytes: bytes.length, sha256: hash(bytes) });
const fail = (code) => { throw new Error(code); };
const check = (condition, code) => { if (!condition) fail(code); };
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const plain = (value) => value && typeof value === 'object' && !Array.isArray(value);

export function safePath(name) {
  check(typeof name === 'string' && name.length > 0 && !name.includes('\\')
    && !name.includes('\0') && !name.includes(':') && !name.startsWith('/')
    && name.split('/').every((part) => part && part !== '.' && part !== '..'), 'WEB_UNSAFE_PATH');
  return name;
}

// Only the reviewed regular-file USTAR archive is accepted. No extraction API follows links.
export function parseTar(bytes) {
  const files = new Map();
  let offset = 0;
  const field = (block, start, length) => block.subarray(start, start + length).toString('utf8').replace(/\0.*$/s, '');
  const octal = (block, start, length) => {
    const value = field(block, start, length).trim();
    check(/^[0-7]+$/.test(value), 'WEB_TAR_NUMBER');
    return Number.parseInt(value, 8);
  };
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      check(bytes.subarray(offset).every((byte) => byte === 0), 'WEB_TAR_TRAILING_DATA');
      return files;
    }
    const expected = octal(header, 148, 8);
    const checksum = header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
    check(checksum === expected, 'WEB_TAR_CHECKSUM');
    check(field(header, 257, 6) === 'ustar', 'WEB_TAR_FORMAT');
    check(header[156] === 48 || header[156] === 0, 'WEB_TAR_NON_REGULAR');
    check(!field(header, 157, 100), 'WEB_TAR_LINK');
    const prefix = field(header, 345, 155);
    const name = safePath(`${prefix ? `${prefix}/` : ''}${field(header, 0, 100)}`);
    check(!files.has(name), 'WEB_TAR_DUPLICATE');
    const size = octal(header, 124, 12);
    check(Number.isSafeInteger(size) && size <= 32 * 1024 * 1024 && offset + 512 + size <= bytes.length, 'WEB_TAR_SIZE');
    files.set(name, bytes.subarray(offset + 512, offset + 512 + size));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  fail('WEB_TAR_END');
}

export async function readSourceArchive(filename) {
  check((await lstat(filename)).isFile(), 'WEB_ARCHIVE_NOT_FILE');
  const archive = await readFile(filename);
  check(archive.length === PINS.archiveBytes && hash(archive) === PINS.archiveSha256, 'WEB_ARCHIVE_PIN');
  const members = parseTar(gunzipSync(archive, { maxOutputLength: 64 * 1024 * 1024 }));
  const files = new Map([...members].filter(([name]) => name.startsWith('web/source/')).map(([name, raw]) => [name.slice(11), raw]));
  const rawManifest = files.get('purchase-source-manifest.json');
  check(rawManifest && hash(rawManifest) === PINS.sourceManifestSha256, 'WEB_SOURCE_MANIFEST_PIN');
  const manifest = JSON.parse(rawManifest);
  check(manifest.format === 'ido-purchase-source-delivery-v1' && plain(manifest.files), 'WEB_SOURCE_MANIFEST_FORMAT');
  check(files.size === 335 && Object.keys(manifest.files).length === 334, 'WEB_SOURCE_COUNT');
  const seen = new Set();
  for (const [path, item] of Object.entries(manifest.files)) {
    safePath(path);
    check(!seen.has(path), 'WEB_SOURCE_DUPLICATE');
    seen.add(path);
    const raw = files.get(path);
    check(raw && raw.length === item.bytes && hash(raw) === item.sha256, 'WEB_SOURCE_FILE_PIN');
  }
  check(hash(files.get('pnpm-lock.yaml')) === PINS.lockSha256, 'WEB_LOCK_PIN');
  check(hash(files.get(PINS.builder)) === PINS.builderSha256, 'WEB_BUILDER_PIN');
  return { files, manifest, archive: pin(archive) };
}

// Narrow read-only decoder for pnpm v11 package_index records. Unsupported extensions fail closed.
export function decodeStoreRecord(input) {
  const bytes = Buffer.from(input);
  let offset = 0;
  const records = new Map();
  const take = (size) => { check(Number.isSafeInteger(size) && size >= 0 && offset + size <= bytes.length, 'WEB_STORE_TRUNCATED'); const start = offset; offset += size; return start; };
  const number = (size, method) => bytes[method](take(size));
  const string = (size) => bytes.toString('utf8', take(size), offset);
  const array = (size) => { check(size <= 100000, 'WEB_STORE_COLLECTION'); return Array.from({ length: size }, () => read()); };
  const object = (keys) => {
    const result = Object.create(null);
    for (const key of keys) { check(typeof key === 'string' && !Object.hasOwn(result, key), 'WEB_STORE_KEY'); result[key] = read(); }
    return result;
  };
  const map = (size) => { check(size <= 100000, 'WEB_STORE_COLLECTION'); const result = Object.create(null); for (let index = 0; index < size; index++) { const key = read(); check(typeof key === 'string' && !Object.hasOwn(result, key), 'WEB_STORE_KEY'); result[key] = read(); } return result; };
  function read() {
    const tag = number(1, 'readUInt8');
    if (tag < 0x40) return tag;
    if (tag < 0x80) return records.has(tag) ? object(records.get(tag)) : tag;
    if (tag < 0x90) return map(tag - 0x80);
    if (tag < 0xa0) return array(tag - 0x90);
    if (tag < 0xc0) return string(tag - 0xa0);
    if (tag >= 0xe0) return tag - 256;
    switch (tag) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xcc: return number(1, 'readUInt8');
      case 0xcd: return number(2, 'readUInt16BE');
      case 0xce: return number(4, 'readUInt32BE');
      case 0xcf: { const value = number(8, 'readBigUInt64BE'); check(value <= BigInt(Number.MAX_SAFE_INTEGER), 'WEB_STORE_INTEGER'); return Number(value); }
      case 0xd0: return number(1, 'readInt8');
      case 0xd1: return number(2, 'readInt16BE');
      case 0xd2: return number(4, 'readInt32BE');
      case 0xca: return number(4, 'readFloatBE');
      case 0xcb: return number(8, 'readDoubleBE');
      case 0xd9: return string(number(1, 'readUInt8'));
      case 0xda: return string(number(2, 'readUInt16BE'));
      case 0xdb: return string(number(4, 'readUInt32BE'));
      case 0xdc: return array(number(2, 'readUInt16BE'));
      case 0xdd: return array(number(4, 'readUInt32BE'));
      case 0xde: return map(number(2, 'readUInt16BE'));
      case 0xdf: return map(number(4, 'readUInt32BE'));
      case 0xd4: {
        const type = number(1, 'readUInt8');
        const id = number(1, 'readUInt8');
        if (type === 0 && id === 0) return undefined;
        check(type === 0x72 && id >= 0x40 && id < 0x80 && !records.has(id), 'WEB_STORE_EXTENSION');
        const keys = read(); check(Array.isArray(keys), 'WEB_STORE_RECORD_KEYS'); records.set(id, keys); return object(keys);
      }
      default: fail('WEB_STORE_UNSUPPORTED_ENCODING');
    }
  }
  const result = read();
  check(offset === bytes.length && plain(result), 'WEB_STORE_TRAILING_DATA');
  return result;
}

async function listRegularFiles(root, excludeDependencies = true) {
  const files = [];
  async function walk(directory, prefix) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      // Package-local dependency links are verified separately against lock snapshots.
      if (excludeDependencies && entry.name === 'node_modules') continue;
      const name = safePath(`${prefix}${entry.name}`);
      const absolute = join(directory, entry.name);
      const info = await lstat(absolute);
      check(!info.isSymbolicLink(), 'WEB_PACKAGE_FILE_LINK');
      if (info.isDirectory()) await walk(absolute, `${name}/`);
      else { check(info.isFile(), 'WEB_PACKAGE_NON_FILE'); files.push(name); }
    }
  }
  await walk(root, '');
  return files.sort();
}

export async function verifyPackage(root, name, version, integrity, store, database) {
  check(/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity), 'WEB_PACKAGE_INTEGRITY');
  const key = `${integrity}\t${name}@${version}`;
  const row = database.prepare('SELECT data FROM package_index WHERE key = ?').get(key);
  check(row?.data, 'WEB_STORE_INDEX_MISSING');
  const entry = decodeStoreRecord(row.data);
  check(entry.algo === 'sha512' && entry.manifest?.name === name && entry.manifest?.version === version && plain(entry.files), 'WEB_STORE_INDEX_IDENTITY');
  const expected = Object.keys(entry.files).sort();
  check(expected.length > 0 && JSON.stringify(await listRegularFiles(root)) === JSON.stringify(expected), 'WEB_PACKAGE_MEMBERS');
  const items = [];
  for (const file of expected) {
    safePath(file);
    const value = entry.files[file];
    check(/^[a-f0-9]{128}$/.test(value.digest) && Number.isSafeInteger(value.size) && value.size >= 0 && Number.isInteger(value.mode), 'WEB_STORE_FILE_METADATA');
    const raw = await readFile(join(root, file));
    check(raw.length === value.size && hash(raw, 'sha512') === value.digest, 'WEB_PACKAGE_FILE_DIGEST');
    const cachePath = join(store, 'files', value.digest.slice(0, 2), `${value.digest.slice(2)}${value.mode & 0o111 ? '-exec' : ''}`);
    check((await lstat(cachePath)).isFile(), 'WEB_CAS_NOT_FILE');
    const cached = await readFile(cachePath);
    check(cached.length === value.size && hash(cached, 'sha512') === value.digest, 'WEB_CAS_DIGEST');
    items.push({ path: file, bytes: raw.length, sha512: value.digest, cachePath });
  }
  const packageJson = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  check(packageJson.name === name && packageJson.version === version, 'WEB_PACKAGE_IDENTITY');
  return { name, version, integrity, root, indexSha256: hash(row.data), files: items, packageJson };
}

export function compatiblePackage(value, platform = process.platform, architecture = process.arch) {
  const fits = (list, actual) => !list || (Array.isArray(list) && !list.includes(`!${actual}`) && (list.every((item) => item.startsWith('!')) || list.includes(actual)));
  return fits(value?.os, platform) && fits(value?.cpu, architecture);
}

async function locatePackage(from, name) {
  check(/^(@[a-zA-Z0-9._-]+\/)?[a-zA-Z0-9._-]+$/.test(name), 'WEB_PACKAGE_NAME');
  let directory = from;
  while (true) {
    const candidate = join(directory, 'node_modules', name);
    try { if ((await lstat(join(candidate, 'package.json'))).isFile()) return await realpath(candidate); }
    catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  fail('WEB_DEPENDENCY_MISSING');
}

export async function auditDependencies(source, nodeModules, storeDirectory) {
  check(process.platform === 'win32' && process.arch === 'x64', 'WEB_AUDIT_PLATFORM');
  check(/^v24\./.test(process.version) && Number(process.versions.node.split('.')[1]) >= 14, 'WEB_NODE_VERSION');
  const modules = await realpath(nodeModules);
  const store = await realpath(storeDirectory);
  const installedLock = await readFile(join(modules, '.pnpm', 'lock.yaml'));
  check(hash(installedLock) === PINS.lockSha256, 'WEB_INSTALLED_LOCK_PIN');
  const metadata = JSON.parse(await readFile(join(modules, '.modules.yaml'), 'utf8'));
  check(metadata.packageManager === 'pnpm@11.9.0' && metadata.nodeLinker === 'isolated', 'WEB_INSTALL_METADATA');
  const lockText = source.files.get('pnpm-lock.yaml').toString('utf8');
  const parserIntegrity = lockText.match(/^ {2}yaml@1\.10\.3:\r?\n {4}resolution: \{integrity: (sha512-[A-Za-z0-9+/=]+)\}/m)?.[1];
  check(parserIntegrity, 'WEB_LOCK_PARSER_PIN');
  const database = new DatabaseSync(`${pathToFileURL(join(store, 'index.db')).href}?immutable=1`, { readOnly: true });
  try {
    const parser = await verifyPackage(join(modules, '.pnpm', 'yaml@1.10.3', 'node_modules', 'yaml'), 'yaml', '1.10.3', parserIntegrity, store, database);
    check(!Object.keys(parser.packageJson.dependencies ?? {}).length, 'WEB_LOCK_PARSER_DEPENDENCIES');
    const require = createRequire(pathToFileURL(join(parser.root, 'package.json')));
    const lock = require(join(parser.root, 'index.js')).parse(lockText);
    check(lock.lockfileVersion === '9.0' && plain(lock.packages) && plain(lock.snapshots), 'WEB_LOCK_FORMAT');
    const importer = lock.importers?.['.'];
    check(importer && source.files.get('package.json'), 'WEB_IMPORTER');
    const pending = [];
    const packages = new Map();
    const skippedOptional = [];
    const roots = [];
    for (const name of ROOT_PACKAGES) {
      const item = importer.dependencies?.[name] ?? importer.devDependencies?.[name];
      check(item && typeof item.version === 'string', 'WEB_ROOT_LOCK_ENTRY');
      const root = await realpath(join(modules, name));
      const key = `${name}@${item.version}`;
      roots.push({ name, key }); pending.push({ name, reference: item.version, root });
    }
    while (pending.length) {
      const current = pending.shift();
      const key = `${current.name}@${current.reference}`;
      const version = current.reference.split('(')[0];
      check(/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version), 'WEB_LOCK_REFERENCE');
      if (packages.has(key)) { check(packages.get(key).root === current.root, 'WEB_DUPLICATE_RESOLUTION'); continue; }
      const definition = lock.packages[`${current.name}@${version}`];
      const snapshot = lock.snapshots[key];
      check(definition && snapshot && definition.resolution?.integrity, 'WEB_PACKAGE_LOCK_ENTRY');
      check(compatiblePackage(definition), 'WEB_PACKAGE_PLATFORM');
      const verified = await verifyPackage(current.root, current.name, version, definition.resolution.integrity, store, database);
      const item = { ...verified, key, dependencies: [] };
      packages.set(key, item);
      for (const [kind, dependencies] of [['required', snapshot.dependencies ?? {}], ['optional', snapshot.optionalDependencies ?? {}]]) {
        for (const [name, reference] of Object.entries(dependencies)) {
          const childDefinition = lock.packages[`${name}@${reference.split('(')[0]}`];
          check(childDefinition, 'WEB_CHILD_LOCK_ENTRY');
          if (kind === 'optional' && !compatiblePackage(childDefinition)) { skippedOptional.push({ parent: key, name, reference, reason: 'lock-os-or-cpu-mismatch' }); continue; }
          const root = await locatePackage(current.root, name);
          const childKey = `${name}@${reference}`;
          item.dependencies.push({ name, key: childKey }); pending.push({ name, reference, root });
        }
      }
    }
    return { packages, roots, parser, skippedOptional, installedLock: pin(installedLock), nodeVersion: process.version, packageManagerMetadata: metadata.packageManager,
      realNodeModules: modules, realStore: store, localStoreIndexMatchedLock: true, installedAndCacheFilesVerified: true,
      registryTarballsReDownloaded: false, lockGraphVerified: true };
  } finally { database.close(); }
}

function publicAudit(audit) {
  return { nodeVersion: audit.nodeVersion, platform: process.platform, architecture: process.arch,
    installedLock: audit.installedLock, packageManagerMetadata: audit.packageManagerMetadata,
    realNodeModules: audit.realNodeModules, realStore: audit.realStore,
    localStoreIndexMatchedLock: audit.localStoreIndexMatchedLock,
    installedAndCacheFilesVerified: audit.installedAndCacheFilesVerified, lockGraphVerified: audit.lockGraphVerified,
    registryTarballsReDownloaded: false, packageCount: audit.packages.size,
    fileCount: [...audit.packages.values()].reduce((sum, pkg) => sum + pkg.files.length, 0), roots: audit.roots,
    skippedOptional: audit.skippedOptional,
    packages: [...audit.packages.values()].map((pkg) => ({ key: pkg.key, integrity: pkg.integrity, indexSha256: pkg.indexSha256,
      files: pkg.files.map(({ path, bytes, sha512 }) => ({ path, bytes, sha512 })), dependencies: pkg.dependencies })),
    parser: { name: 'yaml', version: '1.10.3', integrity: audit.parser.integrity, indexSha256: audit.parser.indexSha256 },
  };
}

export function packageLocation(destination, index, name) {
  check(Number.isInteger(index) && index >= 0, 'WEB_PACKAGE_SLOT');
  safePath(name);
  // Vite's CommonJS handling and the committed manualChunks policy recognize node_modules paths.
  return join(destination, 'node_modules', '.review11', `p${index}`, 'node_modules', name);
}

async function installVerifiedGraph(audit, destination) {
  const locations = new Map([...audit.packages].map(([key, pkg], index) => [key, packageLocation(destination, index, pkg.name)]));
  for (const [key, pkg] of audit.packages) {
    const directory = locations.get(key);
    for (const item of pkg.files) {
      const raw = await readFile(item.cachePath);
      check(raw.length === item.bytes && hash(raw, 'sha512') === item.sha512, 'WEB_CAS_CHANGED');
      const target = join(directory, item.path); await mkdir(dirname(target), { recursive: true }); await writeFile(target, raw, { flag: 'wx' });
    }
  }
  async function link(directory, dependency) {
    const target = join(directory, 'node_modules', dependency.name);
    await mkdir(dirname(target), { recursive: true });
    await symlink(locations.get(dependency.key), target, 'junction');
  }
  for (const [key, pkg] of audit.packages) for (const dependency of pkg.dependencies) await link(locations.get(key), dependency);
  for (const dependency of audit.roots) await link(destination, dependency);
  return locations;
}

async function verifyMaterializedGraph(audit, locations, destination) {
  for (const [key, pkg] of audit.packages) {
    const directory = locations.get(key);
    check(JSON.stringify(await listRegularFiles(directory)) === JSON.stringify(pkg.files.map((item) => item.path)), 'WEB_MATERIALIZED_MEMBERS');
    for (const item of pkg.files) {
      const raw = await readFile(join(directory, item.path));
      check(raw.length === item.bytes && hash(raw, 'sha512') === item.sha512, 'WEB_MATERIALIZED_DIGEST');
    }
    for (const dependency of pkg.dependencies) check(await realpath(join(directory, 'node_modules', dependency.name)) === locations.get(dependency.key), 'WEB_MATERIALIZED_LINK');
  }
  for (const dependency of audit.roots) check(await realpath(join(destination, 'node_modules', dependency.name)) === locations.get(dependency.key), 'WEB_MATERIALIZED_ROOT_LINK');
}

export async function verifyWebResult(directory) {
  const raw = await readFile(join(directory, 'management-web-manifest.json'));
  const manifest = JSON.parse(raw);
  check(manifest.format === 'ido-purchase-management-web-v1' && manifest.sourceManifestSha256 === PINS.sourceManifestSha256
    && manifest.deploymentReady === false && manifest.mobileBuilds === 0 && manifest.basePath === '/manage/' && Array.isArray(manifest.files), 'WEB_RESULT_MANIFEST');
  const files = await listRegularFiles(directory, false);
  const names = manifest.files.map((item) => safePath(item.path));
  check(new Set(names).size === names.length && JSON.stringify([...names, 'management-web-manifest.json'].sort()) === JSON.stringify(files), 'WEB_RESULT_MEMBERS');
  check(names.includes('index.html') && names.includes('.vite/manifest.json') && !names.some((name) => name.endsWith('.map') || name === 'management.html'), 'WEB_RESULT_ENTRY');
  for (const item of manifest.files) {
    const content = await readFile(join(directory, item.path));
    check(content.length === item.bytes && hash(content) === item.sha256, 'WEB_RESULT_DIGEST');
  }
  const vite = JSON.parse(await readFile(join(directory, '.vite/manifest.json')));
  const entries = Object.entries(vite).filter(([, item]) => item.isEntry).map(([name]) => name);
  check(entries.length === 1 && entries[0] === 'management.html', 'WEB_RESULT_VITE_ENTRY');
  return { manifest, pin: pin(raw), fileCount: names.length };
}

export async function main(args) {
  const [action, archive, nodeModules, store, output] = args;
  check(args.length === 5 && ['audit', 'build'].includes(action), 'WEB_USAGE: audit|build archive node_modules pnpm-store new-output');
  const destination = resolve(output);
  check(!relative(resolve(nodeModules), destination).split(sep).every((part) => part !== '..'), 'WEB_OUTPUT_INSIDE_DEPENDENCIES');
  const base = { format: 'ido-review11-management-web-build-v1', sourceCommit: PINS.sourceCommit,
    archive: { bytes: PINS.archiveBytes, sha256: PINS.archiveSha256 },
    sourceManifestSha256: PINS.sourceManifestSha256, status: 'blocked', webBuilt: false,
    rolloutReady: false, deployed: false, mobileBuilds: 0, paidCalls: 0, networkAccessRequested: false,
    dependencyInstallationPerformed: false, packageLifecycleScriptsRun: false };
  await mkdir(destination); // New directory only; existing evidence is never replaced.
  let phase = 'verify-source-archive';
  try {
    const source = await readSourceArchive(archive);
    phase = 'verify-installed-and-cache-dependencies';
    const audit = await auditDependencies(source, nodeModules, store);
    await writeFile(join(destination, 'dependency-audit.json'), json(publicAudit(audit)), { flag: 'wx' });
    if (action === 'audit') {
      const receipt = { ...base, status: 'dependencies-verified', dependencyAudit: pin(await readFile(join(destination, 'dependency-audit.json'))) };
      await writeFile(join(destination, 'build-receipt.json'), json(receipt), { flag: 'wx' }); return receipt;
    }
    phase = 'materialize-verified-dependency-graph';
    const locations = await installVerifiedGraph(audit, destination);
    phase = 'verify-isolated-dependencies-before-build';
    await verifyMaterializedGraph(audit, locations, destination);
    phase = 'materialize-verified-source';
    const sourceDirectory = join(destination, 'source');
    for (const [name, raw] of source.files) { const target = join(sourceDirectory, name); await mkdir(dirname(target), { recursive: true }); await writeFile(target, raw, { flag: 'wx' }); }
    const environment = { PATH: dirname(process.execPath), SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, CI: '1', NO_COLOR: '1' };
    phase = 'run-fixed-management-builder';
    const run = spawnSync(process.execPath, [join(sourceDirectory, PINS.builder), sourceDirectory, join(destination, 'web'), PINS.sourceManifestSha256], {
      cwd: destination, env: environment, encoding: 'utf8', windowsHide: true, timeout: 180000, maxBuffer: 8 * 1024 * 1024,
    });
    await writeFile(join(destination, 'build.log'), `${run.stdout ?? ''}${run.stderr ?? ''}`, { flag: 'wx' });
    check(!run.error && run.status === 0, 'WEB_BUILDER_FAILED');
    phase = 'verify-build-result';
    await verifyMaterializedGraph(audit, locations, destination);
    const result = await verifyWebResult(join(destination, 'web'));
    const receipt = { ...base, status: 'local-management-web-built', webBuilt: true, dependencyTreeMaterialized: true,
      dependencyAudit: pin(await readFile(join(destination, 'dependency-audit.json'))), webManifest: result.pin, webFileCount: result.fileCount,
      budget: result.manifest.budget, isolatedDependenciesVerifiedBeforeAndAfter: true,
      limitations: ['Local pnpm store file digests were verified; registry tarballs were not downloaded again.', 'Management Vite build only; no full-repository TypeScript check, browser acceptance, deployment, or mobile build.'] };
    await writeFile(join(destination, 'build-receipt.json'), json(receipt), { flag: 'wx' }); return receipt;
  } catch (error) {
    const code = /^WEB_[A-Z_]+/.exec(error.message ?? '')?.[0] ?? error.code ?? 'WEB_UNEXPECTED_FAILURE';
    const receipt = { ...base, code, phase, ...(error.syscall ? { systemCall: error.syscall } : {}) };
    await writeFile(join(destination, 'build-receipt.json'), json(receipt), { flag: 'wx' }); throw new Error(code, { cause: error });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).then((receipt) => console.log(json(receipt))).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
