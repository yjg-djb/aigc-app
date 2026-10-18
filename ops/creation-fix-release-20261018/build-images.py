"""Build the pinned creation-fix engine image on the live engine image (API not built). Never switches or stops services."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import subprocess
import sys
import tempfile

API_LIVE = 'sha256:b8aec4ae4e5cf7b74c5d0e369e6936c7cdadbdaee1b989beb94df1336ce0aed4'  # Not rebuilt; must stay live.
AGENT_PARENT = 'sha256:08656fe13077471d475fbb31a518987682ed40c052b856173cc18c86b7ef3109'
DEPLOYMENT = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = Path('/srv/ido-mobile-candidate-v1/composition-20261018-v1')
RUNTIME_MANIFEST = 'd58e0706f277b38fdd5b170fb5283f5b30cd9d752444ac44a20263cc58162930'
RUNTIME_TEMPLATE = 'e6e3111cfb898c7a4e0b81d652f1ac57853c7c44c584f8a5482120c45d3d1fc7'
# The live engine image's own proof (composition, 2026-10-18 build receipt).
AGENT_PARENT_PROOF = dict(status='composition-agent-source-verified', sourceCommit='be287b5ebc3cb6f32a39d543696b9330679c9f4c', files=11, modulesLoaded=True,
    compositionVerified=True, photoUnchangedOutsideZone=True, builtinLettering=True, paidCalls=0, databaseWrites=0)
AGENT_PROOF_KEYS = dict(status='creation-fix-agent-source-verified', files=3, modulesLoaded=True, motifWithinBudget=True, fullFrameAsPanel=True,
    photoUnchangedOutsideZone=True, paidCalls=0, databaseWrites=0)
CONFIG_KEYS = ('Env', 'Entrypoint', 'Cmd', 'User', 'WorkingDir', 'Healthcheck', 'ExposedPorts', 'Volumes', 'Shell', 'OnBuild', 'StopSignal')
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
    require(result.returncode == 0, 'CREATION_FIX_COMMAND_FAILED')
    require(len(result.stdout) <= 4000000, 'CREATION_FIX_OUTPUT_LIMIT')
    return result.stdout


def docker(*args, timeout=60):
    return command(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', *args], timeout)


def image(name):
    rows = json.loads(docker('image', 'inspect', name))
    require(len(rows) == 1, 'CREATION_FIX_IMAGE_AMBIGUOUS')
    return rows[0]


def context(folder, expected):
    folder = Path(folder)
    require(folder.is_dir() and not folder.is_symlink(), 'CREATION_FIX_CONTEXT_DIRECTORY')
    manifest = folder / 'inputs.json'
    require(manifest.is_file() and not manifest.is_symlink(), 'CREATION_FIX_INPUTS_FILE')
    raw = manifest.read_bytes()
    require(sha(raw) == expected, 'CREATION_FIX_INPUTS_CHANGED')
    value = json.loads(raw)
    require(value['format'] == 'ido-creation-fix-image-inputs-v1' and value['agent']['parentImage'] == AGENT_PARENT and 'api' not in value, 'CREATION_FIX_INPUTS_SCOPE')
    found = set()
    for path in folder.rglob('*'):
        require(not path.is_symlink(), 'CREATION_FIX_CONTEXT_SYMLINK')
        if path.is_dir():
            continue
        name = path.relative_to(folder).as_posix()
        if name == 'inputs.json':
            continue
        require(name in value['files'] and pin(path.read_bytes()) == value['files'][name], 'CREATION_FIX_CONTEXT_CHANGED')
        found.add(name)
    require(found == set(value['files']), 'CREATION_FIX_CONTEXT_MISSING')
    return value


def verify_successor(parent, successor, labels):
    require(successor['Os'] == parent['Os'] == 'linux' and successor['Architecture'] == parent['Architecture'] == 'amd64', 'CREATION_FIX_IMAGE_PLATFORM')
    layers = parent['RootFS']['Layers']
    require(successor['RootFS']['Layers'][:len(layers)] == layers and len(successor['RootFS']['Layers']) > len(layers), 'CREATION_FIX_PARENT_LAYERS')
    require(all(successor['Config'].get(key) == parent['Config'].get(key) for key in CONFIG_KEYS), 'CREATION_FIX_IMAGE_CONFIG_CHANGED')
    require(successor['Config'].get('Labels') == {**(parent['Config'].get('Labels') or {}), **labels}, 'CREATION_FIX_IMAGE_LABELS_CHANGED')


def offline(identifier, entrypoint, *arguments):
    return json.loads(docker('run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
        '--security-opt=no-new-privileges', '--user=1000:1000', '--memory=512m', '--pids-limit=128',
        '--entrypoint=' + entrypoint, identifier, *arguments, timeout=180))


def public_runtime():
    manifest_path = BEFORE / 'ai-deployment-manifest.json'
    require(manifest_path.is_file() and not manifest_path.is_symlink(), 'CREATION_FIX_RUNTIME_MANIFEST')
    raw = manifest_path.read_bytes()
    require(sha(raw) == RUNTIME_MANIFEST, 'CREATION_FIX_RUNTIME_MANIFEST_CHANGED')
    manifest = json.loads(raw)
    require(manifest['destination'] == str(BEFORE) and manifest['executionId'] == DEPLOYMENT and manifest['newTemplateSha256'] == RUNTIME_TEMPLATE, 'CREATION_FIX_RUNTIME_SCOPE')
    # Public deployment assets only; never reads credentials or environment files.
    for name, expected in manifest['files'].items():
        rel = PurePosixPath(name)
        require(not rel.is_absolute() and '..' not in rel.parts and '\\' not in name, 'CREATION_FIX_RUNTIME_PATH')
        path = BEFORE / name
        require(path.is_file() and not path.is_symlink() and pin(path.read_bytes()) == expected, 'CREATION_FIX_RUNTIME_CHANGED')
    raw_template = (BEFORE / 'runtime/linux-runtime-template.json').read_bytes()
    require(sha(raw_template) == RUNTIME_TEMPLATE, 'CREATION_FIX_RUNTIME_TEMPLATE_CHANGED')
    services = json.loads(raw_template)['compose']['services']
    require(services['api']['image'] == API_LIVE and services['agent']['image'] == AGENT_PARENT, 'CREATION_FIX_RUNTIME_IMAGE_CHANGED')
    return dict(directory=str(BEFORE), manifestSha256=sha(raw), templateSha256=RUNTIME_TEMPLATE, verifiedFiles=len(manifest['files']))


def live(role):
    name = 'ido-mobile-candidate-v1-' + DEPLOYMENT + '-' + role
    return json.loads(docker('inspect', '--type', 'container', '--format', '{"image":{{json .Image}},"running":{{json .State.Running}},"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}}', name))


def alias_parent(alias, parent):
    aliases = docker('image', 'ls', '--no-trunc', '--format', '{{.ID}}', alias).decode().split()
    require(not aliases or aliases == [parent], 'CREATION_FIX_PARENT_ALIAS_OCCUPIED')
    if not aliases:
        docker('image', 'tag', parent, alias)
    require(image(alias)['Id'] == parent, 'CREATION_FIX_PARENT_ALIAS_CHANGED')


def build_one(folder):
    with tempfile.TemporaryDirectory(prefix='ido-creation-fix-image-') as temp:
        iid = Path(temp) / 'image-id'
        docker('build', '--pull=false', '--network=none', '--no-cache', '--iidfile', str(iid), '--file', str(Path(folder) / 'Dockerfile'), str(folder), timeout=900)
        identifier = iid.read_text().strip()
    require(re.fullmatch('sha256:[a-f0-9]{64}', identifier), 'CREATION_FIX_IMAGE_ID')
    return identifier


def build(folder, expected, receipt):
    require(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'CREATION_FIX_WRONG_HOST')
    inputs = context(folder, expected)
    receipt = Path(receipt)
    require(not receipt.exists() and not receipt.is_symlink() and receipt.parent.is_dir(), 'CREATION_FIX_RECEIPT_ALREADY_EXISTS')
    runtime = public_runtime()
    require(live('api') == dict(image=API_LIVE, running=True, deployment=DEPLOYMENT, role='api'), 'CREATION_FIX_LIVE_API_CHANGED')
    require(live('agent') == dict(image=AGENT_PARENT, running=True, deployment=DEPLOYMENT, role='agent'), 'CREATION_FIX_LIVE_AGENT_CHANGED')
    agent_parent = image(AGENT_PARENT)
    require(agent_parent['Id'] == AGENT_PARENT and agent_parent['Config']['User'] == '1000:1000', 'CREATION_FIX_AGENT_PARENT_IDENTITY')
    require(offline(AGENT_PARENT, 'python', '-I', '-B', '/app/verify-composition-agent.py', 'successor') == AGENT_PARENT_PROOF, 'CREATION_FIX_AGENT_PARENT_PROOF')
    print(json.dumps(dict(status='creation-fix-parent-verified', runtime=runtime)), flush=True)
    alias_parent(inputs['agent']['parentAlias'], AGENT_PARENT)
    context(folder, expected)
    # The engine build proves its parent holds the reviewed pre-change bytes before replacing them.
    agent_id = build_one(Path(folder) / 'agent')
    verify_successor(agent_parent, image(agent_id), inputs['agent']['labels'])
    agent_proof = offline(agent_id, 'python', '-I', '-B', '/app/verify-creation-fix-agent.py', 'successor')
    require(agent_proof == dict(sourceCommit=inputs['sourceCommit'], **AGENT_PROOF_KEYS), 'CREATION_FIX_AGENT_PROOF')
    require(public_runtime() == runtime, 'CREATION_FIX_RUNTIME_CHANGED_DURING_BUILD')
    require(live('api')['image'] == API_LIVE and live('agent')['image'] == AGENT_PARENT, 'CREATION_FIX_LIVE_IMAGE_CHANGED_DURING_BUILD')
    result = dict(status='creation-fix-images-built-not-deployed', sourceCommit=inputs['sourceCommit'], agentImage=agent_id, agentParentImage=AGENT_PARENT,
        apiLiveImage=API_LIVE, runtime=runtime, agentProof=agent_proof, imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)
    write_receipt(receipt, result)
    return result


def write_receipt(receipt, result):
    with receipt.open('x', encoding='utf-8', newline='\n') as stream:
        os.fchmod(stream.fileno(), 0o600)
        json.dump(result, stream, sort_keys=True); stream.write('\n'); stream.flush(); os.fsync(stream.fileno())


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 4, 'CREATION_FIX_BUILD_ARGUMENTS')
        print(json.dumps(build(*sys.argv[1:]), sort_keys=True))
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else type(error).__name__
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = 'CREATION_FIX_IMAGE_PREPARATION_FAILED'
        print(json.dumps(dict(status='creation-fix-image-preparation-failed', code=code, servicesChanged=False, databaseWrites=0, mobileBuilds=0)), file=sys.stderr)
        sys.exit(1)
