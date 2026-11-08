"""Build the review33 API image again from the 0148 startup-ledger fix (95b6ae1e8), as a sibling of the failed image.

Incident 2026-11-07: ido-unified-switch-8147415d3844 installed schema 0148 and selected review33, then the API refused to
start (AGENT_APP_API_MIGRATION_REQUIRED, exit 64) because bootstrap.mjs checked the 0148 database against the 0138 ledger.

This builds FROM the same parent as the failed image (review32 API 66515b6d) with the same single payload COPY, verifier
RUN and LABEL, so the layer count stays exactly that of ccf93ac3. Before writing a receipt it proves:
  - the uploaded context is exactly the pinned inventory;
  - parent and failed images are the recorded ones (ids and labels);
  - the new image keeps the parent's layers, adds the same number of layers as ccf93ac3 and has its configuration
    (only the source-commit and source-manifest labels differ);
  - the whole file tree differs from ccf93ac3 in exactly /app/server/bootstrap.mjs and /app/unified-release-source.json;
  - the in-image verifier's proof equals ccf93ac3's except sourceCommit;
  - inside the new image, the display-products-0148 schema selects the 0148 ledger and bootstrap uses it.
Never switches, stops or starts services; no database, registry or network access; the recovery is a separate step.
"""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tarfile
import tempfile

PARENT = None           # review32 API image (parent of both the failed and the new image).
FAILED = None           # review33 API image ccf93ac3 (built from e6a90734, refused to start on 0148).
FAILED_UNIFIED_LABELS = None  # The three io.ido.unified.* labels ccf93ac3's Dockerfile set.
FAILED_SOURCE_MANIFEST = None
HOTFIX_COMMIT = None
HOTFIX_SOURCE_MANIFEST = None
CONTEXT = None          # {relative path: {bytes, sha256}} of the API build context.
ALIAS = None            # Tag the Dockerfile's FROM names; must resolve to PARENT.
CHANGED_PATHS = None    # The only tree paths allowed to differ from FAILED (from the exporter's context diff).
DISPLAY_SCHEMA = '0148_display_payload_erasure_candidate'
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8'}
CONFIG_KEYS = ('Env', 'Entrypoint', 'Cmd', 'User', 'WorkingDir', 'Healthcheck', 'ExposedPorts', 'Volumes', 'Shell', 'OnBuild', 'StopSignal')
TREE_ROWS = r"""import { closeSync, lstatSync, openSync, readSync, readdirSync, readlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
const SKIP = new Set(['/proc', '/sys', '/dev', '/etc/hosts', '/etc/hostname', '/etc/resolv.conf', '/.dockerenv', '/ido-tree-rows.mjs']);
const rows = {}; const buffer = Buffer.alloc(1 << 20);
function content(path) {
  const hash = createHash('sha256'); const fd = openSync(path, 'r'); let n;
  try { while ((n = readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, n)); } finally { closeSync(fd); }
  return hash.digest('hex');
}
function walk(directory) {
  for (const name of readdirSync(directory).sort()) {
    const path = directory === '/' ? '/' + name : directory + '/' + name;
    if (SKIP.has(path)) continue;
    const s = lstatSync(path);
    const kind = s.isSymbolicLink() ? 'l' : s.isDirectory() ? 'd' : s.isFile() ? 'f' : 'o';
    const row = [kind, (s.mode & 0o7777).toString(8), s.uid, s.gid, kind === 'f' ? s.size : 0,
      kind === 'l' ? readlinkSync(path) : kind === 'f' ? content(path) : kind === 'o' ? String(s.mode & 0o170000) + ':' + String(s.rdev) : ''];
    rows[path] = createHash('sha256').update(JSON.stringify(row)).digest('hex').slice(0, 32);
    if (kind === 'd') walk(path);
  }
}
walk('/');
console.log(JSON.stringify(rows));
"""
LEDGER_CHECK = r"""const ledger = await import('/app/server/candidates/designer-order-ledger.ts');
const profile = await import('/app/server/candidates/designer-order-host-profile.ts');
const { readFileSync } = await import('node:fs');
const display = ledger.designerOrderLedger(ledger.DISPLAY_RELEASE_SCHEMA), order = ledger.designerOrderLedger(ledger.DESIGNER_ORDER_SCHEMA);
const boot = readFileSync('/app/server/bootstrap.mjs', 'utf8');
const review = await import('/app/server/storage/postgres/agent-output-review-schema.ts');
const rewrite = review.EXPERIENCE_GUARD_REWRITE;
const ok = ledger.DISPLAY_RELEASE_SCHEMA === '%s' && display.at(-1).id === ledger.DISPLAY_RELEASE_SCHEMA && order.at(-1).id === ledger.DESIGNER_ORDER_SCHEMA
  && display.length === order.length + 9 && typeof profile.selectDesignerOrderHostProfile === 'function'
  && boot.includes('orderProfile ? designerOrderLedger(orderProfile.schema) :') && !boot.includes('orderProfile ? designerOrderIntentsMigrations :')
  && boot.includes('import { designerOrderLedger } from "./candidates/designer-order-ledger.ts";')
  && typeof rewrite?.after === 'string' && rewrite.after.includes("then 'release_undelivered_v1' else route.undelivered_policy end;") && rewrite.before === 'NEW.undelivered_policy:=route.undelivered_policy;'
  && !readFileSync('/app/server/candidates/agent-app-resources.ts', 'utf8').includes('display.preflightWearableDisplay(),display.preflightVehicleProduct()')
  && readFileSync('/app/server/api/agent-app-routing.ts', 'utf8').includes('try-on|wearable|vehicle-product|display-vehicles)')
  && readFileSync('/app/server/bootstrap.mjs', 'utf8').includes('"/api/ai/wearable/source-media/content", "/api/ai/vehicle-product/source-media/content"]');
console.log(JSON.stringify({ displayLedgerHead: display.at(-1).id, displayLedgerLength: display.length, orderLedgerLength: order.length, bootstrapSelectsProfileLedger: ok }));
""" % DISPLAY_SCHEMA


