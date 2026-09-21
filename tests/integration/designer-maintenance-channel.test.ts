import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createMaintenanceChannel } from '../../ops/designer-orders/maintenance-channel.ts';

const plan = 'a'.repeat(64);
const intent = { planSha256: plan, stage: 'migration-intent' as const };
const complete = { planSha256: plan, stage: 'migration-complete' as const };

test('timeout poisons channel and prevents reuse', async () => {
  const input = new PassThrough(), output = new PassThrough();
  const host = createMaintenanceChannel(input, output, plan, 20);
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
    const host = createMaintenanceChannel(input, output, plan);
    await assert.rejects(host.withExclusiveLease(async () => assert.fail('must not enter')), /CHANNEL_LOST/u);
  });
}

for (const mode of ['normal', 'wrong-plan', 'lost-write-reply']) {
  test(`real Python pipes and Progress: ${mode}`, { skip: process.env.DESIGNER_CHANNEL_DOCKER_TEST !== '1', timeout: 45_000 }, async () => {
    const root = resolve('.').replaceAll('\\', '/');
    const args = ['run', '--rm', '-i', '--network', 'none', '--read-only', '--user', '0:0', '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges', '--tmpfs', '/run:rw,mode=755',
      '--mount', `type=bind,source=${root}/ops/designer-orders,target=/work/ops/designer-orders,readonly`,
      '--mount', `type=bind,source=${root}/tests/ops,target=/work/tests/ops,readonly`,
      '--mount', `type=bind,source=${root}/.tmp/business-release/expiry-runtime-20260921-v1/runtime/operations/deployment-common.py,target=/fixture/deployment-common.py,readonly`,
      '--entrypoint', 'python3', 'sha256:738cd158bb519eaca684daf6745db44d7165995f579d38df403e36ef8f44fc84',
      '-B', '/work/tests/ops/designer_channel_fixture.py', mode];
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const exited = once(child, 'close');
    let diagnostic = '';
    child.stderr.on('data', (chunk: Buffer) => { diagnostic += chunk.toString(); });
    const host = createMaintenanceChannel(child.stdout, child.stdin, plan, 30_000);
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
  });
}
