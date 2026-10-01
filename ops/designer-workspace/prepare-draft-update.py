"""Seal the fixed API draft fixes with the existing build and rollout lifecycle."""
import base64
import copy
import hashlib
import importlib.util
import json
import subprocess
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
PARENT_INPUT = ROOT / '.tmp/workspace-images-07e0ea6fc57d/source'
PARENT_DELIVERY = 'aeb0a9c5595b398bfedb7c0fb9eceacbbd512947c3b24b2cbeb83357ab013b57'
FILE = 'server/storage/postgres/designer-workspace-repository.ts'


def load_template():
    spec = importlib.util.spec_from_file_location('draft_update', HERE / 'draft-update-template.py')
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def git(*args):
    return subprocess.run(['git', *args], cwd=ROOT, check=True, capture_output=True).stdout


def blob(commit, name):
    entry = git('ls-tree', '-z', commit, '--', name)
    if not entry.startswith(b'100644 blob ') or entry.count(b'\0') != 1:
        raise ValueError('SOURCE_MODE_REQUIRED')
    return git('show', commit + ':' + name)


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def assemble(read_tool):
    update = load_template()
    changed = git('diff', '--name-only', update.BASE_SOURCE, update.SOURCE, '--', 'server').decode().splitlines()
    if changed != [FILE] or git('diff', '--name-only', update.BASE_SOURCE, update.SOURCE, '--', 'package.json', 'pnpm-lock.yaml').strip():
        raise ValueError('SINGLE_API_SOURCE_CHANGE_REQUIRED')
    raw = (PARENT_INPUT / 'delivery.json').read_bytes()
    if pin(raw)['sha256'] != PARENT_DELIVERY:
        raise ValueError('PARENT_DELIVERY_CHANGED')
    delivery = json.loads(raw)
    raw = (PARENT_INPUT / 'api/designer-flow-source.json').read_bytes()
    if pin(raw) != delivery['files']['api/designer-flow-source.json']:
        raise ValueError('PARENT_INVENTORY_CHANGED')
    inventory = copy.deepcopy(json.loads(raw))
    if inventory['sourceCommit'] != update.BASE_SOURCE:
        raise ValueError('PARENT_SOURCE_CHANGED')
    production = blob(update.SOURCE, FILE)
    inventory['sourceCommit'] = update.SOURCE
    inventory['patches'][FILE] = pin(production)
    tag = 'ido-workspace-api-base:' + update.SOURCE[:12]
    dockerfile = (f'FROM {tag}\nUSER root\n'
        + f'COPY --chown=1000:1000 {FILE} /app/{FILE}\n'
        + 'COPY --chown=1000:1000 designer-flow-source.json /app/designer-flow-source.json\n'
        + 'USER 1000:1000\nRUN node /app/verify-api.mjs\n'
        + f'LABEL io.ido.designer-flow.source="{update.SOURCE}" io.ido.workspace.source="{update.SOURCE}" '
        + f'io.ido.workspace.parent="{update.IMAGES["api"]}"\n').encode()
    files = {'api/' + FILE: production, 'api/designer-flow-source.json': update.canonical(inventory), 'api/Dockerfile': dockerfile}
    files['delivery.json'] = update.canonical({'format': 'ido-workspace-image-inputs-v1',
        'roles': {'api': {'parentImage': update.IMAGES['api'], 'baselineCommit': update.BASE_SOURCE,
            'sourceCommit': update.SOURCE, 'baseTag': tag, 'productionChanges': 1}},
        'files': {name: pin(content) for name, content in files.items()},
        'databaseWrites': 0, 'mobileBuilds': 0, 'paidCalls': 0, 'runtimeSwitched': False})
    parts = {'build/' + name: content for name, content in files.items()}
    mapping = {'control.py': 'ops/designer-workspace/rollout-control-template.py',
        'offline-build.py': 'ops/designer-workspace/offline-build.py'}
    mapping.update({'runtime/' + name: 'ops/designer-workspace/' + name for name in
                    ('derive-runtime.py', 'rollout-switch.py', 'rollout-database.py')})
    mapping.update({'runtime/legacy-flow.py': 'ops/designer-flow/rollout-switch.py',
        'runtime/legacy-database.py': 'ops/designer-flow/rollout-database.py',
        'runtime/stage-support.py': 'ops/display-repair/stage.py',
        'runtime/operations-support.py': 'ops/display-repair/switch.py'})
    parts.update({name: read_tool(path) for name, path in mapping.items()})
    parts['runtime/schema.sql'] = update.NO_DDL
    source = read_tool('ops/designer-workspace/draft-update-template.py').decode()
    if source.count('PARTS = None') != 1 or source.count('DELIVERY_SHA = None') != 1:
        raise ValueError('TEMPLATE_SEAL_REQUIRED')
    sealed = {name: {'sha256': pin(content)['sha256'], 'data': base64.b64encode(zlib.compress(content, 9)).decode()}
              for name, content in sorted(parts.items())}
    source = source.replace('PARTS = None', 'PARTS = ' + repr(sealed))
    source = source.replace('DELIVERY_SHA = None', 'DELIVERY_SHA = ' + repr(pin(files['delivery.json'])['sha256']))
    compile(source, 'ido-workspace-drafts-update-20261001.py', 'exec')
    return source.encode(), parts


def main():
    if git('diff', '--name-only', 'HEAD').strip():
        raise ValueError('COMMIT_DELIVERY_TOOLS_FIRST')
    commit = git('rev-parse', 'HEAD').decode().strip()
    raw, parts = assemble(lambda name: blob(commit, name))
    folder = ROOT / '.tmp' / ('workspace-drafts-delivery-' + commit[:12])
    folder.mkdir()
    path = folder / 'ido-workspace-drafts-update-20261001.py'
    path.write_bytes(raw)
    update = load_template()
    record = {'status': 'sealed-draft-update-ready-not-executed', 'toolCommit': commit,
        'sourceCommit': update.SOURCE, 'includedFixes': ['51cd4dd60279cb1cf8c876d141f3bd5dfb8f664d', update.SOURCE],
        'path': str(path), **pin(raw), 'parts': {name: pin(content) for name, content in sorted(parts.items())},
        'baseImages': update.IMAGES, 'beforeRuntime': update.BEFORE, 'beforeManifest': update.MANIFEST,
        'beforeTemplate': update.TEMPLATE, 'afterRuntime': update.AFTER, 'databaseBackup': True,
        'schemaChanged': False, 'updatedRoles': ['api'], 'newApiImage': None,
        'mobileBuilds': 0, 'paidCalls': 0, 'remoteApplied': False}
    (folder / 'delivery.json').write_bytes(update.canonical(record))
    print(json.dumps(record))


if __name__ == '__main__':
    main()
