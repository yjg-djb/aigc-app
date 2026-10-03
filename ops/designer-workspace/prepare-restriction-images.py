"""Seal both server image inputs from fixed committed business sources."""
import base64
import copy
import hashlib
import importlib.util
import json
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCE = '5ca861241885e376ac192a7c23bd1f51d44963b3'
API_BASE = 'e382c2f7df88f05ac2df09741f7b5e6f9d98eccb'
AGENT_BASE = '10905c01259115560bdbbef504c2ee669dee1717'
API_FILES = (
    'server/candidates/agent-app-configuration.ts',
    'server/candidates/agent-app-host.ts',
    'server/candidates/agent-app-runtime.ts',
    'server/context/agent-admission-diagnostic.ts',
    'server/context/agent-app-failure.ts',
    'server/context/agent-output-review.ts',
    'server/context/ai-generation-safety-text.ts',
    'server/context/ai-generation.ts',
    'server/engines/designer-guide-prompt.ts',
    'server/integrations/display-agent-artifact-adapter.ts',
    'server/orchestration/agent-safety-review-service.ts',
    'server/orchestration/creative-agent-private-result-service.ts',
    'server/orchestration/display-agent-result-service.ts',
    'server/storage/postgres/agent-app-task-repository.ts',
    'server/storage/postgres/agent-output-review-repository.ts',
    'server/storage/postgres/agent-output-review-schema.ts',
    'server/storage/postgres/agent-output-review.sql',
)
AGENT_FILES = (
    'app/agents/image.py', 'app/agents/presentation.py', 'app/agents/try_on.py',
    'app/agents/validation.py', 'app/agents/visual_review.py',
    'app/api/routes/presentations.py', 'app/api/routes/tasks.py', 'app/config/settings.py',
    'app/models/allowance_operations.py', 'app/models/allowance_plan.py',
    'app/models/dependencies.py', 'app/models/gateway.py', 'app/models/providers/ark.py',
    'app/models/providers/ark_contract.py', 'app/models/providers/ark_policy.py',
    'app/models/providers/ark_review_format.py', 'app/models/stage_progress.py',
    'app/presentation/service.py', 'app/presentation/store.py', 'app/schemas/task_progress.py',
    'app/skills/presentation.py', 'app/tasks/orchestrator.py', 'app/tasks/postgres_store.py',
    'app/tasks/progress.py', 'app/tasks/store.py',
)
CONFIG = {
    'sourceCommit': SOURCE, 'deployment': '34bcd68236c945dcaa6c181b1d505867',
    'runtimeRoot': '/srv/ido-mobile-candidate-v1/saved-work-20261002-v1',
    'runtimeManifest': '0d0bf7067bbddd5f0e5bc25aeecdcf2d3f09e2221bcc3931afa7b28baf769d39',
    'buildRoot': '/srv/ido-mobile-candidate-v1/restriction-images-20261003-v1',
    'roles': {
        'api': {'parentImage': 'sha256:85bb7786d2f0ceef91a26af85efee1a121f097099a88a7f584ac9976b35beb12',
                'baselineCommit': API_BASE, 'parentFiles': 523, 'newFiles': 527},
        'agent': {'parentImage': 'sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c',
                  'baselineCommit': AGENT_BASE, 'parentFiles': 143, 'newFiles': 148}},
    'generationChecksum': 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd',
    'workspaceChecksum': '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3',
    'savedWorkChecksum': '56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57',
    'outputReviewChecksum': 'ee446770b123dda08f7d7b470d7913ef17260ca417e24882dee847f43dc80d32',
}
OWN = ('prepare-restriction-images.py', 'restriction-images-template.py',
       'verify-restriction-api.mjs', 'verify-restriction-agent.py',
       'test_restriction_images.py', 'test-restriction-api-verifier.mjs',
       'test_restriction_agent_verifier.py', 'rehearse-restriction-images.py')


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


def assert_delta(previous, base, prefix, expected):
    rows = previous.git('diff', '--name-status', '--no-renames', base, SOURCE, '--', prefix).decode().splitlines()
    if any(row.split('\t')[0] not in ('A', 'M') for row in rows):
        raise ValueError('SOURCE_CHANGE_KIND')
    if [row.split('\t')[1] for row in rows] != list(expected):
        raise ValueError('SOURCE_CHANGE_SCOPE')


