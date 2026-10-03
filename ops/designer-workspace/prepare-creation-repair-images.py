"""Seal a no-schema API/Agent successor to the already active restriction runtime."""
import base64
import copy
import hashlib
import importlib.util
import json
import re
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BASE = '5ca861241885e376ac192a7c23bd1f51d44963b3'
SOURCE = '277bd84b02adfa2719cbadf9a448665c9f24b8bd'
PARENT_TOOLS = 'b5e9a37a2c9f89b913b48d77324e4027d68c8aea'
API_FILES = (
    'server/api/contracts.ts', 'server/api/routes/content-community-routes.ts',
    'server/context/content-community.ts', 'server/context/public-content-entity.ts',
    'server/engines/designer-guide-prompt.ts',
    'server/orchestration/content-community-service.ts',
    'server/storage/postgres/content-community-repository.ts',
    'server/storage/postgres/public-content-entity-repository.ts',
)
AGENT_FILES = (
    'app/agents/image.py', 'app/agents/image_refinement.py',
    'app/models/gateway.py', 'app/models/providers/app_image.py',
    'app/skills/image_generation.py', 'app/skills/source_composition.py',
)
OWN = ('prepare-creation-repair-images.py', 'creation-repair-images-template.py',
       'verify-creation-repair-agent.py', 'test_creation_repair_agent_verifier.py',
       'test_creation_repair_images_template.py', 'test_creation_repair_prepare.py',
       'rehearse-creation-repair-images.py')


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def replace_once(text, before, after):
    if text.count(before) != 1:
        raise ValueError('VERIFIER_INSERTION_CHANGED')
    return text.replace(before, after)


def delta(previous, prefix, expected):
    rows = previous.git('diff', '--name-status', '--no-renames', BASE, SOURCE, '--', prefix).decode().splitlines()
    if any(row.split('\t')[0] not in ('A', 'M') for row in rows):
        raise ValueError('SOURCE_CHANGE_KIND')
    if [row.split('\t')[1] for row in rows] != list(expected):
        raise ValueError('SOURCE_CHANGE_SCOPE')
    return sum(row.startswith('A\t') for row in rows)


