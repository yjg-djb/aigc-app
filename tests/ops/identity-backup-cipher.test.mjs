import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { encryptBackup, decryptBackup } from '../../ops/mobile-candidate/identity-backup-cipher.mjs';

const plain = Buffer.concat([Buffer.from('PGDMP'), randomBytes(300)]);
const key = randomBytes(32);

test('identity envelope round trips arbitrary binary dump bytes with fresh nonces', () => {
  const first = encryptBackup(plain, key), second = encryptBackup(plain, key);
  assert.notDeepEqual(first, second);
  assert.deepEqual(decryptBackup(first, key), plain);
  assert.deepEqual(decryptBackup(second, key), plain);
});

test('every changed envelope byte, wrong key and truncation is rejected', () => {
  const sealed = encryptBackup(plain, key);
  for (let i = 0; i < sealed.length; i++) {
    const changed = Buffer.from(sealed); changed[i] ^= 1;
    assert.throws(() => decryptBackup(changed, key));
  }
  assert.throws(() => decryptBackup(sealed, randomBytes(32)));
  for (const length of [0, 5, 64, sealed.length - 1]) assert.throws(() => decryptBackup(sealed.subarray(0, length), key));
});

test('non-dumps and invalid keys never produce an envelope', () => {
  for (const data of [Buffer.alloc(63), Buffer.alloc(300), 'PGDMP']) assert.throws(() => encryptBackup(data, key));
  for (const invalid of [Buffer.alloc(31), Buffer.alloc(33), key.toString('hex')]) assert.throws(() => encryptBackup(plain, invalid));
});

test('CLI emits zero plaintext on authentication failure and hides input in errors', () => {
  const sealed = encryptBackup(plain, key); sealed[sealed.length - 1] ^= 1;
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../ops/mobile-candidate/identity-backup-cipher.mjs', import.meta.url)), '--decrypt'],
    { input: Buffer.concat([Buffer.from(key.toString('hex') + '\n'), sealed]), timeout: 10000 });
  assert.equal(result.status, 1);
  assert.equal(result.stdout.length, 0);
  assert.equal(result.stderr.toString(), 'IDENTITY_BACKUP_CIPHER_FAILED\n');
});
