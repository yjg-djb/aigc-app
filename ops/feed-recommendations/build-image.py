"""Build the pinned feed recommendation server image. Never switches or stops services."""
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile

PARENT = 'sha256:b6d7467e266a422397a23c32d677cac2c14c99b35df47547d015938ce62ea4f9'
PARENT_MANIFEST = '4cabf2f06047fad51c6d9e0a9044cb2a96126ac22600a493cd29ec1d5b0709ba'
DEPLOYMENT = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = Path('/srv/ido-mobile-candidate-v1/studio-personal-photo-20261008-v1')
RUNTIME_MANIFEST = '35ee426ca4f02ebe3632b81fe3a461662eb6258f85976b9701bd3cb7f38377c1'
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
    require(result.returncode == 0, 'FEED_RECOMMENDATIONS_COMMAND_FAILED')
    require(len(result.stdout) <= 4000000, 'FEED_RECOMMENDATIONS_OUTPUT_LIMIT')
    return result.stdout


def docker(*args, timeout=60):
    return command(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', *args], timeout)


def image(name):
    rows = json.loads(docker('image', 'inspect', name))
    require(len(rows) == 1, 'FEED_RECOMMENDATIONS_IMAGE_AMBIGUOUS')
    return rows[0]


def context(folder, expected):
    folder = Path(folder)
    require(folder.is_dir() and not folder.is_symlink(), 'FEED_RECOMMENDATIONS_CONTEXT_DIRECTORY')
    manifest = folder / 'inputs.json'
    require(manifest.is_file() and not manifest.is_symlink(), 'FEED_RECOMMENDATIONS_INPUTS_FILE')
    raw = manifest.read_bytes()
    require(sha(raw) == expected, 'FEED_RECOMMENDATIONS_INPUTS_CHANGED')
    value = json.loads(raw)
    require(value['parentImage'] == PARENT and value['format'] == 'ido-feed-recommendations-image-inputs-v1', 'FEED_RECOMMENDATIONS_INPUTS_SCOPE')
    found = set()
    for path in folder.rglob('*'):
        require(not path.is_symlink(), 'FEED_RECOMMENDATIONS_CONTEXT_SYMLINK')
        if path.is_dir():
            continue
        name = path.relative_to(folder).as_posix()
        if name == 'inputs.json':
            continue
        require(name in value['files'] and pin(path.read_bytes()) == value['files'][name], 'FEED_RECOMMENDATIONS_CONTEXT_CHANGED')
        found.add(name)
    require(found == set(value['files']), 'FEED_RECOMMENDATIONS_CONTEXT_MISSING')
    return value


def verify_successor(parent, successor, labels):
    require(successor['Os'] == parent['Os'] == 'linux' and successor['Architecture'] == parent['Architecture'] == 'amd64', 'FEED_RECOMMENDATIONS_IMAGE_PLATFORM')
    layers = parent['RootFS']['Layers']
    require(successor['RootFS']['Layers'][:len(layers)] == layers and len(successor['RootFS']['Layers']) > len(layers), 'FEED_RECOMMENDATIONS_PARENT_LAYERS')
    require(all(successor['Config'].get(key) == parent['Config'].get(key) for key in CONFIG_KEYS), 'FEED_RECOMMENDATIONS_IMAGE_CONFIG_CHANGED')
    require(successor['Config'].get('Labels') == {**(parent['Config'].get('Labels') or {}), **labels}, 'FEED_RECOMMENDATIONS_IMAGE_LABELS_CHANGED')


def offline(identifier, script, digest):
    return json.loads(docker('run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
        '--security-opt=no-new-privileges', '--user=1000:1000', '--memory=512m', '--pids-limit=128',
        '--entrypoint=node', identifier, script, digest, timeout=120))


def public_runtime():
    manifest_path = BEFORE / 'ai-deployment-manifest.json'
    require(manifest_path.is_file() and not manifest_path.is_symlink(), 'FEED_RECOMMENDATIONS_RUNTIME_MANIFEST')
    raw = manifest_path.read_bytes()
    require(sha(raw) == RUNTIME_MANIFEST, 'FEED_RECOMMENDATIONS_RUNTIME_MANIFEST_CHANGED')
    manifest = json.loads(raw)
    require(manifest['destination'] == str(BEFORE) and manifest['executionId'] == DEPLOYMENT, 'FEED_RECOMMENDATIONS_RUNTIME_SCOPE')
    # Public deployment assets only; never reads credentials or environment files.
    for name, expected in manifest['files'].items():
        from pathlib import PurePosixPath
        rel = PurePosixPath(name)
        require(not rel.is_absolute() and '..' not in rel.parts and '\\' not in name, 'FEED_RECOMMENDATIONS_RUNTIME_PATH')
        path = BEFORE / name
        require(path.is_file() and not path.is_symlink() and pin(path.read_bytes()) == expected, 'FEED_RECOMMENDATIONS_RUNTIME_CHANGED')
    template = json.loads((BEFORE / 'runtime/linux-runtime-template.json').read_bytes())
    require(template['compose']['services']['api']['image'] == PARENT, 'FEED_RECOMMENDATIONS_RUNTIME_IMAGE_CHANGED')
    require(sha((BEFORE / 'runtime/linux-runtime-template.json').read_bytes()) == manifest['newTemplateSha256'], 'FEED_RECOMMENDATIONS_RUNTIME_TEMPLATE_CHANGED')
    return dict(directory=str(BEFORE), manifestSha256=sha(raw), templateSha256=manifest['newTemplateSha256'], verifiedFiles=len(manifest['files']))


def build(folder, expected, receipt):
    require(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'FEED_RECOMMENDATIONS_WRONG_HOST')
    inputs = context(folder, expected)
    receipt = Path(receipt)
    require(not receipt.exists() and not receipt.is_symlink() and receipt.parent.is_dir(), 'FEED_RECOMMENDATIONS_RECEIPT_ALREADY_EXISTS')
    runtime = public_runtime()
    prefix = 'ido-mobile-candidate-v1-' + DEPLOYMENT + '-api'
    current = json.loads(docker('inspect', '--type', 'container', '--format', '{"image":{{json .Image}},"running":{{json .State.Running}},"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}}', prefix))
    require(current == dict(image=PARENT, running=True, deployment=DEPLOYMENT, role='api'), 'FEED_RECOMMENDATIONS_LIVE_IMAGE_CHANGED')
    parent = image(PARENT)
    require(parent['Id'] == PARENT and parent['Config']['User'] == '1000:1000', 'FEED_RECOMMENDATIONS_PARENT_IDENTITY')
    proof = offline(PARENT, '/app/verify-photo-compat-image.mjs', PARENT_MANIFEST)
    require(proof['status'] == 'photo-compat-image-source-verified' and proof['sourceCommit'] == '3504cb7ebf0417153da4daab386bfe8977ac20a6' and proof['serverFiles'] == 545 and proof['contract'] == 'commerce-checkout-v2', 'FEED_RECOMMENDATIONS_PARENT_SOURCE_PROOF')
    print(json.dumps(dict(status='feed-recommendations-parent-verified', runtime=runtime)), flush=True)
    alias = inputs['parentAlias']
    aliases = docker('image', 'ls', '--no-trunc', '--format', '{{.ID}}', alias).decode().split()
    require(not aliases or aliases == [PARENT], 'FEED_RECOMMENDATIONS_PARENT_ALIAS_OCCUPIED')
    if not aliases:
        docker('image', 'tag', PARENT, alias)
    require(image(alias)['Id'] == PARENT, 'FEED_RECOMMENDATIONS_PARENT_ALIAS_CHANGED')
    context(folder, expected)
    with tempfile.TemporaryDirectory(prefix='ido-feed-recommendations-image-') as temp:
        iid = Path(temp) / 'image-id'
        docker('build', '--pull=false', '--network=none', '--no-cache', '--iidfile', str(iid), '--file', str(Path(folder) / 'Dockerfile'), str(folder), timeout=600)
        identifier = iid.read_text().strip()
    require(re.fullmatch('sha256:[a-f0-9]{64}', identifier), 'FEED_RECOMMENDATIONS_IMAGE_ID')
    verify_successor(parent, image(identifier), inputs['labels'])
    proof = offline(identifier, '/app/verify-feed-recommendations-image.mjs', inputs['sourceSha256'])
    require(proof == dict(status='feed-recommendations-image-source-verified', sourceCommit=inputs['sourceCommit'], contract='commerce-checkout-v2', bootstrap=dict(moduleGraph=True, httpStartup=True, gracefulShutdown=True, profile='isolated-development', externalNetwork=False, database=False, payment=False), serverFiles=inputs['serverFiles'], patchedServerFiles=inputs['patchedServerFiles'], schemaInstalled=False, recommendationsEnabled=False, featureCommit=inputs['featureCommit'], resolverSourceVerified=True, databaseWrites=0, paymentCalled=False), 'FEED_RECOMMENDATIONS_SOURCE_PROOF')
    require(public_runtime() == runtime, 'FEED_RECOMMENDATIONS_RUNTIME_CHANGED_DURING_BUILD')
    after = json.loads(docker('inspect', '--type', 'container', '--format', '{{json .Image}}', prefix))
    require(after == PARENT, 'FEED_RECOMMENDATIONS_LIVE_IMAGE_CHANGED_DURING_BUILD')
    result = dict(status='feed-recommendations-image-built-not-deployed', image=identifier, parentImage=PARENT, runtime=runtime, proof=proof, imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paymentTested=False)
    write_receipt(receipt,result)
    return result


def write_receipt(receipt,result):
    with receipt.open('x',encoding='utf-8',newline='\n') as stream:
        os.fchmod(stream.fileno(), 0o600)
        json.dump(result,stream,sort_keys=True);stream.write('\n');stream.flush();os.fsync(stream.fileno())


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 4, 'FEED_RECOMMENDATIONS_BUILD_ARGUMENTS')
        print(json.dumps(build(*sys.argv[1:]), sort_keys=True))
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else type(error).__name__
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = 'FEED_RECOMMENDATIONS_IMAGE_PREPARATION_FAILED'
        print(json.dumps(dict(status='feed-recommendations-image-preparation-failed', code=code, servicesChanged=False, databaseWrites=0, mobileBuilds=0)), file=sys.stderr)
        sys.exit(1)