def assemble():
    if not re.fullmatch('[a-f0-9]{40}', SOURCE):
        raise ValueError('BUSINESS_COMMIT_REQUIRED')
    previous = load('prepare-delivery.py')
    ancestor = load('prepare-restriction-images.py')
    for name in ('prepare-restriction-images.py', 'restriction-images-template.py',
                 'verify-restriction-api.mjs', 'verify-restriction-agent.py'):
        if previous.blob(PARENT_TOOLS, 'ops/designer-workspace/' + name) != (HERE / name).read_bytes().replace(b'\r\n', b'\n'):
            raise ValueError('PARENT_TOOL_CHANGED')
    _, inherited = ancestor.assemble()
    additions = {
        'api': delta(previous, 'server', API_FILES),
        'agent': delta(previous, 'ido-ai-engine/backend/app',
                       ['ido-ai-engine/backend/' + name for name in AGENT_FILES]),
    }
    unchanged = ('package.json', 'pnpm-lock.yaml', 'ido-ai-engine/backend/pyproject.toml',
                 'ido-ai-engine/backend/uv.lock', 'ido-ai-engine/backend/requirements.txt',
                 'server/storage/postgres/agent-output-review.sql',
                 'server/storage/postgres/designer-workspace-schema.ts',
                 'server/storage/postgres/designer-generation-schema.ts',
                 'server/storage/postgres/saved-work-retention-schema.ts')
    if previous.git('diff', '--name-only', BASE, SOURCE, '--', *unchanged).strip():
        raise ValueError('DEPENDENCY_OR_SCHEMA_CHANGED')
    config = copy.deepcopy(json.loads(inherited['config.json']))
    config.update(sourceCommit=SOURCE,
                  runtimeRoot='/srv/ido-mobile-candidate-v1/restriction-20261003-v1',
                  runtimeManifest='aebfffd38ce2cfc9aa8605f7d8691b99657fbabab1a2b3a855d3807ae591c8b9',
                  buildRoot='/srv/ido-mobile-candidate-v1/creation-repair-images-20261004-v1')
    parents = {'api': 'sha256:bedddee8eaeebc29679637c8c10bba99d122f7976b1d94105531f336291b7085',
               'agent': 'sha256:5cfda3f9908f6cae1206e21b7af1fa556091fab51be692ef8957588cb09d5304'}
    files = {name.removeprefix('build/'): raw for name, raw in inherited.items()
             if name.startswith('build/') and name != 'build/delivery.json'}
    roles = {}
    for role, names in (('api', API_FILES), ('agent', AGENT_FILES)):
        old_entry = config['roles'][role]
        count = old_entry['newFiles']
        config['roles'][role] = {'parentImage': parents[role], 'baselineCommit': BASE,
                                    'parentFiles': count, 'newFiles': count + additions[role]}
        manifest = json.loads(files[role + '/designer-flow-source.json'])
        if manifest['sourceCommit'] != BASE:
            raise ValueError('PARENT_SOURCE_CHANGED')
        for name in names:
            raw = previous.blob(SOURCE, ('' if role == 'api' else 'ido-ai-engine/backend/') + name)
            files[role + '/' + name] = raw
            manifest['patches'][name] = pin(raw)
        manifest['sourceCommit'] = SOURCE
        files[role + '/designer-flow-source.json'] = canonical(manifest)
        roles[role] = {'parentImage': parents[role], 'baselineCommit': BASE, 'sourceCommit': SOURCE,
                           'baseTag': 'ido-workspace-' + role + '-base:' + SOURCE[:12],
                           'productionChanges': len(names)}
    api = files['api/verify-api.mjs'].decode()
    api = replace_once(api, BASE, SOURCE)
    api = replace_once(api, 'found.size === 527', 'found.size === ' + str(config['roles']['api']['newFiles']))
    files['api/verify-api.mjs'] = api.encode()

    old_helper = files.pop('agent/verify-restriction-agent.py')
    new_helper = (HERE / 'verify-creation-repair-agent.py').read_bytes().replace(b'\r\n', b'\n')
    files['agent/verify-creation-repair-agent.py'] = new_helper
    agent = files['agent/verify-agent.py'].decode()
    agent = replace_once(agent, "'verify-restriction-agent.py': " + repr(pin(old_helper)),
                         "'verify-creation-repair-agent.py': " + repr(pin(new_helper)))
    agent = replace_once(agent, "count != 148 or patch['sourceCommit'] != '" + BASE + "'",
                         "count != " + str(config['roles']['agent']['newFiles']) + " or patch['sourceCommit'] != '" + SOURCE + "'")
    agent = replace_once(agent,
        "runpy.run_path(str(root / 'verify-restriction-agent.py'))['verify'](root)",
        "runpy.run_path(str(root / 'verify-creation-repair-agent.py'))['verify'](root, source_commit='" + SOURCE + "')")
    files['agent/verify-agent.py'] = agent.encode()
    for role in roles:
        copied = sorted(name.removeprefix(role + '/') for name in files
                        if name.startswith(role + '/') and name != role + '/Dockerfile')
        command = 'node /app/verify-api.mjs' if role == 'api' else 'python -B /app/verify-agent.py'
        files[role + '/Dockerfile'] = (f"FROM {roles[role]['baseTag']}\nUSER root\n"
            + ''.join(f'COPY --chown=1000:1000 {name} /app/{name}\n' for name in copied)
            + f'USER 1000:1000\nRUN {command}\n'
            + f'LABEL io.ido.designer-flow.source="{SOURCE}" io.ido.workspace.source="{SOURCE}" '
            + f'io.ido.workspace.parent="{parents[role]}"\n').encode()
    files['delivery.json'] = canonical({'format': 'ido-workspace-image-inputs-v1', 'roles': roles,
        'files': {name: pin(raw) for name, raw in sorted(files.items())},
        'databaseWrites': 0, 'paidCalls': 0, 'mobileBuilds': 0, 'runtimeSwitched': False})
    config['deliverySha256'] = pin(files['delivery.json'])['sha256']
    parts = {'config.json': canonical(config),
             'offline-build.py': inherited['offline-build.py'],
             'stage-support.py': inherited['stage-support.py'],
             **{'build/' + name: raw for name, raw in files.items()}}
    rows = ['SEALED = {']
    for name, raw in sorted(parts.items()):
        data = base64.b64encode(zlib.compress(raw, 9)).decode()
        rows.append(f"    {name!r}: {{'bytes': {len(raw)}, 'sha256': {pin(raw)['sha256']!r}, 'data': (")
        rows.extend('        ' + repr(data[i:i+120]) for i in range(0, len(data), 120))
        rows.append('    )},')
    rows.append('}')
    template = (HERE / 'creation-repair-images-template.py').read_text(encoding='utf-8-sig')
    raw = replace_once(template, 'SEALED = None', '\n'.join(rows)).encode()
    compile(raw, 'sealed-creation-repair-images', 'exec')
    return raw, parts


def main():
    previous = load('prepare-delivery.py')
    commit = previous.git('rev-parse', 'HEAD').decode().strip()
    if previous.git('diff', '--name-only', 'HEAD').strip():
        raise ValueError('COMMIT_DELIVERY_TOOLS_FIRST')
    for name in OWN:
        if previous.blob(commit, 'ops/designer-workspace/' + name) != (HERE / name).read_bytes().replace(b'\r\n', b'\n'):
            raise ValueError('COMMITTED_DELIVERY_REQUIRED')
    raw, parts = assemble()
    folder = ROOT / '.tmp' / ('creation-repair-images-' + commit[:12])
    folder.mkdir()
    script = folder / 'ido-creation-repair-images-20261004.py'
    script.write_bytes(raw)
    command = b"sudo -n python3 -I -B - <<'IDO_CREATION_REPAIR_IMAGES'\n" + raw + b"IDO_CREATION_REPAIR_IMAGES\n"
    target = folder / 'copy-server-images-command.txt'
    target.write_bytes(command)
    for name, value in parts.items():
        path = folder / 'source' / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(value)
    record = {'status': 'creation-repair-images-sealed-not-executed', 'toolCommit': commit,
        'sourceCommit': SOURCE, 'bindings': json.loads(parts['config.json']),
        'script': {'path': str(script), **pin(raw)}, 'command': {'path': str(target), **pin(command)},
        'parts': {name: pin(value) for name, value in sorted(parts.items())},
        'remoteApplied': False, 'serverImageBuilds': 0, 'mobileBuilds': 0, 'paidCalls': 0}
    (folder / 'evidence.json').write_bytes(json.dumps(record, sort_keys=True, indent=2).encode())
    print(json.dumps({'command': str(target), 'sourceCommit': SOURCE, **pin(command)}))


if __name__ == '__main__':
    main()
