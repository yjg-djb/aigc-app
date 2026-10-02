"""Create a reproducible saved-work server delivery; no execution or mobile build."""
import ast
import base64
import copy
import importlib.util
import json
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCE = 'e382c2f7df88f05ac2df09741f7b5e6f9d98eccb'
TOOLS = 'fb9ef8217c375ae1112ae5fcd62bed87c4e009e7'
BASE_SOURCE = 'b01fd674f8d74110cd941208b6fc8c4076d0e35f'
PARENT_SHA = '6228d21e174448f80e4ca464ff6d787c02dfe0c17988d024275aa07acb3c9c14'
VERIFIER = ROOT / '.tmp/draft-race-api-source-rehearsal-20261002/verify-api.mjs'
VERIFIER_SHA = 'b7a6122f212da47747472a5b3e0b93ef2467cb1608d8b26ebb5768c562f28284'
BINDINGS = {
    'SOURCE': SOURCE, 'BASE_SOURCE': BASE_SOURCE,
    'BEFORE': '/srv/ido-mobile-candidate-v1/workspace-draft-race-20261002-v1',
    'AFTER': '/srv/ido-mobile-candidate-v1/saved-work-20261002-v1',
    'MANIFEST': '782cc7b5a193b784a136979fd6ea88dde3dea621067115a6234e2ecb7b5dc650',
    'TEMPLATE': 'b48e3a9a2f50cd78f89f1dfc6bbf03b3a2fe90378453a6149e3cdf92eb5efa39',
    'IMAGES': {
        'api': 'sha256:ab7572bc75d3a87b5b67c251e0527c66b8807010b30e216bd492e960906ce9da',
        'agent': 'sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c'},
    'BUILD_ROOT': '/srv/ido-mobile-candidate-v1/saved-work-images-20261002-v1',
    'OPERATION': 'saved-work-switch-20261002-v1',
}
OWN = ('prepare-saved-work-delivery.py', 'saved-work-delivery.py',
       'saved-work-delivery-template.py', 'test_saved_work_delivery.py', 'test_saved_work_delivery_image.py')


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def assemble():
    parent = load('prepare-draft-race-update.py')
    template_parent, previous = parent.legacy()
    prior_raw, _, prior_parts = parent.assemble()
    if previous.pin(prior_raw)['sha256'] != PARENT_SHA:
        raise ValueError('SAVED_WORK_PARENT_DELIVERY_CHANGED')
    adapter_raw = previous.blob(TOOLS, 'ops/designer-workspace/saved-work-rollout.py')
    adapter = previous.load_template().module(adapter_raw, 'saved_pins')
    files = {}
    for name, expected in adapter.PINS.items():
        raw = previous.blob(SOURCE, name)
        if previous.pin(raw) != expected:
            raise ValueError('SAVED_WORK_SOURCE_PIN')
        files['api/' + name] = raw
    expected_server = sorted(n for n in adapter.PINS if n.startswith('server/'))
    changed = previous.git('diff', '--name-only', BASE_SOURCE, SOURCE, '--', 'server').decode().splitlines()
    if changed != expected_server or previous.git('diff', '--name-only', BASE_SOURCE, SOURCE,
                                                '--', 'package.json', 'pnpm-lock.yaml').strip():
        raise ValueError('SAVED_WORK_PRODUCTION_SCOPE')
    inventory = copy.deepcopy(json.loads(prior_parts['build/api/designer-flow-source.json']))
    if inventory['sourceCommit'] != BASE_SOURCE:
        raise ValueError('SAVED_WORK_PARENT_SOURCE')
    inventory['patches'].update({n: pin for n, pin in adapter.PINS.items() if n.startswith('server/')})
    inventory['sourceCommit'] = SOURCE
    source = prior_parts['update.py'].decode()
    for name, value in BINDINGS.items():
        node = next(n for n in ast.parse(source).body if isinstance(n, ast.Assign)
                    and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name) and n.targets[0].id == name)
        expression = 'Path(' + repr(value) + ')' if name == 'BUILD_ROOT' else repr(value)
        source = template_parent.replace_once(source, ast.get_source_segment(source, node), name + ' = ' + expression)
    update = previous.load_template().module(source.encode(), 'saved_update')
    verifier = VERIFIER.read_bytes()
    if previous.pin(verifier)['sha256'] != VERIFIER_SHA:
        raise ValueError('SAVED_WORK_PARENT_VERIFIER')
    extra = """
const savedOperatorPath = join(root, 'ops/designer-workspace/saved-work-schema-operation.mjs');
for (let p = savedOperatorPath;; p = dirname(p)) {
  requireValue(!lstatSync(p).isSymbolicLink(), 'SAVED_WORK_OPERATOR_LINK');
  if (p === dirname(p)) break;
}
const savedOperator = readFileSync(savedOperatorPath);
requireValue(lstatSync(savedOperatorPath).isFile() && savedOperator.length === __BYTES__
  && createHash('sha256').update(savedOperator).digest('hex') === '__SHA__', 'SAVED_WORK_OPERATOR_BYTES');
const saved = await import('./server/storage/postgres/saved-work-retention-schema.ts');
requireValue(found.size === 523 && patch.sourceCommit === '__SOURCE__'
  && saved.savedWorkRetentionChecksum === '__SCHEMA__'
  && ['savedWorkReadTable','installSavedWorkRetentionSchema','verifySavedWorkRetentionSchema']
    .every(name => typeof saved[name] === 'function'), 'SAVED_WORK_SCHEMA_IMPORT');
""".replace('__BYTES__', str(adapter.PINS['ops/designer-workspace/saved-work-schema-operation.mjs']['bytes'])) \
   .replace('__SHA__', adapter.PINS['ops/designer-workspace/saved-work-schema-operation.mjs']['sha256']) \
   .replace('__SOURCE__', SOURCE).replace('__SCHEMA__', adapter.SCHEMA)
    replace = template_parent.replace_once
    text = replace(verifier.decode(), "import { join } from 'node:path';", "import { join, dirname } from 'node:path';")
    text = replace(text, 'console.log(JSON.stringify(', extra + '\nconsole.log(JSON.stringify(')
    text = replace(text, 'files: found.size,', 'files: found.size, savedWorkSchemaChecksum: saved.savedWorkRetentionChecksum, savedWorkOperatorVerified: true,')
    files['api/verify-api.mjs'] = text.encode()
    files['api/designer-flow-source.json'] = update.canonical(inventory)
    tag = 'ido-workspace-api-base:' + SOURCE[:12]
    copied = sorted(n.removeprefix('api/') for n in files)
    dockerfile = f'FROM {tag}\nUSER root\n' + ''.join(f'COPY --chown=1000:1000 {n} /app/{n}\n' for n in copied)
    dockerfile += ('USER 1000:1000\nRUN node /app/verify-api.mjs\n'
        + f'LABEL io.ido.designer-flow.source="{SOURCE}" io.ido.workspace.source="{SOURCE}" '
        + f'io.ido.workspace.parent="{update.IMAGES["api"]}"\n')
    files['api/Dockerfile'] = dockerfile.encode()
    files['delivery.json'] = update.canonical({'format': 'ido-workspace-image-inputs-v1',
        'roles': {'api': {'parentImage': update.IMAGES['api'], 'baselineCommit': BASE_SOURCE,
            'sourceCommit': SOURCE, 'baseTag': tag, 'productionChanges': len(adapter.PINS)}},
        'files': {n: previous.pin(raw) for n, raw in sorted(files.items())},
        'databaseWrites': 0, 'mobileBuilds': 0, 'paidCalls': 0, 'runtimeSwitched': False})
    node = next(n for n in ast.parse(source).body if isinstance(n, ast.Assign)
                and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'DELIVERY_SHA')
    source = replace(source, ast.get_source_segment(source, node),
                     'DELIVERY_SHA = ' + repr(previous.pin(files['delivery.json'])['sha256']))
    parts = {n: raw for n, raw in prior_parts.items() if not n.startswith('build/')}
    parts.update({'update.py': source.encode(), 'saved-work-rollout.py': adapter_raw,
        'saved-work-maintenance.py': previous.blob(TOOLS, 'ops/designer-workspace/saved-work-maintenance.py'),
        'saved-work-delivery.py': (HERE / 'saved-work-delivery.py').read_bytes().replace(b'\r\n', b'\n'),
        **{'build/' + n: raw for n, raw in files.items()}})
    template = (HERE / 'saved-work-delivery-template.py').read_text(encoding='utf-8-sig')
    rows = ['SEALED = {']
    for name, raw in sorted(parts.items()):
        data = base64.b64encode(zlib.compress(raw, 9)).decode()
        rows.append(f"    {name!r}: {{'sha256': {previous.pin(raw)['sha256']!r}, 'data': (")
        rows.extend('        ' + repr(data[i:i + 120]) for i in range(0, len(data), 120))
        rows.append('    )},')
    rows.append('}')
    raw = replace(template, 'SEALED = None', '\n'.join(rows)).encode()
    compile(raw, 'sealed-saved-work-preparation', 'exec')
    return raw, parts


