"""Flatten the live API image into one layer with byte-identical files and the same configuration.

The live image (a1109e6f, creation-review-28, kept by 29 and 30) carries one or two layers per file of every earlier
overlay release; review28's build hit overlayfs' "mount options is too long". This builds FROM scratch with one
`COPY --from=live / /`, restores the exact image configuration, then proves equality before writing a receipt:
  - every path's type, mode, owner, size, link target and content hash (in-image digest of both images, same script);
  - the configuration (environment, entrypoint, command, user, working directory, ports, ...) and labels (plus one
    io.ido.flattened-from label);
  - the API image's own in-image proof (review28's verifier) answers exactly as recorded in its build receipt.
Never switches, stops or restarts services; no database, network or payment access; the switch is a separate release.
"""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import subprocess
import sys
import tempfile

SOURCE = None           # Live API image id; set by prepare-flat.
AGENT = None            # Live engine image id (unchanged; checked only).
DEPLOYMENT = None
RUNTIME = None          # Live runtime directory.
RUNTIME_MANIFEST = None
RUNTIME_TEMPLATE = None
SOURCE_SHA = None       # The review28 image inputs' API source manifest, the verifier's argument.
API_PROOF = None        # The review28 build receipt's apiProof for SOURCE.
VERIFIER = '/app/verify-review28-release-image.mjs'
ALIAS = None            # Local tag naming SOURCE for FROM (Dockerfile FROM cannot take an image id).
LABEL = 'io.ido.flattened-from'
CONFIG_KEYS = ('Env', 'Entrypoint', 'Cmd', 'User', 'WorkingDir', 'Healthcheck', 'ExposedPorts', 'Volumes', 'Shell', 'OnBuild', 'StopSignal')
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8'}
TREE_DIGEST = r"""import { closeSync, lstatSync, openSync, readSync, readdirSync, readlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
const SKIP = new Set(['/proc', '/sys', '/dev', '/etc/hosts', '/etc/hostname', '/etc/resolv.conf', '/.dockerenv', '/ido-tree-digest.mjs']);
const rows = []; const buffer = Buffer.alloc(1 << 20); let bytes = 0;
function content(path) {
  const hash = createHash('sha256'); const fd = openSync(path, 'r'); let n;
  try { while ((n = readSync(fd, buffer, 0, buffer.length, null)) > 0) { hash.update(buffer.subarray(0, n)); bytes += n; } } finally { closeSync(fd); }
  return hash.digest('hex');
}
function walk(directory) {
  for (const name of readdirSync(directory).sort()) {
    const path = directory === '/' ? '/' + name : directory + '/' + name;
    if (SKIP.has(path)) continue;
    const s = lstatSync(path);
    const kind = s.isSymbolicLink() ? 'l' : s.isDirectory() ? 'd' : s.isFile() ? 'f' : 'o';
    rows.push([path, kind, (s.mode & 0o7777).toString(8), s.uid, s.gid, kind === 'f' ? s.size : 0,
      kind === 'l' ? readlinkSync(path) : kind === 'f' ? content(path) : kind === 'o' ? String(s.mode & 0o170000) + ':' + String(s.rdev) : '']);
    if (kind === 'd') walk(path);
  }
}
walk('/');
console.log(JSON.stringify({ paths: rows.length, bytes, sha256: createHash('sha256').update(JSON.stringify(rows)).digest('hex'),
  nonRoot: rows.filter(r => r[3] || r[4]).length, special: rows.filter(r => parseInt(r[2], 8) & 0o7000).length }));
"""


def require(ok, code):
    if not ok:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pin(raw):
    return dict(bytes=len(raw), sha256=sha(raw))


def command(args, timeout=60):
    result = subprocess.run(args, env=ENV, capture_output=True, timeout=timeout)
    if result.returncode != 0:
        found = re.findall(rb'(?<![A-Z0-9_])((?:REVIEW|MAINLINE_AI|FLATTEN)_[A-Z0-9_]{2,80})', result.stdout + result.stderr)
        raise ValueError(found[-1].decode() if found else 'FLATTEN_COMMAND_FAILED')
    require(len(result.stdout) <= 4000000, 'FLATTEN_OUTPUT_LIMIT')
    return result.stdout


