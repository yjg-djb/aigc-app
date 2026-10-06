import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createPurchaseMaintenanceChannel } from '../../ops/designer-orders/purchase-channel.ts';

import { purchaseMaintenancePlanSha } from '../../ops/designer-orders/purchase-maintenance.ts';
import { readPurchaseMaintenancePassword } from '../../ops/designer-orders/purchase-input.ts';
const frozenPlan = {executionId: 'a'.repeat(32), databaseIdentity: 'c'.repeat(64), deliverySha256: 'b'.repeat(64),
 image: 'sha256:'+'e'.repeat(64), backupSha256: 'd'.repeat(64), configurationSha256: 'f'.repeat(64), restoreReceiptSha256: 'd'.repeat(64)};
const plan = purchaseMaintenancePlanSha(frozenPlan);
const intent = { planSha256: plan, stage: 'purchase-intent' as const };
const complete = { planSha256: plan, stage: 'purchase-complete' as const };

test('host inspection timeout is finite and capped independently of private input', () => {
  for (const timeout of [0, -1, 120_001, Infinity, NaN, 1.5]) {
    assert.throws(() => createPurchaseMaintenanceChannel(new PassThrough(), new PassThrough(), plan, timeout), /CHANNEL_CONFIG/u);
  }
});

test('timeout poisons channel and prevents reuse', async () => {
  const input = new PassThrough(), output = new PassThrough();
  const host = createPurchaseMaintenanceChannel(input, output, plan, 20);
  await assert.rejects(host.withExclusiveLease(async () => { assert.fail('must not enter'); }), /CHANNEL_LOST/u);
  await assert.rejects(host.withExclusiveLease(async () => true), /CHANNEL_USED/u);
});

for (const kind of ['stale-sequence', 'wrong-session', 'oversized', 'extra-line']) {
  test(`rejects ${kind} reply`, async () => {
    const input = new PassThrough(), output = new PassThrough();
    output.on('data', (raw: Buffer) => {
      const request = JSON.parse(raw.toString());
      const reply = { session: request.session, sequence: request.sequence, planSha256: plan, ok: true, result: true };
      if (kind === 'stale-sequence') reply.sequence = 0;
      if (kind === 'wrong-session') reply.session = '0'.repeat(32);
      input.write(kind === 'oversized' ? 'x'.repeat(8193) : JSON.stringify(reply) + '\n' + (kind === 'extra-line' ? '{}\n' : ''));
    });
    const host = createPurchaseMaintenanceChannel(input, output, plan);
    await assert.rejects(host.withExclusiveLease(async () => assert.fail('must not enter')), /CHANNEL_LOST/u);
  });
}

for (const mode of ['normal', 'wrong-plan', 'lost-write-reply']) {
  test(`real Python pipes and Progress: ${mode}`, { skip: process.env.PURCHASE_CHANNEL_DOCKER_TEST !== '1', timeout: 45_000 }, async () => {
    const root = resolve('.').replaceAll('\\', '/');
    const args = ['run', '--rm', '-i', '--network', 'none', '--read-only', '--user', '0:0', '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges', '--tmpfs', '/run:rw,mode=755',
      '--mount', `type=bind,source=${root}/ops/designer-orders,target=/work/ops/designer-orders,readonly`,
      '--mount', `type=bind,source=${root}/tests/ops,target=/work/tests/ops,readonly`,
      '--mount', `type=bind,source=${root}/.tmp/business-release/expiry-runtime-20260921-v1/runtime/operations/deployment-common.py,target=/fixture/deployment-common.py,readonly`,
      '--entrypoint', 'python3', 'sha256:738cd158bb519eaca684daf6745db44d7165995f579d38df403e36ef8f44fc84',
      '-B', '/work/tests/ops/purchase_channel_fixture.py', mode, JSON.stringify(frozenPlan)];
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const exited = once(child, 'close');
    let diagnostic = '';
    child.stderr.on('data', (chunk: Buffer) => { diagnostic += chunk.toString(); });
    const password = await readPurchaseMaintenancePassword(child.stdout, plan, 30_000);
    assert.equal(password.toString(), 'd'.repeat(64)); password.fill(0);
    const host = createPurchaseMaintenanceChannel(child.stdout, child.stdin, plan, 30_000);
    try {
      const work = host.withExclusiveLease(async () => {
        const evidence = await host.inspect();
        assert.equal(evidence.admissionClosed, true);
        assert.equal(await host.readJournal(), null);
        await host.compareAndSetJournal(null, intent);
        assert.deepEqual(await host.readJournal(), intent);
        await host.compareAndSetJournal(intent, complete);
        assert.deepEqual(await host.readJournal(), complete);
        return 'complete';
      });
      if (mode === 'normal') assert.equal(await work, 'complete');
      else await assert.rejects(work, /CHANNEL_LOST|EVIDENCE_INVALID/u);
    } finally {
      child.stdin.destroy();
      await exited;
    }
    if (mode !== 'wrong-plan') assert.match(diagnostic, /ai-deployment-progress/u);
    assert.ok(!diagnostic.includes('d'.repeat(64)), 'private password is absent from diagnostics');
  });
}

for (const mode of ['old-evidence', 'missing-reaped', 'extra-field', 'old-journal']) {
  test(`purchase channel rejects ${mode}`, async () => {
    const input = new PassThrough(), output = new PassThrough();
    output.on('data', (raw: Buffer) => {
      const req = JSON.parse(raw.toString());
      let result: unknown = true;
      if (req.operation === 'inspect') {
        const proof: Record<string, unknown> = {planSha256: plan, databaseIdentity:frozenPlan.databaseIdentity, backupSha256:frozenPlan.backupSha256,
          configurationSha256:frozenPlan.configurationSha256, restoreReceiptSha256:frozenPlan.restoreReceiptSha256,
          leaseHeld:true, windowValid:true, admissionClosed:true, allWritersStopped:true, backupAfterStop:true, backupRestoreVerified:true, previousWorkerReaped:true};
        if (mode === 'old-evidence') { delete proof.configurationSha256; delete proof.restoreReceiptSha256; delete proof.previousWorkerReaped; }
        if (mode === 'missing-reaped') delete proof.previousWorkerReaped;
        if (mode === 'extra-field') proof.unexpected = true;
        result = proof;
      }
      if (req.operation === 'read') result = {planSha256:plan,stage:'migration-intent'};
      input.write(JSON.stringify({session:req.session,sequence:req.sequence,planSha256:plan,ok:true,result})+'\n');
    });
    const host = createPurchaseMaintenanceChannel(input,output,plan);
    await assert.rejects(host.withExclusiveLease(async()=>{await host.inspect();await host.readJournal();}), /EVIDENCE_INVALID|JOURNAL_INVALID/u);
  });
}

test('purchase plan refuses unreviewed extra fields', () => {
  const unreviewed = {...frozenPlan, unexpected:true};
  assert.throws(()=>purchaseMaintenancePlanSha(unreviewed), /PLAN_INVALID/u);
});