def main():
    previous = load('prepare-draft-race-update.py').legacy()[1]
    if previous.git('diff', '--name-only', 'HEAD').strip():
        raise ValueError('COMMIT_DELIVERY_TOOLS_FIRST')
    commit = previous.git('rev-parse', 'HEAD').decode().strip()
    for name in OWN:
        if previous.blob(commit, 'ops/designer-workspace/' + name) != (HERE / name).read_bytes().replace(b'\r\n', b'\n'):
            raise ValueError('COMMITTED_DELIVERY_REQUIRED')
    raw, parts = assemble()
    folder = ROOT / '.tmp' / ('saved-work-delivery-' + commit[:12])
    folder.mkdir()
    script = folder / 'ido-saved-work-prepare-20261002.py'
    script.write_bytes(raw)
    record = {'status': 'saved-work-delivery-sealed-not-executed', 'toolCommit': commit,
        'businessSourceCommit': SOURCE, 'rolloutSourceCommit': TOOLS,
        'script': {'path': str(script), **previous.pin(raw)},
        'parts': {n: previous.pin(v) for n, v in sorted(parts.items())}, 'bindings': BINDINGS,
        'serverSourceFiles': 523, 'activationEnabled': False, 'storageAuditReceived': False,
        'apiImage': None, 'serverImageBuilds': 0, 'remoteApplied': False,
        'historicalImagesRecovered': 0, 'mobileBuilds': 0, 'paidCalls': 0}
    (folder / 'delivery.json').write_bytes(json.dumps(record, sort_keys=True).encode())
    print(json.dumps({k: v for k, v in record.items() if k != 'parts'}))


if __name__ == '__main__':
    main()
