import { execFileSync, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';

const [web, edge, python, ...extra] = process.argv.slice(2);
if (!web || !edge || !python || extra.length) throw Error('USAGE: web-directory edge-directory existing-python-executable');
const image = 'sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df';
const descriptor = JSON.parse(await readFile(join(edge, 'management-edge-manifest.json')));
const script = await readFile(join(edge, 'remote-edge.mjs'));
if (script.length !== descriptor.bytes || createHash('sha256').update(script).digest('hex') !== descriptor.sha256) throw Error('EDGE_HASH_MISMATCH');
const fixture = execFileSync(python, ['-I', '-B', 'tests/ops/tls_fixtures.py'], { maxBuffer: 262144, windowsHide: true });
const pair = JSON.parse(fixture.toString()).cases.good; fixture.fill(0);
const mount = (source, target) => ['--mount', `type=bind,source=${resolve(source)},target=${target},readonly`];
const args = ['run', '--rm', '--pull=never', '--network=none', '--read-only', '--user=1000:1000', '--cap-drop=ALL',
  '--security-opt=no-new-privileges:true', '--memory=128m', '--pids-limit=64', '--add-host=api:127.0.0.1', '--add-host=identity:127.0.0.1', '--add-host=agent:127.0.0.1',
  ...mount(web, '/candidate-management-web'), ...mount(join(edge, 'remote-edge.mjs'), '/candidate-edge.mjs'),
  ...mount('tests/ops/management-edge-acceptance.mjs', '/acceptance.mjs'), '-i', image, 'node', '/acceptance.mjs'];
const child = spawn('docker', args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
let output = '';
child.stdout.on('data', chunk => { output += chunk; if (output.length > 16384) child.kill(); });
child.stderr.resume();
const done = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', code => code === 0 ? resolve() : reject(Error('MANAGEMENT_EDGE_CONTAINER_ACCEPTANCE_FAILED'))); });
child.stdin.end(JSON.stringify(pair)); pair.keyPem = '';
try { await done; } finally { console.log(output.trim()); }
