"""Actual isolated worker pipeline with historical envelopes and synthetic designs."""
import argparse
import ast
import base64
import copy
import hashlib
import json
from pathlib import Path
import subprocess
import types

WORK = Path(__file__).resolve().parent
DOCKER = [r'C:/Program Files/Docker/Docker/resources/bin/docker.exe', '--host',
          'npipe:////./pipe/dockerDesktopLinuxEngine']
PYTHON_IMAGE = 'sha256:6ab976fc578362a3ef82eb2001dfc734687986f9ba58c180b35860b01cfa2b7c'
NODE_IMAGE = 'sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df'
PRIVATE = 'SYNTHETIC_PRIVATE_LEGACY_DESIGN'
TABLES = ('product_templates', 'ai_designer_turns', 'ai_designer_generations',
          'ai_generation_jobs', 'ai_agent_submissions', 'agent_runtime_tasks')


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def composition(process):
    return {
        'zone': {'kind': 'area', 'option': 'synthetic', 'view': 'front',
                 'center_x': 50, 'center_y': 50, 'max_width_cm': 1, 'max_height_cm': 1,
                 'px_per_cm': 20, 'processes': [process]},
        'photo': {'url': 'https://synthetic.invalid/private.png', 'sha256': 'a' * 64},
        'process': process, 'artwork': {'prompt': PRIVATE, 'background': 'white'},
    }


