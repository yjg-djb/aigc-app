"""Seal a new no-schema switch to the two observed creation-repair images."""
import ast
import base64
import hashlib
import importlib.util
import json
import subprocess
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PREVIOUS = ROOT / '.tmp/restriction-resume-38a2d6725c2d/ido-restriction-resume-20261003.py'
PREVIOUS_SHA = 'c61c5dca47ef1b7f9070fdd587ef369f4c53dec517942663511c57fb2e9f00cc'
BUILD = ROOT / '.tmp/creation-repair-images-bfed90f2b2dd/ido-creation-repair-images-20261004.py'
BUILD_SHA = '39bec6c93063a2744588cfc1bda57fb2184b43dcd345a635daa87ea543caf281'
OBSERVATION = ROOT / 'docs/optimizations/2026-10-04/creation-repair-images-observation.json'
OWN = ('creation-repair-derive.py', 'creation-repair-rollout.py', 'creation-repair-maintenance.py',
       'creation-repair-activation.py', 'creation-repair-activation-template.py',
       'prepare-creation-repair-activation.py', 'test_creation_repair_activation.py',
       'test_creation_repair_derive.py', 'test_creation_repair_rollout.py',
       'test_creation_repair_maintenance.py', 'test_creation_repair_activation_prepare.py')
INHERITED = frozenset(('common.py', 'control.py', 'trust.py',
    'runtime/legacy-database.py', 'runtime/legacy-flow.py', 'runtime/operations-support.py',
    'runtime/rollout-database.py', 'runtime/rollout-switch.py', 'runtime/stage-support.py'))


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def unseal(path, digest):
    raw = path.read_bytes()
    require(pin(raw)['sha256'] == digest, 'SEALED_PARENT_ENVELOPE_CHANGED')
    matches = [n for n in ast.parse(raw).body if isinstance(n, ast.Assign)
               and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name)
               and n.targets[0].id == 'SEALED']
    require(len(matches) == 1, 'SEALED_PARENT_TABLE_REQUIRED')
    sealed = ast.literal_eval(matches[0].value)
    parts = {}
    for name, item in sealed.items():
        content = zlib.decompress(base64.b64decode(item['data'], validate=True))
        require(pin(content) == {'bytes': item['bytes'], 'sha256': item['sha256']},
                'SEALED_PARENT_PART_CHANGED')
        parts[name] = content
    return parts


