"""Build the pinned management-link server image on the live feed image. Never switches or stops services."""
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile

PARENT = 'sha256:c01276afb3746e7433bf5c0a54e3ea858c036734c5f85d97fd1fb4d866078e97'
PARENT_MANIFEST = '9308105ef614d3d0247e64a751cc0e4bf681b84bc523ff53a2c1fd0e0c762b62'
DEPLOYMENT = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = Path('/srv/ido-mobile-candidate-v1/feed-recommendations-20261008-v1')
RUNTIME_MANIFEST = '00fe6d53a846cd7075de2214f631283b7a8b4a72557a5eec0fc4e8a4a7afddae'
BOOTSTRAP = dict(moduleGraph=True, httpStartup=True, gracefulShutdown=True, profile='isolated-development', externalNetwork=False, database=False, payment=False)
PARENT_PROOF = dict(status='feed-recommendations-image-source-verified', sourceCommit='18f3e40077fff96230ba8103205dc2609b50b50b', contract='commerce-checkout-v2',
    bootstrap=BOOTSTRAP, serverFiles=548, patchedServerFiles=7, schemaInstalled=False, recommendationsEnabled=False,
    featureCommit='93d1177402dfb98ed30a0793001a97b095d7cb92', resolverSourceVerified=True, databaseWrites=0, paymentCalled=False)
CONFIG_KEYS =('Env', 'Entrypoint', 'Cmd', 'User', 'WorkingDir', 'Healthcheck', 'ExposedPorts', 'Volumes', 'Shell', 'OnBuild', 'StopSignal')
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8'}


def require(ok, code):
    if not ok:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pin(raw):
    return dict(bytes=len(raw), sha256=sha(raw))


def command(args, timeout=60):
    result = subprocess.run(args, env=ENV, capture_output=True, timeout=timeout)
    require(result.returncode == 0, 'MANAGEMENT_LINK_COMMAND_FAILED')
    require(len(result.stdout) <= 4000000, 'MANAGEMENT_LINK_OUTPUT_LIMIT')
    return result.stdout