def snapshot():
    data = {'format': 'ido-review11-process-snapshot-v1',
            'tables': {table: {'totalRows': 0, 'rows': []} for table in TABLES}}
    rows = []
    for size in (4, 5, 6):
        for case in ('old', 'new', 'malformed', 'absent'):
            body = {'creative': {'text': PRIVATE}, 'project_id': 'p', 'idempotency_key': 'i'}
            if case != 'absent':
                body['image'] = {'composition': composition('UV 打印' if case == 'new' else '数码直喷')}
                if case == 'malformed':
                    body['image']['composition'][PRIVATE] = PRIVATE
            snap = {'template': {}, 'attributes': {}, 'design': {},
                    'command': {'id': 'i', 'agent': 'creative', 'projectId': 'p',
                        'expectedPriceVersion': 'v1', 'input': {'creative_agent': body},
                        'fingerprint': 'a' * 64}}
            if size >= 5:
                snap['referenceCatalog'] = None
            if size == 6:
                snap['referenceMaterialIds'] = []
            rows.append({'snapshot': snap})
    data['tables']['ai_designer_generations'] = {'totalRows': len(rows), 'rows': rows}
    zones = []
    for process in ('数码直喷', 'UV 打印'):
        zone = composition(process)['zone'] | {
            'photo': {'url': 'https://staging.fcztcx.com/public/SYNTHETIC_PRIVATE.png', 'sha256': 'a' * 64}}
        zones.append({'manufacturing_rules': {'design_zones': [zone]}})
    data['tables']['product_templates'] = {'totalRows': 2, 'rows': zones}
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sealed', type=Path, default=WORK / 'assembled-process-v4.py')
    args = parser.parse_args()
    raw = args.sealed.read_bytes()
    packs = [ast.literal_eval(item.value) for item in ast.parse(raw).body
             if isinstance(item, ast.Assign)
             and any(isinstance(target, ast.Name) and target.id == 'PACK' for target in item.targets)]
    assert len(packs) == 1
    pack = packs[0]
    assert len(pack['files']) == 19 and len(pack['workerPaths']) == 13
    files = {key: base64.b64decode(value['data'], validate=True) for key, value in pack['files'].items()}
    for key, value in files.items():
        assert pin(value) == {k: pack['files'][key][k] for k in ('bytes', 'sha256')}
    sources = {path: files[key] for path, key in pack['workerPaths'].items()}
    transport = types.ModuleType('local_legacy_transport')
    exec(compile(files['process-worker-transport.py'], 'held-transport', 'exec'), transport.__dict__)
    transport.PYTHON_IMAGE, transport.NODE_IMAGE = PYTHON_IMAGE, NODE_IMAGE
    transport.SOURCE_PINS = {path: pin(value) for path, value in sources.items()}
    old_api = WORK.parent / 'release11-database/source-185e140a586dbfd07561ea8b4ee8efc74b1aa9fb/server/context'
    created, removed = [], []

    def docker_call(command, data=None):
        result = subprocess.run([*DOCKER, *command], input=data, capture_output=True, timeout=60)
        if result.returncode:
            raise RuntimeError('LOCAL_LEGACY_CONTAINER_COMMAND_FAILED')
        return result.stdout

    class Guard:
        def verify(self):
            pass

    def command(guard, command_args, data=b'', timeout=20, limit=131072):
        actual = list(command_args)
        if actual[0] == 'create':
            assert actual[actual.index('--log-driver') + 1] == 'none'
            assert actual[actual.index('--memory') + 1] == '384m'
            assert actual[actual.index('--network') + 1] == 'none'
            if NODE_IMAGE in actual:
                actual[1:1] = ['--mount', f'type=bind,source={old_api},target=/app/server/context,readonly']
            output = docker_call(actual, data)
            created.append(output.decode().strip())
        else:
            output = docker_call(actual, data)
            if actual[0] == 'rm':
                removed.append(actual[-1])
        assert len(output) <= limit
        return output

    def start(ns, guard, identifier, data):
        assert identifier in created and len(data) <= transport.MAX_INPUT
        output = docker_call(['start', '--attach', '--interactive', identifier], data)
        assert len(output) <= transport.MAX_OUTPUT
        return output

    transport.bounded_start = start  # Windows pipe adapter; real authenticated worker bootstraps.
    data = snapshot()
    before = copy.deepcopy(data)
    digest = hashlib.sha256(transport.canonical(data)).hexdigest()
    result = transport.WorkerTransport({'run': command}, Guard(), sources).classify(data)
    assert (result['rowsClassified'], result['incompatibleRows'], result['unknownRows']) == (14, 4, 3)
    generations = result['tables']['ai_designer_generations']
    assert generations == {'rows': 12, 'compatible': 3, 'incompatible': 3, 'unknown': 3,
                           'absent': 3, 'valuesClassified': 9}
    assert result['tables']['product_templates']['compatible'] == 1
    assert result['tables']['product_templates']['incompatible'] == 1
    assert result['snapshotSha256'] == digest and data == before
    assert result['referenceIntegrityVerified'] is False and result['rolloutReady'] is False
    assert PRIVATE not in json.dumps(result)
    assert len(created) == 3 and created == removed
    for identifier in created:
        check = subprocess.run([*DOCKER, 'inspect', '--type', 'container', identifier], capture_output=True)
        assert check.returncode != 0
    report = {
        'status': 'passed', 'actualContainerBootstraps': 3, 'script': pin(raw),
        'runner': pin(Path(__file__).read_bytes()),
        'workerSources': {path: pin(value) for path, value in sources.items()},
        'generationCounts': generations, 'rows': 14, 'incompatible': 4, 'unknown': 3,
        'threeHistoricalShapesClassified': True, 'fullSnapshotAndDigestPreserved': True,
        'temporaryContainersRemovedAndAbsenceConfirmed': True,
        'pythonImage': PYTHON_IMAGE, 'nodeImage': NODE_IMAGE, 'memoryLimitMiB': 384,
        'fixedPublicApiSourceFixtureReadOnly': True, 'localWindowsPipeAdapter': True,
        'productionHostAndImagesTested': False, 'serverAccessed': False,
        'databaseAccessed': False, 'imagePulls': 0, 'network': 'none', 'rolloutReady': False,
    }
    (WORK / 'local-legacy-container-validation.json').write_bytes((json.dumps(report, indent=2) + '\n').encode())
    print(json.dumps(report))


if __name__ == '__main__':
    main()
