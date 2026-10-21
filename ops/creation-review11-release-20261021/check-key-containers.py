"""Original/new aggregate comparison and real three-container key regression pipeline."""
import ast
import base64
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys

WORK = Path(__file__).resolve().parent
REPO = Path(r'C:/Users/pp/Documents/Codex/ido-claude-full-20261013')
DOCKER = [r'C:/Program Files/Docker/Docker/resources/bin/docker.exe', '--host',
          'npipe:////./pipe/dockerDesktopLinuxEngine']
sys.path.insert(0, str(WORK))
import test_key_compatibility as fixtures


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), WORK / (name + '.py'))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


export = load('prepare-process-observation')
transport = load('process-worker-transport')
TOOL = '1' * 40


def reader(commit, path):
    if commit == TOOL:
        assert path in {export.HERE + name for name in (*export.OWN, 'compatibility-process-scan.py')}
        return (WORK / Path(path).name).read_bytes()
    return subprocess.check_output(['git', 'show', commit + ':' + path], cwd=REPO)


_, _, pack = export.assemble(TOOL, reader)
sources = {path: base64.b64decode(pack['files'][name]['data'], validate=True)
           for path, name in pack['workerPaths'].items()}
old_raw = (REPO / 'deliverables/creation-review11-release-20261021-process-observation-v2'
           / 'creation-review11-process-observation-v2.py').read_bytes()
assert len(old_raw) == 369797 and hashlib.sha256(old_raw).hexdigest() == fixtures.V2_SHA
old_packs = [ast.literal_eval(item.value) for item in ast.parse(old_raw).body
             if isinstance(item, ast.Assign)
             and any(isinstance(target, ast.Name) and target.id == 'PACK' for target in item.targets)]
assert len(old_packs) == 1
old_pack = old_packs[0]
old_sources = {path: base64.b64decode(old_pack['files'][name]['data'], validate=True)
               for path, name in old_pack['workerPaths'].items()}


def docker_call(args, data=None):
    result = subprocess.run([*DOCKER, *args], input=data, capture_output=True, timeout=60)
    if result.returncode:
        raise RuntimeError('LOCAL_KEY_CONTAINER_COMMAND_FAILED')
    return result.stdout


python_image = docker_call(['image', 'inspect', 'sha256:6ab976fc578362a3ef82eb2001dfc734687986f9ba58c180b35860b01cfa2b7c', '--format', '{{.Id}}']).decode().strip()
node_image = docker_call(['image', 'inspect', 'node:24.19.0-bookworm-slim', '--format', '{{.Id}}']).decode().strip()
transport.PYTHON_IMAGE, transport.NODE_IMAGE = python_image, node_image
created, removed = [], []
old_api = WORK.parent / 'release11-database/source-185e140a586dbfd07561ea8b4ee8efc74b1aa9fb/server/context'


class Guard:
    def verify(self):
        pass


def command(guard, args, data=b'', timeout=20, limit=131072):
    actual = list(args)
    if args[0] == 'create':
        assert args[args.index('--log-driver') + 1] == 'none'
        assert args[args.index('--memory') + 1] == '384m'
        assert args[args.index('--network') + 1] == 'none'
        if node_image in actual:
            actual[1:1] = ['--mount', f'type=bind,source={old_api},target=/app/server/context,readonly']
        raw = docker_call(actual, data)
        created.append(raw.decode().strip())
    else:
        raw = docker_call(actual, data)
        if args[0] == 'rm':
            removed.append(args[-1])
    assert len(raw) <= limit
    return raw


def start(ns, guard, identifier, data):
    assert identifier in created and len(data) <= transport.MAX_INPUT
    raw = docker_call(['start', '--attach', '--interactive', identifier], data)
    assert len(raw) <= transport.MAX_OUTPUT
    return raw


transport.bounded_start = start  # Windows pipes only; preserve worker bootstraps and provenance checks.
snapshot = fixtures.snapshot(include_zones=True)
before = copy.deepcopy(snapshot)
digest = hashlib.sha256(transport.canonical(snapshot)).hexdigest()
transport.SOURCE_PINS = {path: export.pin(raw) for path, raw in old_sources.items()}
old_refused = False
try:
    transport.WorkerTransport({'run': command}, Guard(), old_sources).classify(snapshot)
except transport.TransportRefused as error:
    assert str(error) == 'REVIEW11_PROCESS_TRANSPORT_INPUT_LIMIT_OR_SHAPE'
    old_refused = True
assert old_refused and not created
transport.SOURCE_PINS = {path: export.pin(raw) for path, raw in sources.items()}
result = transport.WorkerTransport({'run': command}, Guard(), sources).classify(snapshot)
assert (result['rowsClassified'], result['incompatibleRows'], result['unknownRows']) == (6, 2, 1)
assert result['tables']['agent_runtime_tasks']['compatible'] == 2
assert result['tables']['product_templates']['compatible'] == 1
assert result['snapshotSha256'] == digest and snapshot == before
assert fixtures.PRIVATE not in json.dumps(result) and fixtures.LONG_KEY not in json.dumps(result, ensure_ascii=False)
assert len(created) == 3 and created == removed
for identifier in created:
    check = subprocess.run([*DOCKER, 'inspect', '--type', 'container', identifier], capture_output=True)
    assert check.returncode != 0
report = {
    'status': 'passed', 'actualContainerBootstraps': 3,
    'oldSourceRefusedBeforeAnyWorker': True,
    'keyCharacters': len(fixtures.LONG_KEY), 'keyUtf8Bytes': len(fixtures.LONG_KEY.encode()),
    'counts': {'rows': 6, 'compatible': 3, 'incompatible': 2, 'unknown': 1},
    'fullSnapshotAndDigestPreserved': True, 'extraCompositionKeyRemainsUnknown': True,
    'temporaryContainersRemovedAndAbsenceConfirmed': True,
    'pythonImage': python_image, 'nodeImage': node_image, 'memoryLimitMiB': 384,
    'sourcePins': {name: export.pin((WORK / name).read_bytes()) for name in (
        'compatibility-process-scan.py', 'process-scan-worker.py', 'process-worker-transport.py',
        'test_key_compatibility.py', 'check-key-containers.py')},
    'fixedPublicSourceFixtureReadOnly': True, 'localDockerTransportAdapter': True,
    'productionHostAndImagesTested': False, 'serverAccessed': False,
    'databaseAccessed': False, 'imagePulls': 0, 'network': 'none', 'rolloutReady': False,
}
(WORK / 'local-key-container-validation.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps(report))
