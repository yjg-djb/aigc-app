import { readAlipayLocalText } from '../server/candidates/alipay-local-material.mjs';
import { checkAlipayMerchantMaterial } from '../server/candidates/alipay-merchant-preflight.ts';
const fields = ['appId', 'sellerId', 'keyMode', 'notifyUrl', 'appPrivateKeyPath', 'alipayPublicKeyPath', 'registeredAppPublicKeyPath'];

try {
  const [file, ...extra] = process.argv.slice(2);
  if (!file || extra.length) throw Error('INPUT_REQUIRED');
  const input = JSON.parse(readAlipayLocalText(file, 65536));
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).sort().join(',') !== [...fields].sort().join(',') ||
    input.keyMode !== 'public_key' || fields.some(name => input[name] !== null && typeof input[name] !== 'string')) throw Error('INPUT_INVALID');
  const keyReads = [];
  function material(name) {
    if (input[name] === null) return null;
    try { return readAlipayLocalText(input[name], 16384, true); }
    catch { keyReads.push({ name, status: 'blocked', code: 'LOCAL_KEY_FILE_UNREADABLE_OR_UNSAFE' }); return null; }
  }
  const keys = { appPrivateKey: material('appPrivateKeyPath'), alipayPublicKey: material('alipayPublicKeyPath'), registeredAppPublicKey: material('registeredAppPublicKeyPath') };
  const result = checkAlipayMerchantMaterial(input, keys);
  console.log(JSON.stringify({ ...result, keyReads }, null, 2));
  if (result.status !== 'passed') process.exitCode = 2;
} catch {
  // Never echo parser fragments, credential paths, key bodies or underlying crypto/file-system exceptions.
  console.error(JSON.stringify({ status: 'blocked', code: 'ALIPAY_MERCHANT_MATERIAL_INPUT_REJECTED' }));
  process.exitCode = 1;
}