def docker(*args, timeout=60):
    return command(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', *args], timeout)


def image(name):
    rows = json.loads(docker('image', 'inspect', name))
    require(len(rows) == 1, 'FLATTEN_IMAGE_AMBIGUOUS')
    return rows[0]


def quoted(value):
    # Dockerfile double-quoted strings: escape backslash, quote and $ (no variable expansion); printable ASCII only.
    require(re.fullmatch(r'[ -~]*', value) is not None, 'FLATTEN_CONFIG_VALUE')
    return '"' + value.replace('\\', '\\\\').replace('"', '\\"').replace('$', '\\$') + '"'


def dockerfile(alias, config, source):
    require(not config.get('Healthcheck') and not config.get('Volumes') and not config.get('OnBuild') and not config.get('Shell'), 'FLATTEN_CONFIG_UNSUPPORTED')
    # WORKDIR always writes a (directory-only) layer; placed before the copy, the copied directory's own metadata wins.
    lines = ['FROM ' + alias + ' AS live', 'FROM scratch']
    if config.get('WorkingDir'): lines.append('WORKDIR ' + quoted(config['WorkingDir']))
    lines.append('COPY --from=live / /')
    for entry in config.get('Env') or []:
        key, value = entry.split('=', 1)
        require(re.fullmatch('[A-Za-z_][A-Za-z0-9_]*', key) is not None, 'FLATTEN_CONFIG_ENV')
        lines.append('ENV ' + key + '=' + quoted(value))
    labels = dict(config.get('Labels') or {}, **{LABEL: source})
    for key in sorted(labels):
        lines.append('LABEL ' + quoted(key) + '=' + quoted(labels[key]))
    for port in sorted(config.get('ExposedPorts') or {}):
        require(re.fullmatch('[0-9]{1,5}/(?:tcp|udp)', port) is not None, 'FLATTEN_CONFIG_PORT')
        lines.append('EXPOSE ' + port)
    if config.get('User'): lines.append('USER ' + quoted(config['User']))
    if config.get('StopSignal'): lines.append('STOPSIGNAL ' + quoted(config['StopSignal']))
    if config.get('Entrypoint') is not None: lines.append('ENTRYPOINT ' + json.dumps(config['Entrypoint']))
    if config.get('Cmd') is not None: lines.append('CMD ' + json.dumps(config['Cmd']))
    return '\n'.join(lines) + '\n'


def tree(identifier, script):
    return json.loads(docker('run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL', '--cap-add=DAC_READ_SEARCH',
        '--security-opt=no-new-privileges', '--user=0:0', '--memory=512m', '--pids-limit=128',
        '--volume', str(script) + ':/ido-tree-digest.mjs:ro', '--entrypoint=node', identifier, '/ido-tree-digest.mjs', timeout=600))


def proof(identifier):
    return json.loads(docker('run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
        '--user=1000:1000', '--memory=512m', '--pids-limit=128', '--entrypoint=node', identifier, VERIFIER, SOURCE_SHA, timeout=180))


def alias(name, source):
    found = docker('image', 'ls', '--no-trunc', '--format', '{{.ID}}', name).decode().split()
    require(not found or found == [source], 'FLATTEN_ALIAS_OCCUPIED')
    if not found: docker('image', 'tag', source, name)
    require(image(name)['Id'] == source, 'FLATTEN_ALIAS_CHANGED')


def flatten(source, workdir):
    """Build and prove the flattened image of `source` (an image id); returns the evidence. No service is touched."""
    original = image(source)
    require(original['Id'] == source and original['Os'] == 'linux', 'FLATTEN_SOURCE_IDENTITY')
    alias(ALIAS, source)
    text = dockerfile(ALIAS, original['Config'], source)
    folder = Path(workdir); (folder/'Dockerfile').write_text(text, encoding='utf-8'); (folder/'ido-tree-digest.mjs').write_text(TREE_DIGEST, encoding='utf-8')
    os.chmod(folder/'ido-tree-digest.mjs', 0o444); os.chmod(folder, 0o755)
    iid = folder/'image-id'
    docker('build', '--pull=false', '--network=none', '--no-cache', '--iidfile', str(iid), '--file', str(folder/'Dockerfile'), str(folder/'empty-context'), timeout=1200)
    flat_id = iid.read_text().strip()
    require(re.fullmatch('sha256:[a-f0-9]{64}', flat_id) is not None and flat_id != source, 'FLATTEN_IMAGE_ID')
    flat = image(flat_id)
    # One file layer, plus WORKDIR's directory-only layer under it when the image has a working directory.
    require(len(flat['RootFS']['Layers']) == (2 if original['Config'].get('WorkingDir') else 1) and flat['Os'] == original['Os'] and flat['Architecture'] == original['Architecture'], 'FLATTEN_LAYERS')
    require(all(flat['Config'].get(key) == original['Config'].get(key) for key in CONFIG_KEYS), 'FLATTEN_CONFIG_CHANGED')
    require(flat['Config'].get('Labels') == dict(original['Config'].get('Labels') or {}, **{LABEL: source}), 'FLATTEN_LABELS_CHANGED')
    before, after = tree(source, folder/'ido-tree-digest.mjs'), tree(flat_id, folder/'ido-tree-digest.mjs')
    require(before == after and before['paths'] > 0, 'FLATTEN_TREE_CHANGED')
    return dict(flatImage=flat_id, sourceLayers=len(original['RootFS']['Layers']), flatLayers=len(flat['RootFS']['Layers']), tree=after,
        dockerfileSha256=sha(text.encode()), configKeysEqual=list(CONFIG_KEYS), labelAdded=LABEL, size=dict(source=original['Size'], flat=flat['Size']))


def public_runtime():
    root = Path(RUNTIME); raw = (root/'ai-deployment-manifest.json').read_bytes()
    require(sha(raw) == RUNTIME_MANIFEST, 'FLATTEN_RUNTIME_MANIFEST_CHANGED')
    manifest = json.loads(raw)
    require(manifest['destination'] == RUNTIME and manifest['executionId'] == DEPLOYMENT and manifest['newTemplateSha256'] == RUNTIME_TEMPLATE, 'FLATTEN_RUNTIME_SCOPE')
    for name, expected in manifest['files'].items():  # Public deployment assets only; never credentials or environment files.
        rel = PurePosixPath(name); require(not rel.is_absolute() and '..' not in rel.parts and '\\' not in name, 'FLATTEN_RUNTIME_PATH')
        path = root/name; require(path.is_file() and not path.is_symlink() and pin(path.read_bytes()) == expected, 'FLATTEN_RUNTIME_CHANGED')
    services = json.loads((root/'runtime/linux-runtime-template.json').read_bytes())['compose']['services']
    require(services['api']['image'] == SOURCE and services['agent']['image'] == AGENT, 'FLATTEN_RUNTIME_IMAGE_CHANGED')
    return dict(directory=RUNTIME, manifestSha256=RUNTIME_MANIFEST, templateSha256=RUNTIME_TEMPLATE, verifiedFiles=len(manifest['files']))


def live(role):
    name = 'ido-mobile-candidate-v1-' + DEPLOYMENT + '-' + role
    return json.loads(docker('inspect', '--type', 'container', '--format', '{"image":{{json .Image}},"running":{{json .State.Running}}}', name))


def build(receipt):
    require(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'FLATTEN_WRONG_HOST')
    receipt = Path(receipt)
    require(not receipt.exists() and not receipt.is_symlink() and receipt.parent.is_dir(), 'FLATTEN_RECEIPT_EXISTS')
    runtime = public_runtime()
    require(live('api') == dict(image=SOURCE, running=True) and live('agent') == dict(image=AGENT, running=True), 'FLATTEN_LIVE_IMAGE_CHANGED')
    require(proof(SOURCE) == API_PROOF, 'FLATTEN_SOURCE_PROOF')
    print(json.dumps(dict(status='api-image-flatten-source-verified', runtime=runtime)), flush=True)
    with tempfile.TemporaryDirectory(prefix='ido-flatten-api-') as temp:
        (Path(temp)/'empty-context').mkdir()
        evidence = flatten(SOURCE, temp)
    require(proof(evidence['flatImage']) == API_PROOF, 'FLATTEN_FLAT_PROOF')
    require(public_runtime() == runtime and live('api') == dict(image=SOURCE, running=True) and live('agent') == dict(image=AGENT, running=True), 'FLATTEN_LIVE_CHANGED_DURING_BUILD')
    result = dict(status='api-image-flattened-not-deployed', sourceImage=SOURCE, agentImage=AGENT, runtime=runtime, apiProof=API_PROOF,
        **evidence, imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)
    with receipt.open('x', encoding='utf-8', newline='\n') as stream:
        os.fchmod(stream.fileno(), 0o600); json.dump(result, stream, sort_keys=True); stream.write('\n'); stream.flush(); os.fsync(stream.fileno())
    return result


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2, 'FLATTEN_ARGUMENTS')
        print(json.dumps(build(sys.argv[1]), sort_keys=True))
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else type(error).__name__
        if not re.fullmatch('[A-Z_0-9]{1,100}', code): code = 'FLATTEN_FAILED'
        print(json.dumps(dict(status='api-image-flatten-failed', code=code, servicesChanged=False, databaseWrites=0, mobileBuilds=0)), file=sys.stderr)
        sys.exit(1)