def docker(*args, timeout=60):
    return command(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', *args], timeout)


def image(name):
    rows = json.loads(docker('image', 'inspect', name))
    require(len(rows) == 1, 'MANAGEMENT_LINK_IMAGE_AMBIGUOUS')
    return rows[0]


def context(folder, expected):
    folder = Path(folder)
    require(folder.is_dir() and not folder.is_symlink(), 'MANAGEMENT_LINK_CONTEXT_DIRECTORY')
    manifest = folder / 'inputs.json'
    require(manifest.is_file() and not manifest.is_symlink(), 'MANAGEMENT_LINK_INPUTS_FILE')
    raw = manifest.read_bytes()
    require(sha(raw) == expected, 'MANAGEMENT_LINK_INPUTS_CHANGED')
    value = json.loads(raw)
    require(value['parentImage'] == PARENT and value['format'] == 'ido-management-link-image-inputs-v1', 'MANAGEMENT_LINK_INPUTS_SCOPE')
    found = set()
    for path in folder.rglob('*'):
        require(not path.is_symlink(), 'MANAGEMENT_LINK_CONTEXT_SYMLINK')
        if path.is_dir():
            continue
        name = path.relative_to(folder).as_posix()
        if name == 'inputs.json':
            continue
        require(name in value['files'] and pin(path.read_bytes()) == value['files'][name], 'MANAGEMENT_LINK_CONTEXT_CHANGED')
        found.add(name)
    require(found == set(value['files']), 'MANAGEMENT_LINK_CONTEXT_MISSING')
    return value


def verify_successor(parent, successor, labels):
    require(successor['Os'] == parent['Os'] == 'linux' and successor['Architecture'] == parent['Architecture'] == 'amd64', 'MANAGEMENT_LINK_IMAGE_PLATFORM')
    layers = parent['RootFS']['Layers']
    require(successor['RootFS']['Layers'][:len(layers)] == layers and len(successor['RootFS']['Layers']) > len(layers), 'MANAGEMENT_LINK_PARENT_LAYERS')
    require(all(successor['Config'].get(key) == parent['Config'].get(key) for key in CONFIG_KEYS), 'MANAGEMENT_LINK_IMAGE_CONFIG_CHANGED')
    require(successor['Config'].get('Labels') == {**(parent['Config'].get('Labels') or {}), **labels}, 'MANAGEMENT_LINK_IMAGE_LABELS_CHANGED')


def offline(identifier, script, digest):
    return json.loads(docker('run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
        '--security-opt=no-new-privileges', '--user=1000:1000', '--memory=512m', '--pids-limit=128',
        '--entrypoint=node', identifier, script, digest, timeout=120))


def public_runtime():
    manifest_path = BEFORE / 'ai-deployment-manifest.json'
    require(manifest_path.is_file() and not manifest_path.is_symlink(), 'MANAGEMENT_LINK_RUNTIME_MANIFEST')
    raw = manifest_path.read_bytes()
    require(sha(raw) == RUNTIME_MANIFEST, 'MANAGEMENT_LINK_RUNTIME_MANIFEST_CHANGED')
    manifest = json.loads(raw)
    require(manifest['destination'] == str(BEFORE) and manifest['executionId'] == DEPLOYMENT, 'MANAGEMENT_LINK_RUNTIME_SCOPE')
    # Public deployment assets only; never reads credentials or environment files.
    for name, expected in manifest['files'].items():
        from pathlib import PurePosixPath
        rel = PurePosixPath(name)
        require(not rel.is_absolute() and '..' not in rel.parts and '\\' not in name, 'MANAGEMENT_LINK_RUNTIME_PATH')
        path = BEFORE / name
        require(path.is_file() and not path.is_symlink() and pin(path.read_bytes()) == expected, 'MANAGEMENT_LINK_RUNTIME_CHANGED')
    template = json.loads((BEFORE / 'runtime/linux-runtime-template.json').read_bytes())
    require(template['compose']['services']['api']['image'] == PARENT, 'MANAGEMENT_LINK_RUNTIME_IMAGE_CHANGED')
    require(sha((BEFORE / 'runtime/linux-runtime-template.json').read_bytes()) == manifest['newTemplateSha256'], 'MANAGEMENT_LINK_RUNTIME_TEMPLATE_CHANGED')
    return dict(directory=str(BEFORE), manifestSha256=sha(raw), templateSha256=manifest['newTemplateSha256'], verifiedFiles=len(manifest['files']))


def build(folder, expected, receipt):
    require(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'MANAGEMENT_LINK_WRONG_HOST')
    inputs = context(folder, expected)
    receipt = Path(receipt)
    require(not receipt.exists() and not receipt.is_symlink() and receipt.parent.is_dir(), 'MANAGEMENT_LINK_RECEIPT_ALREADY_EXISTS')
    runtime = public_runtime()
    prefix = 'ido-mobile-candidate-v1-' + DEPLOYMENT + '-api'
    current = json.loads(docker('inspect', '--type', 'container', '--format', '{"image":{{json .Image}},"running":{{json .State.Running}},"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}}', prefix))
    require(current == dict(image=PARENT, running=True, deployment=DEPLOYMENT, role='api'), 'MANAGEMENT_LINK_LIVE_IMAGE_CHANGED')
    parent = image(PARENT)
    require(parent['Id'] == PARENT and parent['Config']['User'] == '1000:1000', 'MANAGEMENT_LINK_PARENT_IDENTITY')
    proof = offline(PARENT, '/app/verify-feed-recommendations-image.mjs', PARENT_MANIFEST)
    require(proof == PARENT_PROOF, 'MANAGEMENT_LINK_PARENT_SOURCE_PROOF')
    print(json.dumps(dict(status='management-link-parent-verified', runtime=runtime)), flush=True)
    alias = inputs['parentAlias']
    aliases = docker('image', 'ls', '--no-trunc', '--format', '{{.ID}}', alias).decode().split()
    require(not aliases or aliases == [PARENT], 'MANAGEMENT_LINK_PARENT_ALIAS_OCCUPIED')
    if not aliases:
        docker('image', 'tag', PARENT, alias)
    require(image(alias)['Id'] == PARENT, 'MANAGEMENT_LINK_PARENT_ALIAS_CHANGED')
    context(folder, expected)
    with tempfile.TemporaryDirectory(prefix='ido-management-link-image-') as temp:
        iid = Path(temp) / 'image-id'
        docker('build', '--pull=false', '--network=none', '--no-cache', '--iidfile', str(iid), '--file', str(Path(folder) / 'Dockerfile'), str(folder), timeout=600)
        identifier = iid.read_text().strip()
    require(re.fullmatch('sha256:[a-f0-9]{64}', identifier), 'MANAGEMENT_LINK_IMAGE_ID')
    verify_successor(parent, image(identifier), inputs['labels'])
    proof = offline(identifier, '/app/verify-management-link-image.mjs', inputs['sourceSha256'])
    require(proof == dict(status='management-link-image-source-verified', sourceCommit=inputs['sourceCommit'], fixCommit=inputs['fixCommit'], contract='commerce-checkout-v2', bootstrap=BOOTSTRAP, serverFiles=inputs['serverFiles'], patchedServerFiles=inputs['patchedServerFiles'], domainRulesVerified=True, recommendationsVersion='rules-v1', schemaChanges=0, databaseWrites=0, paymentCalled=False), 'MANAGEMENT_LINK_SOURCE_PROOF')
    require(public_runtime() == runtime, 'MANAGEMENT_LINK_RUNTIME_CHANGED_DURING_BUILD')
    after = json.loads(docker('inspect', '--type', 'container', '--format', '{{json .Image}}', prefix))
    require(after == PARENT, 'MANAGEMENT_LINK_LIVE_IMAGE_CHANGED_DURING_BUILD')
    result = dict(status='management-link-image-built-not-deployed', image=identifier, parentImage=PARENT, runtime=runtime, proof=proof, imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paymentTested=False)
    write_receipt(receipt,result)
    return result


def write_receipt(receipt,result):
    with receipt.open('x',encoding='utf-8',newline='\n') as stream:
        os.fchmod(stream.fileno(), 0o600)
        json.dump(result,stream,sort_keys=True);stream.write('\n');stream.flush();os.fsync(stream.fileno())


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 4, 'MANAGEMENT_LINK_BUILD_ARGUMENTS')
        print(json.dumps(build(*sys.argv[1:]), sort_keys=True))
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else type(error).__name__
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = 'MANAGEMENT_LINK_IMAGE_PREPARATION_FAILED'
        print(json.dumps(dict(status='management-link-image-preparation-failed', code=code, servicesChanged=False, databaseWrites=0, mobileBuilds=0)), file=sys.stderr)
        sys.exit(1)