def assemble():
    previous = load('prepare-delivery.py')
    # These helpers reproduce the already-proven parent API manifest and verifier.
    for name in ('prepare-saved-work-delivery.py', 'saved-work-delivery.py',
                 'prepare-delivery.py', 'prepare-creation-feedback-image.py'):
        if previous.blob(SOURCE, 'ops/designer-workspace/' + name) != (HERE / name).read_bytes().replace(b'\r\n', b'\n'):
            raise ValueError('PARENT_TOOL_CHANGED')
    _, parent = load('prepare-saved-work-delivery.py').assemble()
    assert_delta(previous, API_BASE, 'server', API_FILES)
    assert_delta(previous, AGENT_BASE, 'ido-ai-engine/backend/app',
                 ['ido-ai-engine/backend/' + name for name in AGENT_FILES])
    for base, names in ((API_BASE, ('package.json', 'pnpm-lock.yaml')),
        (AGENT_BASE, ('ido-ai-engine/backend/pyproject.toml', 'ido-ai-engine/backend/uv.lock',
                      'ido-ai-engine/backend/requirements.txt'))):
        if previous.git('diff', '--name-only', base, SOURCE, '--', *names).strip():
            raise ValueError('DEPENDENCIES_CHANGED')
    files = {'api/' + name: previous.blob(SOURCE, name) for name in API_FILES}
    files.update({'agent/' + name: previous.blob(SOURCE, 'ido-ai-engine/backend/' + name)
                  for name in AGENT_FILES})
    operator = 'ops/designer-workspace/output-review-operation.mjs'
    api_verifier = 'ops/designer-workspace/verify-restriction-api.mjs'
    files['api/' + operator] = previous.blob(SOURCE, operator)
    files['api/' + api_verifier] = (ROOT / api_verifier).read_bytes().replace(b'\r\n', b'\n')
    files['agent/verify-restriction-agent.py'] = (HERE / 'verify-restriction-agent.py').read_bytes().replace(b'\r\n', b'\n')
    for name in ('image_generation.py.txt', 'presentation.py.txt'):
        files['agent/quality-dto-baseline/' + name] = previous.blob(SOURCE,
            'ido-ai-engine/backend/tests/fixtures/quality_dto_42054527a/' + name)
    manifests = {'api': json.loads(parent['build/api/designer-flow-source.json'])}
    agent_folder = ROOT / '.tmp/designer-flow-8b4cbee5a2d2/source/agent'
    agent_manifest = (agent_folder / 'designer-flow-source.json').read_bytes()
    agent_verifier = (agent_folder / 'verify-agent.py').read_bytes()
    if pin(agent_manifest)['sha256'] != 'e1e332c8b7376b81743ff0791288d7f9db12a7eab7d5dc676e2e8208e269c224' or pin(agent_verifier)['sha256'] != '98ba6ac1e47cdf7a5dbb8d2c6e21d8a401d46f8ac4c78d777dee603662784dba':
        raise ValueError('AGENT_PARENT_ARTIFACT_CHANGED')
    manifests['agent'] = json.loads(agent_manifest)
    if manifests['api']['sourceCommit'] != API_BASE or manifests['agent']['sourceCommit'] != '8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d':
        raise ValueError('PARENT_SOURCE_CHANGED')
    manifests['agent']['patches']['app/agents/presentation.py'] = pin(previous.blob(AGENT_BASE, 'ido-ai-engine/backend/app/agents/presentation.py'))
    roles = {}
    for role, names in (('api', API_FILES), ('agent', AGENT_FILES)):
        manifest = manifests[role]
        manifest['patches'].update({name: pin(files[role + '/' + name]) for name in names})
        manifest['sourceCommit'] = SOURCE
        files[role + '/designer-flow-source.json'] = canonical(manifest)
        entry = CONFIG['roles'][role]
        roles[role] = {key: entry[key] for key in ('parentImage', 'baselineCommit')}
        roles[role].update(sourceCommit=SOURCE, baseTag='ido-workspace-' + role + '-base:' + SOURCE[:12],
                           productionChanges=len(names))
    api = parent['build/api/verify-api.mjs'].decode()
    api = replace_once(api, API_BASE, SOURCE)
    api = replace_once(api, 'found.size === 523', 'found.size === 527')
    auxiliary = {name.removeprefix('api/'): pin(raw) for name, raw in files.items()
                 if name in ('api/' + operator, 'api/' + api_verifier)}
    extra = """
for (const [name, item] of Object.entries(__AUXILIARY__)) {
  const path = join(root, name);
  for (let p = path;; p = dirname(p)) {
    requireValue(!lstatSync(p).isSymbolicLink(), 'RESTRICTION_AUXILIARY_LINK');
    if (p === dirname(p)) break;
  }
  const raw = readFileSync(path);
  requireValue(lstatSync(path).isFile() && raw.length === item.bytes
    && createHash('sha256').update(raw).digest('hex') === item.sha256, 'RESTRICTION_AUXILIARY_BYTES');
}
const { verifyRestrictionApi } = await import('./ops/designer-workspace/verify-restriction-api.mjs');
const restrictionProof = await verifyRestrictionApi(root);
""".replace('__AUXILIARY__', json.dumps(auxiliary))
    api = replace_once(api, 'console.log(JSON.stringify(', extra + '\nconsole.log(JSON.stringify(')
    api = replace_once(api, 'files: found.size,', 'files: found.size, ...restrictionProof, outputReviewOperatorVerified: true,')
    files['api/verify-api.mjs'] = api.encode()
    agent = agent_verifier.decode()
    auxiliary = {name.removeprefix('agent/'): pin(raw) for name, raw in files.items()
                 if name.startswith('agent/quality-dto-baseline/') or name == 'agent/verify-restriction-agent.py'}
    extra = """
    for name, item in __AUXILIARY__.items():
        path = root / name
        if any(p.is_symlink() for p in [path, *path.parents]) or not path.is_file():
            raise ValueError('RESTRICTION_AUXILIARY_LINK')
        raw = path.read_bytes()
        if {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()} != item:
            raise ValueError('RESTRICTION_AUXILIARY_BYTES')
    if count != 148 or patch['sourceCommit'] != '__SOURCE__':
        raise ValueError('RESTRICTION_AGENT_SOURCE')
    import runpy
    restriction_proof = runpy.run_path(str(root / 'verify-restriction-agent.py'))['verify'](root)
""".replace('__AUXILIARY__', repr(auxiliary)).replace('__SOURCE__', SOURCE)
    agent = replace_once(agent, "    print(json.dumps({'status':", extra + "\n    print(json.dumps({'status':")
    agent = replace_once(agent, "'files': count,", "'files': count, **restriction_proof,")
    files['agent/verify-agent.py'] = agent.encode()
    for role in roles:
        copied = sorted(name.removeprefix(role + '/') for name in files if name.startswith(role + '/'))
        command = 'node /app/verify-api.mjs' if role == 'api' else 'python -B /app/verify-agent.py'
        files[role + '/Dockerfile'] = (f"FROM {roles[role]['baseTag']}\nUSER root\n"
            + ''.join(f'COPY --chown=1000:1000 {name} /app/{name}\n' for name in copied)
            + f'USER 1000:1000\nRUN {command}\n'
            + f'LABEL io.ido.designer-flow.source="{SOURCE}" io.ido.workspace.source="{SOURCE}" '
            + f'io.ido.workspace.parent="{roles[role]["parentImage"]}"\n').encode()
    files['delivery.json'] = canonical({'format': 'ido-workspace-image-inputs-v1', 'roles': roles,
        'files': {name: pin(raw) for name, raw in sorted(files.items())},
        'databaseWrites': 0, 'paidCalls': 0, 'mobileBuilds': 0, 'runtimeSwitched': False})
    config = copy.deepcopy(CONFIG)
    config['deliverySha256'] = pin(files['delivery.json'])['sha256']
    old = load('prepare-creation-feedback-image.py')
    stage = old.extract(parent['runtime/stage-support.py'], ('require', 'safe_read'), 'import os, stat\n')
    parts = {'config.json': canonical(config), 'offline-build.py': previous.blob(SOURCE, 'ops/designer-workspace/offline-build.py'),
             'stage-support.py': stage, **{'build/' + name: raw for name, raw in files.items()}}
    rows = ['SEALED = {']
    for name, raw in sorted(parts.items()):
        data = base64.b64encode(zlib.compress(raw, 9)).decode()
        rows.append(f"    {name!r}: {{'bytes': {len(raw)}, 'sha256': {pin(raw)['sha256']!r}, 'data': (")
        rows.extend('        ' + repr(data[i:i+120]) for i in range(0, len(data), 120))
        rows.append('    )},')
    rows.append('}')
    template = (HERE / 'restriction-images-template.py').read_text(encoding='utf-8-sig')
    raw = replace_once(template, 'SEALED = None', '\n'.join(rows)).encode()
    compile(raw, 'sealed-restriction-images', 'exec')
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
    folder = ROOT / '.tmp' / ('restriction-images-' + commit[:12])
    folder.mkdir()
    script = folder / 'ido-restriction-images-20261003.py'
    script.write_bytes(raw)
    command = b"sudo -n python3 -I -B - <<'IDO_RESTRICTION_IMAGES'\n" + raw + b"IDO_RESTRICTION_IMAGES\n"
    target = folder / 'copy-server-images-command.txt'
    target.write_bytes(command)
    for name, value in parts.items():
        path = folder / 'source' / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(value)
    record = {'status': 'restriction-images-sealed-not-executed', 'toolCommit': commit,
        'sourceCommit': SOURCE, 'bindings': CONFIG, 'script': {'path': str(script), **pin(raw)},
        'command': {'path': str(target), **pin(command)},
        'parts': {name: pin(value) for name, value in sorted(parts.items())},
        'remoteApplied': False, 'serverImageBuilds': 0, 'mobileBuilds': 0, 'paidCalls': 0}
    (folder / 'evidence.json').write_bytes(json.dumps(record, sort_keys=True, indent=2).encode())
    print(json.dumps({'command': str(target), 'sourceCommit': SOURCE, **pin(command)}))


if __name__ == '__main__':
    main()
