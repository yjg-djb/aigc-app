"""Seal only the seven confirmed-work API fixes over the observed live draft runtime."""
import ast
import base64
import copy
import importlib.util
import json
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TOOL_BASE = '9c1a96eb77648bb3deace1240ae53dd9de0e9d0e'
SOURCE = '2973b4a52b3dea32933df93b2e985b5130a0ecee'
BASE_SOURCE = 'c5adc5ad10e8ad91a755fcc2563b615a563183b0'
PARENT_SHA = '010e19b33a50044e70d7716bee59048777e0833b7cc506b594f78c7d9780f801'
PARENT_RUNTIME = ROOT / '.tmp/workspace-drafts-live-20261001/host-runtime'
FILES = (
    'server/api/routes/agent-app-candidate-routes.ts',
    'server/candidates/agent-app-runtime.ts',
    'server/context/agent-app-task.ts',
    'server/orchestration/agent-app-task-service.ts',
    'server/storage/postgres/agent-app-task-repository.ts',
    'server/storage/postgres/confirmed-design-repository.ts',
    'server/storage/postgres/display-try-on-repository.ts',
)
FILE = FILES[0]
LIVE_STATUS = 'workspace-confirmed-live'
BINDINGS = {
    'SOURCE': SOURCE, 'BASE_SOURCE': BASE_SOURCE,
    'BEFORE': '/srv/ido-mobile-candidate-v1/workspace-drafts-20261001-v1',
    'AFTER': '/srv/ido-mobile-candidate-v1/workspace-confirmed-20261001-v1',
    'MANIFEST': 'b4a05739284d8b68bc256b920bbdc7f7d18acd9b4d247a88840915ba1625c47f',
    'TEMPLATE': '5c96c54373e984142a56fce18e820e392911c4ce8bc639a55f03c902d5949bba',
    'IMAGES': {
        'api': 'sha256:24f573800b80451354554a0a07990754b6bc1dc3fbac0572ff4fa094f0e965ce',
        'agent': 'sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c',
    },
    'BUILD_ROOT': '/srv/ido-mobile-candidate-v1/workspace-confirmed-images-20261001-v1',
    'OPERATION': 'workspace-confirmed-switch-20261001-v1',
}


def legacy():
    spec = importlib.util.spec_from_file_location('confirmed_update_assembler', HERE / 'prepare-draft-update.py')
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    # The existing lifecycle is reused byte-for-byte from the delivered tool commit.
    for name in ('prepare-draft-update.py', 'draft-update-template.py'):
        if (HERE / name).read_bytes().replace(b'\r\n', b'\n') != value.blob(TOOL_BASE, 'ops/designer-workspace/' + name):
            raise ValueError('INHERITED_DELIVERY_TOOL_CHANGED')
    return value


def replace_once(source, before, after):
    if source.count(before) != 1:
        raise ValueError('FIXED_TEMPLATE_BINDING_CHANGED')
    return source.replace(before, after)


def template(previous):
    source = previous.blob(TOOL_BASE, 'ops/designer-workspace/draft-update-template.py').decode()
    for name, value in BINDINGS.items():
        # Reparse after each replacement so multiline assignment spans stay accurate.
        parsed = next(n for n in ast.parse(source).body if isinstance(n, ast.Assign)
                      and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name) and n.targets[0].id == name)
        before = ast.get_source_segment(source, parsed)
        expression = 'Path(' + repr(value) + ')' if name == 'BUILD_ROOT' else repr(value)
        source = replace_once(source, before, name + ' = ' + expression)
    source = replace_once(source, "'workspace-drafts-live'", repr(LIVE_STATUS))
    source = replace_once(source, "'workspace-drafts-image-ready-not-deployed'", "'workspace-confirmed-image-ready-not-deployed'")
    source = replace_once(source, "'DRAFT_UPDATE_STOPPED: '", "'CONFIRMED_UPDATE_STOPPED: '")
    compile(source, 'confirmed-update-template', 'exec')
    return source


def load_template():
    previous = legacy()
    return previous.load_template().module(template(previous).encode(), 'confirmed_update')


