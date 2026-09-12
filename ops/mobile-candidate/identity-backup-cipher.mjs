import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// Separate authenticated envelope: never accept an AI/business-database backup.
export const LIMIT = 128 * 1024 * 1024;
const binding = Buffer.from('ido-keycloak-pg-backup-v1\n34bcd68236c945dcaa6c181b1d505867\nkeycloak\n');
const magic = Buffer.from('PGDMP');
const overhead = binding.length + 28;
function requireValue(value) { if (!value) throw Error('IDENTITY_BACKUP_INVALID'); }

export function encryptBackup(plain, key) {
  requireValue(Buffer.isBuffer(key) && key.length === 32 && Buffer.isBuffer(plain)
    && plain.length >= 64 && plain.length <= LIMIT && plain.subarray(0, 5).equals(magic));
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(binding);
  return Buffer.concat([binding, nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

export function decryptBackup(sealed, key) {
  requireValue(Buffer.isBuffer(key) && key.length === 32 && Buffer.isBuffer(sealed)
    && sealed.length >= overhead + 64 && sealed.length <= overhead + LIMIT
    && sealed.subarray(0, binding.length).equals(binding));
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(binding.length, binding.length + 12));
  decipher.setAAD(binding);
  decipher.setAuthTag(sealed.subarray(-16));
  const unverified = decipher.update(sealed.subarray(binding.length + 12, -16));
  try {
    // No plaintext is returned or written until the complete authentication tag passes.
    const plain = Buffer.concat([unverified, decipher.final()]);
    requireValue(plain.subarray(0, 5).equals(magic));
    return plain;
  } finally { unverified.fill(0); }
}

async function main() {
  requireValue(process.argv.length === 3 && ['--encrypt', '--decrypt'].includes(process.argv[2]));
  let total = 0, raw, key, output;
  const chunks = [];
  const timer = setTimeout(() => process.stdin.destroy(Error('IDENTITY_BACKUP_TIMEOUT')), 120_000);
  try {
    for await (const chunk of process.stdin) {
      total += chunk.length;
      requireValue(total <= LIMIT + overhead + 65);
      chunks.push(chunk);
    }
    raw = Buffer.concat(chunks);
    requireValue(raw[64] === 10 && /^[a-f0-9]{64}$/u.test(raw.subarray(0, 64).toString('ascii')));
    key = Buffer.from(raw.subarray(0, 64).toString('ascii'), 'hex');
    output = process.argv[2] === '--encrypt' ? encryptBackup(raw.subarray(65), key) : decryptBackup(raw.subarray(65), key);
    await new Promise((resolve, reject) => process.stdout.write(output, error => error ? reject(error) : resolve()));
  } finally {
    clearTimeout(timer);
    chunks.forEach(chunk => chunk.fill(0));
    raw?.fill(0); key?.fill(0); output?.fill(0);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { process.stderr.write('IDENTITY_BACKUP_CIPHER_FAILED\n'); process.exitCode = 1; });
}
