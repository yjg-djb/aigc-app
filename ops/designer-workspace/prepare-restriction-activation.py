"""Seal activation tools and the two observed image IDs; never execute remotely."""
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
OBSERVATION = ROOT / 'docs/optimizations/2026-10-03/restriction-images-observation.json'
OWN = ('restriction-derive.py', 'restriction-rollout.py', 'output-review-maintenance.py',
       'restriction-activation.py', 'restriction-activation-template.py',
       'prepare-restriction-activation.py', 'test_restriction_activation.py',
       'test_restriction_derive.py', 'test_restriction_rollout.py', 'test_output_review_maintenance.py')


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


def portable_trust(raw):
    # Keep the exercised trust/worker binding functions byte-for-byte. The unused
    # earlier operator file-reader and Linux-only entrypoint are not included.
    source = raw.decode()
    functions = {'require', 'sha', 'canonical', 'module', 'verify_trust', 'bind_pin',
                 'configure_entry', 'configure_worker', 'verify_images', 'controller'}
    constants = {'ID', 'PIN', 'OLD_PIN', 'API', 'BEFORE_MANIFEST', 'OPERATION', 'PRIVATE',
                 'STAGE', 'STAGE_SHA', 'COMPLETE', 'RECOVERY', 'CIPHER', 'CA', 'PIN_MODULES', 'TRANSITION'}
    nodes = [n for n in ast.parse(source).body if
        (isinstance(n, ast.FunctionDef) and n.name in functions) or
        (isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name)
         and n.targets[0].id in constants)]
    require(len(nodes) == len(functions) + len(constants), 'TRUST_EXTRACTION_CHANGED')
    return ('import hashlib,json,ssl,types\nfrom pathlib import Path\n\n' +
            '\n\n'.join(ast.get_source_segment(source, n) for n in nodes) + '\n').encode()


def assemble():
    _, parent = load('prepare-saved-work-delivery.py').assemble()
    # Consume the exact input envelope already run by the user, never regenerate
    # different build inputs or invoke the image builder here.
    build_folder = ROOT / '.tmp/restriction-images-a0819a1b0a06'
    raw = (build_folder / 'ido-restriction-images-20261003.py').read_bytes()
    require(pin(raw)['sha256'] == '91410a231c49868e66bb71157c2f5be396307fb689e0a383dca6083d42ae90c1',
            'RESTRICTION_BUILD_ENVELOPE_CHANGED')
    value = load('restriction-images-template.py')
    sealed = ast.literal_eval(next(n.value for n in ast.parse(raw).body
        if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'SEALED'))
    value.SEALED = sealed
    build_parts = value.unpack()
    observation = json.loads(OBSERVATION.read_bytes())
    derive = load('restriction-derive.py')
    require(observation['images'] == derive.IMAGES and observation['sourceCommit'] == derive.SOURCE,
            'RESTRICTION_OBSERVED_IMAGES_CHANGED')
    source = git('rev-parse', 'a0819a1b0').decode().strip()
    require(git('show', source + ':ops/designer-workspace/rollout-control-template.py')
        == (HERE / 'rollout-control-template.py').read_bytes().replace(b'\r\n', b'\n'),
        'RESTRICTION_CONTROL_BASE_CHANGED')
    parts = {name: content for name, content in parent.items() if name.startswith('runtime/')
             or name in ('common.py', 'control.py')}
    parts['trust.py'] = portable_trust(parent['trust.py'])
    parts.update({
        'runtime/derive-runtime.py': (HERE / 'restriction-derive.py').read_bytes().replace(b'\r\n', b'\n'),
        'restriction-rollout.py': (HERE / 'restriction-rollout.py').read_bytes().replace(b'\r\n', b'\n'),
        'output-review-maintenance.py': (HERE / 'output-review-maintenance.py').read_bytes().replace(b'\r\n', b'\n'),
        'activation.py': (HERE / 'restriction-activation.py').read_bytes().replace(b'\r\n', b'\n'),
        'expected-proofs.py': ('EXPECTED = ' + repr(observation['expectedOfflineProofs']) + '\n').encode(),
        'image-inputs.json': json.dumps({k.removeprefix('build/'): pin(v) for k,v in build_parts.items()
                                       if k.startswith('build/')}, sort_keys=True).encode()})
    # No build code is shipped or reachable in the activation envelope.
    require(not any(k.startswith('build/') or k == 'offline-build.py' for k in parts), 'BUILD_CODE_FORBIDDEN')
    rows = ['SEALED = {']
    for name, content in sorted(parts.items()):
        data = base64.b64encode(zlib.compress(content, 9)).decode()
        rows.append(f"    {name!r}: {{'bytes': {len(content)}, 'sha256': {pin(content)['sha256']!r}, 'data': (")
        rows.extend('        ' + repr(data[i:i+120]) for i in range(0, len(data), 120))
        rows.append('    )},')
    rows.append('}')
    template = (HERE / 'restriction-activation-template.py').read_text(encoding='utf-8-sig')
    require(template.count('SEALED = None') == 1, 'RESTRICTION_TEMPLATE_CHANGED')
    raw = template.replace('SEALED = None', '\n'.join(rows)).encode()
    compile(raw, 'restriction-activation-sealed', 'exec')
    command = b"sudo -n python3 -I -B - <<'IDO_RESTRICTION_ACTIVATE'\n" + raw + b'IDO_RESTRICTION_ACTIVATE\n'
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
    folder = ROOT / '.tmp' / ('restriction-activation-' + commit[:12])
    folder.mkdir()
    (folder / 'ido-restriction-activate-20261003.py').write_bytes(raw)
    (folder / 'RUN-RESTRICTION-ACTIVATE.txt').write_bytes(command)
    for name, content in parts.items():
        path = folder / 'source' / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    evidence = {'status': 'restriction-activation-ready-not-executed', 'toolCommit': commit,
        'sourceCommit': load('restriction-derive.py').SOURCE, 'script': pin(raw), 'command': pin(command),
        'parts': {name: pin(content) for name,content in parts.items()},
        'remoteApplied': False, 'serverImageBuilds': 0, 'mobileBuilds': 0, 'paidCalls': 0}
    (folder / 'evidence.json').write_text(json.dumps(evidence, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'folder': str(folder), **{k:v for k,v in evidence.items() if k != 'parts'}}))


if __name__ == '__main__':
    main()
