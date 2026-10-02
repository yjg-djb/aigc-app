"""Seal the draft-race fix over the observed confirmed API; no mobile build."""
import ast
import base64
import copy
import importlib.util
import json
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TOOL_BASE = '1a485f6af0d436fb56c38959b6665e2857ad1433'
TRUST_BASE = '2c7a3babbe1efbd7248d9431b83cae04839f484a'
GUARD_BASE = '9e816a16f1b084efd7679dd3e1715705a21e3f33'
SOURCE = 'b01fd674f8d74110cd941208b6fc8c4076d0e35f'
BASE_SOURCE = '2973b4a52b3dea32933df93b2e985b5130a0ecee'
FILE = 'server/storage/postgres/designer-workspace-repository.ts'
PARENT_SHA = '1e5aebd2aa5ff5b9739c047cdf2c04dfdc3245b0eddb0081c1ca06120b92dc93'
COMMON = ROOT / '.tmp/business-release/designer-runtime-20260922-v6/operations/deployment-common.py'
COMMON_SHA = '087c757c62e93992b041b44af16ebe4730d073e9900d6f4d0dd48fb1972c7e07'
BINDINGS = {
    'SOURCE': SOURCE, 'BASE_SOURCE': BASE_SOURCE,
    'BEFORE': '/srv/ido-mobile-candidate-v1/workspace-confirmed-20261001-v1',
    'AFTER': '/srv/ido-mobile-candidate-v1/workspace-draft-race-20261002-v1',
    'MANIFEST': '25e427d8da9455d28bb58ceb017d1886a2a8be39edd9f1afbaf52dd90c7b3cdb',
    'TEMPLATE': '1abd3abf70331dbdb338d020a56474e9fa48decb264b223592ad0c4c59bf5946',
    'IMAGES': {
        'api': 'sha256:2479ad753d5d2b08b59fe4923f5414d6465d77e6d41a1ad5f03b38cf49231d40',
        'agent': 'sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c',
    },
    'BUILD_ROOT': '/srv/ido-mobile-candidate-v1/workspace-draft-race-images-20261002-v1',
    'OPERATION': 'workspace-draft-race-switch-20261002-v1',
}


def legacy():
    spec = importlib.util.spec_from_file_location('race_parent', HERE / 'prepare-confirmed-update.py')
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    previous = value.legacy()
    if (HERE / 'prepare-confirmed-update.py').read_bytes().replace(b'\r\n', b'\n') != previous.blob(TOOL_BASE, 'ops/designer-workspace/prepare-confirmed-update.py'):
        raise ValueError('PARENT_ASSEMBLER_CHANGED')
    return value, previous


