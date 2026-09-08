import assert from 'node:assert/strict';
import { access, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCandidateV3 } from './mobile-candidate-v3-runtime.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [mode, ...args] = process.argv.slice(2);
if (mode === 'stop') {
  assert.equal(args.length, 1);
  assert.match(args[0], /^[a-f0-9]{32}$/);
  // The running owner performs inspection and teardown; this command never trusts serialized Docker IDs.
  const directory = join(root, '.tmp/mobile-candidate-v3', args[0]);
  await access(join(directory, 'runtime.json'));
  await writeFile(join(directory, 'stop.request'), 'stop\n', { flag: 'wx' });
  console.log(JSON.stringify({ status: 'stop-requested', id: args[0], completion: join(directory, 'runtime.json') }));
} else {
  assert.equal(mode, 'start'); assert.ok([8, 10].includes(args.length));
  const options = Object.fromEntries(Array.from({ length: args.length / 2 }, (_, i) => [args[i * 2], args[i * 2 + 1]]));
  const runtime = await startCandidateV3({ imageReport: options['--image-report'], toolsCommit: options['--tools-commit'], python: options['--python'], vitePath: options['--vite'], docker: options['--docker'] });
  console.log(JSON.stringify({ status: 'running', id: runtime.id, origin: runtime.edge.origin,
    publicCa: join(runtime.directory, 'public-ca.pem'), stop: `node scripts/run-mobile-candidate-v3.mjs stop ${runtime.id}` }));
  await new Promise(resolve => {
    let ended = false;
    const done = () => { if (ended) return; ended = true; clearInterval(timer); process.off('SIGINT', done); process.off('SIGTERM', done); resolve(); };
    const timer = setInterval(async () => { try { await access(join(runtime.directory, 'stop.request')); done(); } catch { /* no request */ } }, 500);
    process.once('SIGINT', done); process.once('SIGTERM', done);
  });
  const stopped = await runtime.stop();
  assert.ok(stopped.exits.every(exit => exit.accepted), 'A4_EXIT_NOT_ACCEPTED');
  console.log(JSON.stringify({ status: 'stopped', id: runtime.id, removed: stopped.removed }));
}