def require(ok, code):
    if not ok:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pin(raw):
    return dict(bytes=len(raw), sha256=sha(raw))


def progress(**fields):
    print(json.dumps(dict(status='api-hotfix-progress', **fields), sort_keys=True), flush=True)


def command(args, timeout=60, data=None):
    result = subprocess.run(args, env=ENV, capture_output=True, timeout=timeout, input=data)
    if result.returncode != 0:
        found = re.findall(rb'(?<![A-Z0-9_])((?:MAINLINE_AI|HOTFIX|COMPOSITION|PHOTOS|REVIEW)_[A-Z0-9_]{2,80})', result.stdout + result.stderr)
        raise ValueError(found[-1].decode() if found else 'HOTFIX_COMMAND_FAILED')
    require(len(result.stdout) <= 6000000, 'HOTFIX_OUTPUT_LIMIT')
    return result.stdout


def docker(*args, timeout=60, data=None):
    return command(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', *args], timeout, data)


def context_tar(folder):
    """The build context as a tar stream with the modes ccf93ac3's context had on the host: the review12 launcher
    (reused by the r2 resume) unpacked under umask 077 with directories 0700 and files 0400, and COPY keeps them.
    The first hotfix run (2026-11-07, HOTFIX_TREE_SCOPE) built from 0755/0444 files and changed every payload mode."""
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w', format=tarfile.PAX_FORMAT) as archive:
        for path in sorted(folder.rglob('*')):
            rel = path.relative_to(folder).as_posix()
            info = tarfile.TarInfo(rel); info.uid = info.gid = 0; info.uname = info.gname = 'root'; info.mtime = 0
            if path.is_dir():
                info.type, info.mode = tarfile.DIRTYPE, 0o700; archive.addfile(info)
            else:
                raw = path.read_bytes(); info.size, info.mode = len(raw), 0o400; archive.addfile(info, io.BytesIO(raw))
    return buffer.getvalue()


def image(name):
    rows = json.loads(docker('image', 'inspect', name))
    require(len(rows) == 1, 'HOTFIX_IMAGE_AMBIGUOUS')
    return rows[0]


def run_node(identifier, args, user='1000:1000', mounts=(), timeout=300, caps=()):
    extra = []
    for source, target in mounts: extra += ['--volume', str(source) + ':' + target + ':ro']
    return docker('run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL', *caps, '--security-opt=no-new-privileges',
        '--user=' + user, '--memory=768m', '--pids-limit=128', *extra, '--entrypoint=node', identifier, *args, timeout=timeout)


def tree(identifier, script):
    return json.loads(run_node(identifier, ['/ido-tree-rows.mjs'], user='0:0', mounts=[(script, '/ido-tree-rows.mjs')], timeout=900,
        caps=('--cap-add=DAC_READ_SEARCH',)))


def proof(identifier, manifest):
    return json.loads(run_node(identifier, ['/app/verify-unified-image.mjs', manifest]))


def verify_context(folder):
    found = {}
    for path in sorted(folder.rglob('*')):
        rel = path.relative_to(folder).as_posix()
        require(not path.is_symlink() and (path.is_dir() or path.is_file()), 'HOTFIX_CONTEXT_TYPE')
        if path.is_file(): found[rel] = pin(path.read_bytes())
    require(found == CONTEXT, 'HOTFIX_CONTEXT_CHANGED')
    dockerfile = (folder/'Dockerfile').read_text(encoding='utf-8')
    require(dockerfile.startswith('FROM ' + ALIAS + '\n') and ('RUN node /app/verify-unified-image.mjs ' + HOTFIX_SOURCE_MANIFEST + '\n') in dockerfile, 'HOTFIX_DOCKERFILE')
    require(sha((folder/'payload/unified-release-source.json').read_bytes()) == HOTFIX_SOURCE_MANIFEST, 'HOTFIX_SOURCE_MANIFEST')
    return len(found)


def alias():
    found = docker('image', 'ls', '--no-trunc', '--format', '{{.ID}}', ALIAS).decode().split()
    require(not found or found == [PARENT], 'HOTFIX_ALIAS_OCCUPIED')
    if not found: docker('image', 'tag', PARENT, ALIAS)
    require(image(ALIAS)['Id'] == PARENT, 'HOTFIX_ALIAS_CHANGED')


def expected_labels(failed):
    return dict(failed['Config'].get('Labels') or {}, **{'io.ido.unified.source-commit': HOTFIX_COMMIT, 'io.ido.unified.source-manifest': HOTFIX_SOURCE_MANIFEST})


def host_ok():
    return sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01'


def write_receipt(receipt, result):
    with receipt.open('x', encoding='utf-8', newline='\n') as stream:
        os.fchmod(stream.fileno(), 0o600); json.dump(result, stream, sort_keys=True); stream.write('\n'); stream.flush(); os.fsync(stream.fileno())


def build(context, receipt):
    require(host_ok(), 'HOTFIX_WRONG_HOST')
    context, receipt = Path(context), Path(receipt)
    require(not receipt.exists() and not receipt.is_symlink() and receipt.parent.is_dir(), 'HOTFIX_RECEIPT_EXISTS')
    files = verify_context(context)
    parent, failed = image(PARENT), image(FAILED)
    labels = failed['Config'].get('Labels') or {}
    require(parent['Id'] == PARENT and failed['Id'] == FAILED and {k: labels.get(k) for k in FAILED_UNIFIED_LABELS} == FAILED_UNIFIED_LABELS, 'HOTFIX_SOURCE_IMAGES')
    require(failed['RootFS']['Layers'][:len(parent['RootFS']['Layers'])] == parent['RootFS']['Layers'], 'HOTFIX_FAILED_IMAGE_PARENT')
    alias()
    progress(phase='inputs-verified', contextFiles=files, parentLayers=len(parent['RootFS']['Layers']), failedLayers=len(failed['RootFS']['Layers']))
    with tempfile.TemporaryDirectory(prefix='ido-hotfix-api-') as temp:
        iid = Path(temp)/'image-id'
        docker('build', '--pull=false', '--network=none', '--no-cache', '--iidfile', str(iid), '-', timeout=1800, data=context_tar(context))
        built = iid.read_text().strip()
        require(re.fullmatch('sha256:[a-f0-9]{64}', built) is not None and built not in (FAILED, PARENT), 'HOTFIX_IMAGE_ID')
        new = image(built)
        progress(phase='image-built', image=built, layers=len(new['RootFS']['Layers']))
        require(len(new['RootFS']['Layers']) == len(failed['RootFS']['Layers'])
            and new['RootFS']['Layers'][:len(parent['RootFS']['Layers'])] == parent['RootFS']['Layers']
            and new['Os'] == failed['Os'] and new['Architecture'] == failed['Architecture'], 'HOTFIX_LAYERS')
        require(all(new['Config'].get(key) == failed['Config'].get(key) for key in CONFIG_KEYS), 'HOTFIX_CONFIG_CHANGED')
        require(new['Config'].get('Labels') == expected_labels(failed), 'HOTFIX_LABELS')
        script = Path(temp)/'ido-tree-rows.mjs'; script.write_text(TREE_ROWS, encoding='utf-8'); os.chmod(script, 0o444); os.chmod(temp, 0o755)
        before, after = tree(FAILED, script), tree(built, script)
        changed = sorted(p for p in set(before) | set(after) if before.get(p) != after.get(p))
        progress(phase='tree-compared', paths=len(after), changedCount=len(changed), changedPaths=changed[:20])
        require(changed == CHANGED_PATHS, 'HOTFIX_TREE_SCOPE')
    old_proof, new_proof = proof(FAILED, FAILED_SOURCE_MANIFEST), proof(built, HOTFIX_SOURCE_MANIFEST)
    # Only the commit and the manifest's own file counts may differ (an added fix file raises changedServerFiles).
    counts = {k: v for k, v in json.loads((context/'payload/unified-release-source.json').read_bytes()).items() if k in ('changedServerFiles', 'addedServerFiles')}
    require(old_proof.get('status') == 'unified-api-source-verified' and new_proof.get('sourceCommit') == HOTFIX_COMMIT
        and len(counts) == 2 and all(new_proof.get(k) == v for k, v in counts.items())
        and dict(new_proof, sourceCommit=old_proof.get('sourceCommit'), **{k: old_proof.get(k) for k in counts}) == old_proof, 'HOTFIX_PROOF_CHANGED')
    ledger = json.loads(run_node(built, ['--input-type=module', '-e', LEDGER_CHECK]))
    require(ledger.get('bootstrapSelectsProfileLedger') is True and ledger.get('displayLedgerHead') == DISPLAY_SCHEMA, 'HOTFIX_LEDGER_SELECTION')
    result = dict(status='api-hotfix-image-built-not-deployed', apiImage=built, failedApiImage=FAILED, parentImage=PARENT,
        sourceCommit=HOTFIX_COMMIT, sourceManifestSha256=HOTFIX_SOURCE_MANIFEST, labels={k: v for k, v in expected_labels(failed).items() if k.startswith('io.ido.unified.')},
        layers=len(new['RootFS']['Layers']), layersSameAsFailedImage=True, changedPaths=CHANGED_PATHS, treePaths=len(after),
        apiProof=new_proof, ledger=ledger, imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)
    write_receipt(receipt, result)
    return result


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 3, 'HOTFIX_ARGUMENTS')
        print(json.dumps(build(sys.argv[1], sys.argv[2]), sort_keys=True))
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else type(error).__name__
        if not re.fullmatch('[A-Z_0-9]{1,100}', code): code = 'HOTFIX_FAILED'
        print(json.dumps(dict(status='api-hotfix-image-failed', code=code, servicesChanged=False, databaseWrites=0, mobileBuilds=0)), file=sys.stderr)
        sys.exit(1)