def assemble():
    parent, previous = legacy()
    prior_raw, prior_parts = parent.assemble()
    if previous.pin(prior_raw)['sha256'] != PARENT_SHA:
        raise ValueError('PARENT_DELIVERY_CHANGED')
    changed = previous.git('diff', '--name-only', BASE_SOURCE, SOURCE, '--', 'server').decode().splitlines()
    if changed != [FILE] or previous.git('diff', '--name-only', BASE_SOURCE, SOURCE, '--', 'package.json', 'pnpm-lock.yaml').strip():
        raise ValueError('ONE_API_FILE_REQUIRED')
    source = parent.template(previous)
    for name, value in BINDINGS.items():
        node = next(n for n in ast.parse(source).body if isinstance(n, ast.Assign)
                    and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name) and n.targets[0].id == name)
        expression = 'Path(' + repr(value) + ')' if name == 'BUILD_ROOT' else repr(value)
        source = parent.replace_once(source, ast.get_source_segment(source, node), name + ' = ' + expression)
    update = previous.load_template().module(source.encode(), 'race_bound_update')
    inventory = copy.deepcopy(json.loads(prior_parts['build/api/designer-flow-source.json']))
    if inventory['sourceCommit'] != BASE_SOURCE:
        raise ValueError('PARENT_SOURCE_CHANGED')
    raw = previous.blob(SOURCE, FILE)
    inventory['patches'][FILE] = previous.pin(raw)
    inventory['sourceCommit'] = SOURCE
    tag = 'ido-workspace-api-base:' + SOURCE[:12]
    dockerfile = (f'FROM {tag}\nUSER root\nCOPY --chown=1000:1000 {FILE} /app/{FILE}\n'
        'COPY --chown=1000:1000 designer-flow-source.json /app/designer-flow-source.json\n'
        'USER 1000:1000\nRUN node /app/verify-api.mjs\n'
        + f'LABEL io.ido.designer-flow.source="{SOURCE}" io.ido.workspace.source="{SOURCE}" '
        + f'io.ido.workspace.parent="{update.IMAGES["api"]}"\n')
    files = {'api/' + FILE: raw, 'api/designer-flow-source.json': update.canonical(inventory),
             'api/Dockerfile': dockerfile.encode()}
    files['delivery.json'] = update.canonical({'format': 'ido-workspace-image-inputs-v1',
        'roles': {'api': {'parentImage': update.IMAGES['api'], 'baselineCommit': BASE_SOURCE,
            'sourceCommit': SOURCE, 'baseTag': tag, 'productionChanges': 1}},
        'files': {name: previous.pin(content) for name, content in files.items()},
        'databaseWrites': 0, 'mobileBuilds': 0, 'paidCalls': 0, 'runtimeSwitched': False})
    source = parent.replace_once(source, 'DELIVERY_SHA = None', 'DELIVERY_SHA = ' + repr(previous.pin(files['delivery.json'])['sha256']))
    parts = {name: raw for name, raw in prior_parts.items() if not name.startswith('build/')}
    common = COMMON.read_bytes()
    if previous.pin(common)['sha256'] != COMMON_SHA:
        raise ValueError('COMMON_SOURCE_CHANGED')
    parts.update({'update.py': source.encode(), 'common.py': common,
        'trust.py': previous.blob(TRUST_BASE, 'ops/designer-workspace/confirmed-resume-template.py'),
        'runtime/rollout-switch.py': previous.blob(GUARD_BASE, 'ops/designer-workspace/rollout-switch.py'),
        **{'build/' + name: raw for name, raw in files.items()}})
    source = (HERE / 'draft-race-update-template.py').read_bytes().decode('utf-8-sig').replace('\r\n', '\n')
    sealed = {name: {'sha256': previous.pin(raw)['sha256'], 'data': base64.b64encode(zlib.compress(raw, 9)).decode()}
              for name, raw in sorted(parts.items())}
    rows = ['SEALED = {']
    for name, item in sealed.items():
        rows.append(f"    {name!r}: {{'sha256': {item['sha256']!r}, 'data': (")
        rows.extend('        ' + repr(item['data'][i:i + 120]) for i in range(0, len(item['data']), 120))
        rows.append('    )},')
    rows.append('}')
    raw = parent.replace_once(source, 'SEALED = None', '\n'.join(rows)).encode()
    compile(raw, 'sealed-draft-race-update', 'exec')
    command = b"sudo -n python3 -I -B - <<'IDO_DRAFT_RACE_UPDATE'\n" + raw + b'IDO_DRAFT_RACE_UPDATE\n'
    return raw, command, parts


def main():
    _, previous = legacy()
    if previous.git('diff', '--name-only', 'HEAD').strip():
        raise ValueError('COMMIT_DELIVERY_TOOLS_FIRST')
    commit = previous.git('rev-parse', 'HEAD').decode().strip()
    for name in ('prepare-draft-race-update.py', 'draft-race-update-template.py', 'test_draft_race_update.py'):
        if previous.blob(commit, 'ops/designer-workspace/' + name) != (HERE / name).read_bytes().replace(b'\r\n', b'\n'):
            raise ValueError('COMMITTED_DELIVERY_REQUIRED')
    raw, command, parts = assemble()
    folder = ROOT / '.tmp' / ('workspace-draft-race-delivery-' + commit[:12])
    folder.mkdir()
    script = folder / 'ido-workspace-draft-race-update-20261002.py'
    script.write_bytes(raw)
    (folder / 'RUN-DRAFT-RACE-UPDATE.txt').write_bytes(command)
    record = {'status': 'sealed-draft-race-update-ready-not-executed', 'toolCommit': commit,
        'sourceCommit': SOURCE, 'path': str(script), **previous.pin(raw), 'command': previous.pin(command),
        'parts': {name: previous.pin(data) for name, data in sorted(parts.items())}, 'bindings': BINDINGS,
        'databaseBackup': True, 'schemaChanged': False, 'updatedRoles': ['api'],
        'newApiImage': None, 'mobileBuilds': 0, 'paidCalls': 0, 'remoteApplied': False}
    (folder / 'delivery.json').write_bytes(json.dumps(record, sort_keys=True).encode())
    print(json.dumps({k: v for k, v in record.items() if k != 'parts'}))


if __name__ == '__main__':
    main()
