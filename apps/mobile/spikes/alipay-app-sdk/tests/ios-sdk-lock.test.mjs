import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifySdk } from '../modules/alipay/ios/verify-sdk.mjs';

test('resolved vendor verification detects changed/missing bytes and rejects escaping paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ido-alipay-sdk-check-'));
  const bytes = 'synthetic native binary';
  const hash = createHash('sha256').update(bytes).digest('hex');
  const lock = { version: '15.8.30', files: { 'AlipaySDK.framework/AlipaySDK': hash } };
  try {
    await mkdir(join(root, 'AlipaySDK.framework'));
    const file = join(root, 'AlipaySDK.framework/AlipaySDK');
    await writeFile(file, bytes);
    assert.deepEqual(await verifySdk(root, lock), { status: 'ALIPAY_SDK_BYTES_VERIFIED', files: 1 });
    await writeFile(file, 'changed binary');
    await assert.rejects(verifySdk(root, lock));
    for (const name of ['../outside', '/absolute', 'a/../../escape', 'a\\escape', 'a//b']) {
      await assert.rejects(verifySdk(root, { version: '15.8.30', files: { [name]: hash } }));
    }
    await assert.rejects(verifySdk(root, { version: '15.8.31', files: lock.files }));
    await assert.rejects(verifySdk(root, { version: '15.8.30', files: {} }));
    await rm(file);
    await assert.rejects(verifySdk(root, lock));
  } finally {
    // Only the exact fresh test directory created above is removed.
    await rm(root, { recursive: true });
  }
});
