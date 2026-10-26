"""Build the pinned creation-review-12 release API and engine images on the live images. Never switches or stops services."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import subprocess
import sys
import tempfile

API_PARENT = 'sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37'
API_PARENT_SOURCE = 'cdc715458571f0a1a03abed4b987bb6bcfdef95794ba20618e76a168f9b18e4d'
AGENT_PARENT = 'sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49'
DEPLOYMENT = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1')
RUNTIME_MANIFEST = '134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0'
RUNTIME_TEMPLATE = 'bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6'
BOOTSTRAP = dict(moduleGraph=True, httpStartup=True, gracefulShutdown=True, profile='isolated-development', externalNetwork=False, database=False, payment=False)
# The live API image's own proof (creation-review-10, 2026-10-20 build receipt).
API_PARENT_PROOF = {'status': 'review10-api-source-verified', 'sourceCommit': '185e140a586dbfd07561ea8b4ee8efc74b1aa9fb', 'contract': 'commerce-checkout-v2', 'bootstrap': {'database': False, 'externalNetwork': False, 'gracefulShutdown': True, 'httpStartup': True, 'moduleGraph': True, 'payment': False, 'profile': 'isolated-development'}, 'serverFiles': 586, 'changedServerFiles': 6, 'addedServerFiles': 5, 'schemaHead': '0138_designer_order_intents', 'manufacturingBoundary': True, 'designZones': True, 'storePhotos': True, 'artworkStyleByProcess': True, 'darkMotifOnWhite': True, 'aiWorkerNotGating': True, 'passCausesLogged': True, 'designerPosition': True, 'designerSizeLimits': True, 'unlicensedCharactersDeclined': True, 'modelCards': True, 'designStyles': True, 'smsAlertsEnabled': False, 'agentImageValidation': 'disabled', 'schemaChanges': 0, 'databaseWrites': 0, 'paymentCalled': False, 'deviationDelivery': True, 'userColoursKept': True, 'typesetText': True, 'designDirections': True, 'viewingHistory': True}
# The live engine image's own proof (creation-review-9, 2026-10-20 build receipt).
AGENT_PARENT_PROOF = {'status': 'creation-review9-agent-source-verified', 'sourceCommit': '72f56d825eb9724bd47c2dcf6f92e37c156c98a2', 'files': 13, 'modulesLoaded': True, 'darkSubjectNotCut': True, 'motifRedrawnOnce': True, 'standardLabel': True, 'distinctThreads': True, 'compositionOffLoop': True, 'fastThreads': True, 'interruptedTasksFailed': True, 'lightCentredLabel': True, 'reviewBeforeRender': True, 'cardThumbnails': True, 'paidCalls': 0, 'databaseWrites': 0, 'deviationDelivery': True, 'typesetText': True}
AGENT_PROOF_KEYS = {'status': 'creation-review12-agent-source-verified', 'files': 7, 'modulesLoaded': True, 'darkSubjectNotCut': True, 'motifRedrawnOnce': True, 'standardLabel': True, 'distinctThreads': True, 'compositionOffLoop': True, 'fastThreads': True, 'interruptedTasksFailed': True, 'lightCentredLabel': True, 'reviewBeforeRender': True, 'cardThumbnails': True, 'paidCalls': 0, 'databaseWrites': 0, 'deviationDelivery': True, 'typesetText': True, 'multiCategoryProcesses': True, 'inkSeparation': True, 'designQualityContext': True}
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
    if result.returncode != 0:
        # Name the in-image check that refused (its own closed code), never the raw build output.
        found = re.findall(rb'(?<![A-Z0-9_])((?:CREATION_REVIEW12|REVIEW|MAINLINE_AI|COMPOSITION|PHOTOS)_[A-Z0-9_]{2,80})', result.stdout + result.stderr)
        raise ValueError(found[-1].decode() if found else 'MAINLINE_AI_COMMAND_FAILED')
    require(len(result.stdout) <= 4000000, 'MAINLINE_AI_OUTPUT_LIMIT')
    return result.stdout


def docker(*args, timeout=60):
    return command(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', *args], timeout)


def image(name):
    rows = json.loads(docker('image', 'inspect', name))
    require(len(rows) == 1, 'MAINLINE_AI_IMAGE_AMBIGUOUS')
    return rows[0]


def context(folder, expected):
    folder = Path(folder)
    require(folder.is_dir() and not folder.is_symlink(), 'MAINLINE_AI_CONTEXT_DIRECTORY')
    manifest = folder / 'inputs.json'
    require(manifest.is_file() and not manifest.is_symlink(), 'MAINLINE_AI_INPUTS_FILE')
    raw = manifest.read_bytes()
    require(sha(raw) == expected, 'MAINLINE_AI_INPUTS_CHANGED')
    value = json.loads(raw)
    require(value['format'] == 'ido-review12-release-image-inputs-v1' and value['api']['parentImage'] == API_PARENT
            and value['agent']['parentImage'] == AGENT_PARENT and value['api']['parentSourceManifestSha256'] == API_PARENT_SOURCE, 'MAINLINE_AI_INPUTS_SCOPE')
    found = set()
    for path in folder.rglob('*'):
        require(not path.is_symlink(), 'MAINLINE_AI_CONTEXT_SYMLINK')
        if path.is_dir():
            continue
        name = path.relative_to(folder).as_posix()
        if name == 'inputs.json':
            continue
        require(name in value['files'] and pin(path.read_bytes()) == value['files'][name], 'MAINLINE_AI_CONTEXT_CHANGED')
        found.add(name)
    require(found == set(value['files']), 'MAINLINE_AI_CONTEXT_MISSING')
    return value


def verify_successor(parent, successor, labels):
    require(successor['Os'] == parent['Os'] == 'linux' and successor['Architecture'] == parent['Architecture'] == 'amd64', 'MAINLINE_AI_IMAGE_PLATFORM')
    layers = parent['RootFS']['Layers']
    require(successor['RootFS']['Layers'][:len(layers)] == layers and len(successor['RootFS']['Layers']) > len(layers), 'MAINLINE_AI_PARENT_LAYERS')
    require(all(successor['Config'].get(key) == parent['Config'].get(key) for key in CONFIG_KEYS), 'MAINLINE_AI_IMAGE_CONFIG_CHANGED')
    require(successor['Config'].get('Labels') == {**(parent['Config'].get('Labels') or {}), **labels}, 'MAINLINE_AI_IMAGE_LABELS_CHANGED')


def offline(identifier, entrypoint, *arguments):
    return json.loads(docker('run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
        '--security-opt=no-new-privileges', '--user=1000:1000', '--memory=512m', '--pids-limit=128',
        '--entrypoint=' + entrypoint, identifier, *arguments, timeout=180))


def public_runtime():
    manifest_path = BEFORE / 'ai-deployment-manifest.json'
    require(manifest_path.is_file() and not manifest_path.is_symlink(), 'MAINLINE_AI_RUNTIME_MANIFEST')
    raw = manifest_path.read_bytes()
    require(sha(raw) == RUNTIME_MANIFEST, 'MAINLINE_AI_RUNTIME_MANIFEST_CHANGED')
    manifest = json.loads(raw)
    require(manifest['destination'] == str(BEFORE) and manifest['executionId'] == DEPLOYMENT and manifest['newTemplateSha256'] == RUNTIME_TEMPLATE, 'MAINLINE_AI_RUNTIME_SCOPE')
    # Public deployment assets only; never reads credentials or environment files.
    for name, expected in manifest['files'].items():
        rel = PurePosixPath(name)
        require(not rel.is_absolute() and '..' not in rel.parts and '\\' not in name, 'MAINLINE_AI_RUNTIME_PATH')
        path = BEFORE / name
        require(path.is_file() and not path.is_symlink() and pin(path.read_bytes()) == expected, 'MAINLINE_AI_RUNTIME_CHANGED')
    raw_template = (BEFORE / 'runtime/linux-runtime-template.json').read_bytes()
    require(sha(raw_template) == RUNTIME_TEMPLATE, 'MAINLINE_AI_RUNTIME_TEMPLATE_CHANGED')
    services = json.loads(raw_template)['compose']['services']
    require(services['api']['image'] == API_PARENT and services['agent']['image'] == AGENT_PARENT, 'MAINLINE_AI_RUNTIME_IMAGE_CHANGED')
    return dict(directory=str(BEFORE), manifestSha256=sha(raw), templateSha256=RUNTIME_TEMPLATE, verifiedFiles=len(manifest['files']))


def live(role):
    name = 'ido-mobile-candidate-v1-' + DEPLOYMENT + '-' + role
    return json.loads(docker('inspect', '--type', 'container', '--format', '{"image":{{json .Image}},"running":{{json .State.Running}},"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}}', name))


def alias_parent(alias, parent):
    aliases = docker('image', 'ls', '--no-trunc', '--format', '{{.ID}}', alias).decode().split()
    require(not aliases or aliases == [parent], 'MAINLINE_AI_PARENT_ALIAS_OCCUPIED')
    if not aliases:
        docker('image', 'tag', parent, alias)
    require(image(alias)['Id'] == parent, 'MAINLINE_AI_PARENT_ALIAS_CHANGED')


def build_one(folder):
    with tempfile.TemporaryDirectory(prefix='ido-review12-image-') as temp:
        iid = Path(temp) / 'image-id'
        docker('build', '--pull=false', '--network=none', '--no-cache', '--iidfile', str(iid), '--file', str(Path(folder) / 'Dockerfile'), str(folder), timeout=900)
        identifier = iid.read_text().strip()
    require(re.fullmatch('sha256:[a-f0-9]{64}', identifier), 'MAINLINE_AI_IMAGE_ID')
    return identifier


def build(folder, expected, receipt):
    require(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'MAINLINE_AI_WRONG_HOST')
    inputs = context(folder, expected)
    receipt = Path(receipt)
    require(not receipt.exists() and not receipt.is_symlink() and receipt.parent.is_dir(), 'MAINLINE_AI_RECEIPT_ALREADY_EXISTS')
    runtime = public_runtime()
    require(live('api') == dict(image=API_PARENT, running=True, deployment=DEPLOYMENT, role='api'), 'MAINLINE_AI_LIVE_API_CHANGED')
    require(live('agent') == dict(image=AGENT_PARENT, running=True, deployment=DEPLOYMENT, role='agent'), 'MAINLINE_AI_LIVE_AGENT_CHANGED')
    api_parent, agent_parent = image(API_PARENT), image(AGENT_PARENT)
    require(api_parent['Id'] == API_PARENT and api_parent['Config']['User'] == '1000:1000', 'MAINLINE_AI_API_PARENT_IDENTITY')
    require(agent_parent['Id'] == AGENT_PARENT and agent_parent['Config']['User'] == '1000:1000', 'MAINLINE_AI_AGENT_PARENT_IDENTITY')
    require(offline(API_PARENT, 'node', '/app/verify-review10-release-image.mjs', API_PARENT_SOURCE) == API_PARENT_PROOF, 'MAINLINE_AI_API_PARENT_PROOF')
    require(offline(AGENT_PARENT, 'python', '-I', '-B', '/app/verify-creation-review9-agent.py', 'successor') == AGENT_PARENT_PROOF, 'MAINLINE_AI_AGENT_PARENT_PROOF')
    print(json.dumps(dict(status='creation-review12-parents-verified', runtime=runtime)), flush=True)
    alias_parent(inputs['api']['parentAlias'], API_PARENT); alias_parent(inputs['agent']['parentAlias'], AGENT_PARENT)
    context(folder, expected)
    # The engine build proves its parent holds the reviewed pre-change bytes before replacing them.
    agent_id = build_one(Path(folder) / 'agent')
    verify_successor(agent_parent, image(agent_id), inputs['agent']['labels'])
    agent_proof = offline(agent_id, 'python', '-I', '-B', '/app/verify-creation-review12-agent.py', 'successor')
    require(agent_proof == dict(sourceCommit=inputs['sourceCommit'], **AGENT_PROOF_KEYS), 'MAINLINE_AI_AGENT_PROOF')
    print(json.dumps(dict(status='creation-review12-agent-built', image=agent_id)), flush=True)
    api_id = build_one(Path(folder) / 'api')
    verify_successor(api_parent, image(api_id), inputs['api']['labels'])
    api_proof = offline(api_id, 'node', '/app/verify-review12-release-image.mjs', inputs['api']['sourceSha256'])
    require(api_proof == dict(status='review12-api-source-verified', sourceCommit=inputs['sourceCommit'], contract='commerce-checkout-v2', bootstrap=BOOTSTRAP,
        serverFiles=inputs['api']['serverFiles'], changedServerFiles=inputs['api']['changedServerFiles'], addedServerFiles=inputs['api']['addedServerFiles'],
        schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True, darkMotifOnWhite=True, aiWorkerNotGating=True,
        passCausesLogged=True, designerPosition=True, designerSizeLimits=True, unlicensedCharactersDeclined=True, modelCards=True, designStyles=True,
        deviationDelivery=True, userColoursKept=True, typesetText=True, designDirections=True, viewingHistory=True, multiCategoryProcesses=True, smsAlertsEnabled=False, agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False), 'MAINLINE_AI_API_PROOF')
    require(public_runtime() == runtime, 'MAINLINE_AI_RUNTIME_CHANGED_DURING_BUILD')
    require(live('api')['image'] == API_PARENT and live('agent')['image'] == AGENT_PARENT, 'MAINLINE_AI_LIVE_IMAGE_CHANGED_DURING_BUILD')
    result = dict(status='creation-review12-images-built-not-deployed', sourceCommit=inputs['sourceCommit'], apiImage=api_id, agentImage=agent_id,
        apiParentImage=API_PARENT, agentParentImage=AGENT_PARENT, runtime=runtime, apiProof=api_proof, agentProof=agent_proof,
        imagesBuilt=2, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)
    write_receipt(receipt, result)
    return result


def write_receipt(receipt, result):
    with receipt.open('x', encoding='utf-8', newline='\n') as stream:
        os.fchmod(stream.fileno(), 0o600)
        json.dump(result, stream, sort_keys=True); stream.write('\n'); stream.flush(); os.fsync(stream.fileno())


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 4, 'MAINLINE_AI_BUILD_ARGUMENTS')
        print(json.dumps(build(*sys.argv[1:]), sort_keys=True))
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else type(error).__name__
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = 'MAINLINE_AI_IMAGE_PREPARATION_FAILED'
        print(json.dumps(dict(status='creation-review12-image-preparation-failed', code=code, servicesChanged=False, databaseWrites=0, mobileBuilds=0)), file=sys.stderr)
        sys.exit(1)