def assemble():
    # Inherit successful lifecycle bytes only. Never call its old entrypoint or
    # reuse the consumed operation. No external process or credential read here.
    previous = unseal(PREVIOUS, PREVIOUS_SHA)
    require(len(previous) == 19 and INHERITED <= previous.keys(), 'PARENT_PARTS_CHANGED')
    require(pin(previous['output-review-maintenance.py'])['sha256']
            == '6f9126b3b7fdda7ef5e33784e0ca5c370fe0d8769e52eab301014c3e849cb8a7',
            'SUCCESSFUL_PARENT_REQUIRED')
    build_parts = unseal(BUILD, BUILD_SHA)
    observation = json.loads(OBSERVATION.read_bytes())
    derive = load('creation-repair-derive.py')
    require(observation['images'] == derive.IMAGES and observation['sourceCommit'] == derive.SOURCE,
            'OBSERVED_IMAGES_CHANGED')
    config = json.loads(build_parts['config.json'])
    require(config['sourceCommit'] == derive.SOURCE
            and config['runtimeRoot'] == derive.BEFORE and config['runtimeManifest'] == derive.PARENT
            and config['buildRoot'] == '/srv/ido-mobile-candidate-v1/creation-repair-images-20261004-v1',
            'OBSERVED_BUILD_SCOPE_CHANGED')
    for role, image in derive.OLD_IMAGES.items():
        require(config['roles'][role]['parentImage'] == image
                and observation['expectedOfflineProofs'][role]['sourceCommit'] == derive.SOURCE
                and observation['expectedOfflineProofs'][role]['files'] == config['roles'][role]['newFiles'],
                'OBSERVED_PROOF_SCOPE_CHANGED')
    parts = {name: previous[name] for name in INHERITED}
    # Legacy control expects this key, but the new adapter only backs up/checks.
    # No schema payload is offered even to an accidentally misrouted call.
    parts['runtime/schema.sql'] = b''
    parts['trace.py'] = previous['diagnostic-trace.py']
    parts.update({
        'runtime/derive-runtime.py': (HERE / 'creation-repair-derive.py').read_bytes().replace(b'\r\n', b'\n'),
        'creation-repair-rollout.py': (HERE / 'creation-repair-rollout.py').read_bytes().replace(b'\r\n', b'\n'),
        'creation-repair-maintenance.py': (HERE / 'creation-repair-maintenance.py').read_bytes().replace(b'\r\n', b'\n'),
        'activation.py': (HERE / 'creation-repair-activation.py').read_bytes().replace(b'\r\n', b'\n'),
        'expected-proofs.py': ('EXPECTED = ' + repr(observation['expectedOfflineProofs']) + '\n').encode(),
        'image-inputs.json': json.dumps({k.removeprefix('build/'): pin(v) for k, v in build_parts.items()
                                       if k.startswith('build/')}, sort_keys=True).encode(),
    })
    require(set(parts) == INHERITED | {'runtime/schema.sql', 'trace.py', 'runtime/derive-runtime.py',
        'creation-repair-rollout.py', 'creation-repair-maintenance.py', 'activation.py',
        'expected-proofs.py', 'image-inputs.json'}, 'ACTIVATION_PARTS_CHANGED')
    require(not any(k.startswith('build/') or k in ('offline-build.py', 'resume.py',
        'diagnostic.py', 'restriction-rollout.py', 'output-review-maintenance.py') for k in parts),
        'OLD_ACTIVATION_OR_BUILD_CODE_FORBIDDEN')
    rows = ['SEALED = {']
    for name, content in sorted(parts.items()):
        if name.endswith('.py'):
            compile(content, name, 'exec')
        data = base64.b64encode(zlib.compress(content, 9)).decode()
        rows.append(f"    {name!r}: {{'bytes': {len(content)}, 'sha256': {pin(content)['sha256']!r}, 'data': (")
        rows.extend('        ' + repr(data[i:i+120]) for i in range(0, len(data), 120))
        rows.append('    )},')
    rows.append('}')
    template = (HERE / 'creation-repair-activation-template.py').read_text(encoding='utf-8-sig')
    require(template.count('SEALED = None') == 1, 'ACTIVATION_TEMPLATE_CHANGED')
    raw = template.replace('SEALED = None', '\n'.join(rows)).encode()
    compile(raw, 'creation-repair-activation-sealed', 'exec')
    command = b"sudo -n python3 -I -B - <<'IDO_CREATION_REPAIR_ACTIVATE'\n" + raw + b'IDO_CREATION_REPAIR_ACTIVATE\n'
    return raw, command, parts


def main():
    require(not git('diff', '--name-only', 'HEAD').strip(), 'COMMIT_ACTIVATION_TOOLS_FIRST')
    commit = git('rev-parse', 'HEAD').decode().strip()
    for name in OWN:
        require(git('show', commit + ':ops/designer-workspace/' + name) ==
                (HERE / name).read_bytes().replace(b'\r\n', b'\n'), 'COMMITTED_ACTIVATION_REQUIRED')
    require(git('show', commit + ':' + OBSERVATION.relative_to(ROOT).as_posix()) == OBSERVATION.read_bytes(),
            'COMMITTED_OBSERVATION_REQUIRED')
    raw, command, parts = assemble()
    folder = ROOT / '.tmp' / ('creation-repair-activation-' + commit[:12])
    folder.mkdir()
    (folder / 'ido-creation-repair-activate-20261004.py').write_bytes(raw)
    (folder / 'RUN-CREATION-REPAIR-ACTIVATE.txt').write_bytes(command)
    for name, content in parts.items():
        path = folder / 'source' / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    evidence = {'status': 'creation-repair-activation-ready-not-executed', 'toolCommit': commit,
        'sourceCommit': load('creation-repair-derive.py').SOURCE, 'script': pin(raw), 'command': pin(command),
        'parts': {name: pin(content) for name, content in parts.items()},
        'remoteApplied': False, 'serverImageBuilds': 0, 'mobileBuilds': 0, 'paidCalls': 0}
    (folder / 'evidence.json').write_text(json.dumps(evidence, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'folder': str(folder), **{k: v for k, v in evidence.items() if k != 'parts'}}))


if __name__ == '__main__':
    main()
