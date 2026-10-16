import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const fail = () => { throw new Error('WECHAT_SDK_BYTES_INVALID'); };
// Inspect the actual resolved SDK. Never execute code from its download archive.
export async function verifySdk(rootInput, lock) {
  if (lock?.pod !== 'WechatOpenSDK-XCFramework' || lock.version !== '2.0.9' || !lock.files || !Object.keys(lock.files).length) fail();
  const root = await realpath(rootInput);
  for (const [name, hash] of Object.entries(lock.files)) {
    if (isAbsolute(name) || name.includes('\\') || name.split('/').some(part => ['', '.', '..'].includes(part))
      || !/^[a-f0-9]{64}$/u.test(hash)) fail();
    const file = join(root, name), info = await lstat(file), actual = await realpath(file);
    const relativePath = relative(root, actual);
    if (!info.isFile() || info.isSymbolicLink() || isAbsolute(relativePath) || relativePath.startsWith('..')) fail();
    if (createHash('sha256').update(await readFile(actual)).digest('hex') !== hash) fail();
  }
  return { status: 'WECHAT_SDK_BYTES_VERIFIED', files: Object.keys(lock.files).length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3) fail();
    const lock = JSON.parse(await readFile(join(dirname(fileURLToPath(import.meta.url)), '../ios-sdk-lock.json'), 'utf8'));
    console.log(JSON.stringify(await verifySdk(process.argv[2], lock)));
  } catch {
    console.error('WECHAT_SDK_BYTES_INVALID');
    process.exitCode = 1;
  }
}
