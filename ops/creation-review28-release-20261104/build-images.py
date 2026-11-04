"""Build the pinned creation-review-28 release API image on the live image; the engine stays. Never switches or stops services."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import subprocess
import sys
import tempfile

API_PARENT = 'sha256:864037ed7368ceba1a818e1d5cc4ae037e740084a659d4f27b0fd48b3a657408'
API_PARENT_SOURCE = '8c3b532ae4a6ac1da212019ce3ea18ec67a333564d4238e5b5c3e361c407300f'
AGENT_PARENT = 'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'  # Unchanged; must stay live.
DEPLOYMENT = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review27-20261104-v1')
RUNTIME_MANIFEST = '893dbaf44072b2495b0cf4bf8ec2f0de369152eb3b8cc0a12cc5a05b9cb3c2d0'
RUNTIME_TEMPLATE = 'ac2563401a650897f8435c3480ef9352eadd3058423747428cd14727df2ab003'
BOOTSTRAP = dict(moduleGraph=True, httpStartup=True, gracefulShutdown=True, profile='isolated-development', externalNetwork=False, database=False, payment=False)
# The live API image's own proof (creation-review-27, 2026-11-03 build receipt, observed-image-receipt.json).
API_PARENT_PROOF = {'status': 'review27-api-source-verified', 'sourceCommit': '8d00d2c4ce9299733b04f62a0eb26925aa668342', 'contract': 'commerce-checkout-v2', 'bootstrap': {'moduleGraph': True, 'httpStartup': True, 'gracefulShutdown': True, 'profile': 'isolated-development', 'externalNetwork': False, 'database': False, 'payment': False}, 'serverFiles': 598, 'changedServerFiles': 7, 'addedServerFiles': 2, 'schemaHead': '0138_designer_order_intents', 'manufacturingBoundary': True, 'designZones': True, 'storePhotos': True, 'artworkStyleByProcess': True, 'darkMotifOnWhite': True, 'aiWorkerNotGating': True, 'passCausesLogged': True, 'designerPosition': True, 'designerSizeLimits': True, 'unlicensedCharactersDeclined': True, 'modelCards': True, 'accountDeletion': True, 'cleanupSettles': True, 'legacyPhoneBinding': True, 'internalAccountsUrl': True, 'deletionAvailability': True, 'recentSignIn': True, 'historyAndLinks': True, 'followingAndStoreOrder': True, 'designStyles': True, 'deviationDelivery': True, 'userColoursKept': True, 'typesetText': True, 'designDirections': True, 'viewingHistory': True, 'multiCategoryProcesses': True, 'presentationStores': True, 'orderListBuckets': True, 'variantNames': True, 'avatarMaterials': True, 'merchantOrderVariants': True, 'storeDashboardTodos': True, 'merchantProductSearch': True, 'storeLogoUploads': True, 'afterSaleReasonFilter': True, 'platformBackOffice': True, 'storePasswordSignIn': True, 'mobileNativeAuth': True, 'phoneDisplayProtected': True, 'authRetentionLifecycle': True, 'smsAlertsEnabled': False, 'agentImageValidation': 'disabled', 'schemaChanges': 0, 'databaseWrites': 0, 'paymentCalled': False}
# The live engine image's own proof (creation-review-12 overlay, unchanged by creation-review-13 to -17); re-run to prove the engine is unchanged.
AGENT_PARENT_PROOF = {'sourceCommit': '4059b1bb8345e76f06e3f48da76cbe2968fc1dac', 'status': 'creation-review12-agent-source-verified', 'files': 7, 'modulesLoaded': True, 'darkSubjectNotCut': True, 'motifRedrawnOnce': True, 'standardLabel': True, 'distinctThreads': True, 'compositionOffLoop': True, 'fastThreads': True, 'interruptedTasksFailed': True, 'lightCentredLabel': True, 'reviewBeforeRender': True, 'cardThumbnails': True, 'paidCalls': 0, 'databaseWrites': 0, 'deviationDelivery': True, 'typesetText': True, 'multiCategoryProcesses': True, 'inkSeparation': True, 'designQualityContext': True}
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
        found = re.findall(rb'(?<![A-Z0-9_])((?:CREATION_REVIEW28|REVIEW|MAINLINE_AI|COMPOSITION|PHOTOS)_[A-Z0-9_]{2,80})', result.stdout + result.stderr)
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
    require(value['format'] == 'ido-review28-release-image-inputs-v1' and value['api']['parentImage'] == API_PARENT
            and value['agent'] == dict(parentImage=AGENT_PARENT, unchanged=True) and value['api']['parentSourceManifestSha256'] == API_PARENT_SOURCE, 'MAINLINE_AI_INPUTS_SCOPE')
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
    with tempfile.TemporaryDirectory(prefix='ido-review28-image-') as temp:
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
    require(offline(API_PARENT, 'node', '/app/verify-review27-release-image.mjs', API_PARENT_SOURCE) == API_PARENT_PROOF, 'MAINLINE_AI_API_PARENT_PROOF')
    agent_proof = offline(AGENT_PARENT, 'python', '-I', '-B', '/app/verify-creation-review12-agent.py', 'successor')
    require(agent_proof == AGENT_PARENT_PROOF, 'MAINLINE_AI_AGENT_PARENT_PROOF')
    print(json.dumps(dict(status='creation-review28-parents-verified', runtime=runtime)), flush=True)
    alias_parent(inputs['api']['parentAlias'], API_PARENT)
    context(folder, expected)
    api_id = build_one(Path(folder) / 'api')
    verify_successor(api_parent, image(api_id), inputs['api']['labels'])
    api_proof = offline(api_id, 'node', '/app/verify-review28-release-image.mjs', inputs['api']['sourceSha256'])
    require(api_proof == dict(status='review28-api-source-verified', sourceCommit=inputs['sourceCommit'], contract='commerce-checkout-v2', bootstrap=BOOTSTRAP,
        serverFiles=inputs['api']['serverFiles'], changedServerFiles=inputs['api']['changedServerFiles'], addedServerFiles=inputs['api']['addedServerFiles'],
        schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True, darkMotifOnWhite=True, aiWorkerNotGating=True,
        passCausesLogged=True, designerPosition=True, designerSizeLimits=True, unlicensedCharactersDeclined=True, modelCards=True, accountDeletion=True, cleanupSettles=True, legacyPhoneBinding=True, internalAccountsUrl=True, deletionAvailability=True, recentSignIn=True, historyAndLinks=True, followingAndStoreOrder=True, crowdfunding=True, designStyles=True,
        deviationDelivery=True, userColoursKept=True, typesetText=True, designDirections=True, viewingHistory=True, multiCategoryProcesses=True, presentationStores=True, orderListBuckets=True, variantNames=True, avatarMaterials=True, merchantOrderVariants=True, storeDashboardTodos=True, merchantProductSearch=True, storeLogoUploads=True, afterSaleReasonFilter=True, platformBackOffice=True, storePasswordSignIn=True, mobileNativeAuth=True, phoneDisplayProtected=True, authRetentionLifecycle=True,
        smsAlertsEnabled=False, agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False), 'MAINLINE_AI_API_PROOF')
    require(public_runtime() == runtime, 'MAINLINE_AI_RUNTIME_CHANGED_DURING_BUILD')
    require(live('api') == dict(image=API_PARENT, running=True, deployment=DEPLOYMENT, role='api')
        and live('agent') == dict(image=AGENT_PARENT, running=True, deployment=DEPLOYMENT, role='agent'), 'MAINLINE_AI_LIVE_IMAGE_CHANGED_DURING_BUILD')
    result = dict(status='creation-review28-images-built-not-deployed', sourceCommit=inputs['sourceCommit'], apiImage=api_id, agentImage=AGENT_PARENT,
        apiParentImage=API_PARENT, agentParentImage=AGENT_PARENT, runtime=runtime, apiProof=api_proof, agentProof=agent_proof, agentUnchanged=True,
        imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)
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
        print(json.dumps(dict(status='creation-review28-image-preparation-failed', code=code, servicesChanged=False, databaseWrites=0, mobileBuilds=0)), file=sys.stderr)
        sys.exit(1)
