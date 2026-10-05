import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { readPurchaseMaintenancePassword } from '../../ops/designer-orders/purchase-input.ts';

const sha = 'a'.repeat(64), secret = 'd'.repeat(64);
const frame = `ido-purchase-private-input-v1 ${sha}\n${secret}\n`;

test('fragmented private prelude hands over a paused stream for the maintenance protocol', async () => {
  const input = new PassThrough(), pending = readPurchaseMaintenancePassword(input, sha);
  for (const byte of Buffer.from(frame)) input.write(Buffer.from([byte]));
  const password = await pending;
  assert.equal(password.toString(), secret); password.fill(0);
  assert.equal(input.isPaused(), true);
  input.destroy();
});

for (const [name, value] of Object.entries({
  oldDomain: frame.replace("ido-purchase-private-input-v1", "ido-designer-private-input-v1"),
  otherPlan: frame.replace(sha, 'b'.repeat(64)),
  extraFrame: frame + '{}\n',
  malformedPassword: frame.replace(secret, 'X'.repeat(64)),
  truncated: frame.slice(0, -1),
  oversize: 'x'.repeat(8193),
})) {
  test(`private input refuses ${name} with a redacted error`, async () => {
    const input = new PassThrough(), pending = readPurchaseMaintenancePassword(input, sha);
    input.end(value);
    await assert.rejects(pending, { message: 'PURCHASE_PRIVATE_INPUT_REFUSED' });
    assert.equal(input.destroyed, true);
  });
}

test('private prelude has a bounded wait', async () => {
  const input = new PassThrough();
  await assert.rejects(readPurchaseMaintenancePassword(input, sha, 10), { message: 'PURCHASE_PRIVATE_INPUT_REFUSED' });
  assert.equal(input.destroyed, true);
});