def assemble():
    previous = legacy()
    prior_raw, prior_parts = previous.assemble(lambda name: previous.blob(TOOL_BASE, name))
    if previous.pin(prior_raw)['sha256'] != PARENT_SHA:
        raise ValueError('PARENT_DELIVERY_CHANGED')
    changed = previous.git('diff', '--name-only', BASE_SOURCE, SOURCE, '--', 'server').decode().splitlines()
    if changed != list(FILES) or previous.git('diff', '--name-only', BASE_SOURCE, SOURCE,
                                              '--', 'package.json', 'pnpm-lock.yaml').strip():
        raise ValueError('SEVEN_API_FILES_REQUIRED')
    update = load_template()
    inventory = copy.deepcopy(json.loads(prior_parts['build/api/designer-flow-source.json']))
    if inventory['sourceCommit'] != BASE_SOURCE:
        raise ValueError('PARENT_SOURCE_CHANGED')
    files = {}
    for name in FILES:
        raw = previous.blob(SOURCE, name)
        files['api/' + name] = raw
        inventory['patches'][name] = previous.pin(raw)
    inventory['sourceCommit'] = SOURCE
    tag = 'ido-workspace-api-base:' + SOURCE[:12]
    dockerfile = f'FROM {tag}\nUSER root\n' + ''.join(
        f'COPY --chown=1000:1000 {name} /app/{name}\n' for name in FILES)
    dockerfile += ('COPY --chown=1000:1000 designer-flow-source.json /app/designer-flow-source.json\n'
        'USER 1000:1000\nRUN node /app/verify-api.mjs\n'
        + f'LABEL io.ido.designer-flow.source="{SOURCE}" io.ido.workspace.source="{SOURCE}" '
        + f'io.ido.workspace.parent="{update.IMAGES["api"]}"\n')
    files.update({'api/designer-flow-source.json': update.canonical(inventory), 'api/Dockerfile': dockerfile.encode()})
    files['delivery.json'] = update.canonical({'format': 'ido-workspace-image-inputs-v1',
        'roles': {'api': {'parentImage': update.IMAGES['api'], 'baselineCommit': BASE_SOURCE,
            'sourceCommit': SOURCE, 'baseTag': tag, 'productionChanges': len(FILES)}},
        'files': {name: previous.pin(content) for name, content in files.items()},
        'databaseWrites': 0, 'mobileBuilds': 0, 'paidCalls': 0, 'runtimeSwitched': False})
    parts = {name: raw for name, raw in prior_parts.items() if not name.startswith('build/')}
    parts.update({'build/' + name: raw for name, raw in files.items()})
    source = template(previous)
    sealed = {name: {'sha256': previous.pin(raw)['sha256'], 'data': base64.b64encode(zlib.compress(raw, 9)).decode()}
              for name, raw in sorted(parts.items())}
    source = replace_once(source, 'PARTS = None', 'PARTS = ' + repr(sealed))
    source = replace_once(source, 'DELIVERY_SHA = None', 'DELIVERY_SHA = ' + repr(previous.pin(files['delivery.json'])['sha256']))
    compile(source, 'ido-workspace-confirmed-update-20261001.py', 'exec')
    return source.encode(), parts


def main():
    previous = legacy()
    if previous.git('diff', '--name-only', 'HEAD').strip():
        raise ValueError('COMMIT_DELIVERY_TOOLS_FIRST')
    commit = previous.git('rev-parse', 'HEAD').decode().strip()
    if previous.blob(commit, 'ops/designer-workspace/prepare-confirmed-update.py') != Path(__file__).read_bytes().replace(b'\r\n', b'\n'):
        raise ValueError('COMMITTED_ASSEMBLER_REQUIRED')
    raw, parts = assemble()
    folder = ROOT / '.tmp' / ('workspace-confirmed-delivery-' + commit[:12])
    folder.mkdir()
    path = folder / 'ido-workspace-confirmed-update-20261001.py'
    path.write_bytes(raw)
    update = load_template()
    record = {'status': 'sealed-confirmed-update-ready-not-executed', 'toolCommit': commit,
        'sourceCommit': SOURCE, 'includedFixes': ['a831a1f4c74e00d4a0ec61410fa5ba1bd850bcbb', SOURCE],
        'path': str(path), **previous.pin(raw), 'parts': {name: previous.pin(content) for name, content in sorted(parts.items())},
        'baseImages': update.IMAGES, 'beforeRuntime': update.BEFORE, 'beforeManifest': update.MANIFEST,
        'beforeTemplate': update.TEMPLATE, 'afterRuntime': update.AFTER, 'databaseBackup': True,
        'schemaChanged': False, 'updatedRoles': ['api'], 'newApiImage': None,
        'mobileBuilds': 0, 'paidCalls': 0, 'remoteApplied': False}
    (folder / 'delivery.json').write_bytes(update.canonical(record))
    print(json.dumps({key: value for key, value in record.items() if key != 'parts'}))


if __name__ == '__main__':
    main()
