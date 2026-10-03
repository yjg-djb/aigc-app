"""Seal a build-only API patch over the observed saved-work runtime."""
import ast
import base64
import copy
import hashlib
import importlib.util
import json
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCE = 'bac2f98317feb5c4c6e7eaed4d5e0acda4ca35a5'
BASE = 'e382c2f7df88f05ac2df09741f7b5e6f9d98eccb'
FILES = ('server/context/ai-generation-safety-text.ts', 'server/context/ai-generation.ts',
         'server/engines/designer-guide-prompt.ts')
OWN = ('prepare-creation-feedback-image.py', 'creation-feedback-image-template.py',
       'test_creation_feedback_image.py')
BINDINGS = {
    'SOURCE': SOURCE, 'BASE_SOURCE': BASE,
    'BEFORE': '/srv/ido-mobile-candidate-v1/saved-work-20261002-v1',
    'MANIFEST': '0d0bf7067bbddd5f0e5bc25aeecdcf2d3f09e2221bcc3931afa7b28baf769d39',
    'IMAGES': {
        'api': 'sha256:85bb7786d2f0ceef91a26af85efee1a121f097099a88a7f584ac9976b35beb12',
        'agent': 'sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c'},
    'BUILD_ROOT': '/srv/ido-mobile-candidate-v1/creation-feedback-images-20261003-v1',
}


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def extract(raw, names, prefix):
    source = raw.decode()
    nodes = {n.name: n for n in ast.parse(source).body if isinstance(n, ast.FunctionDef)}
    return (prefix + '\n\n' + '\n\n'.join(ast.get_source_segment(source, nodes[name])
                                             for name in names) + '\n').encode()


def assemble():
    previous = load('prepare-draft-update.py')
    parent = load('prepare-saved-work-delivery.py')
    # Parent assembler/tools are part of the immutable, already reviewed product base.
    for name in ('prepare-saved-work-delivery.py', 'saved-work-delivery.py',
                 'prepare-draft-update.py', 'draft-update-template.py'):
        if previous.blob(SOURCE, 'ops/designer-workspace/' + name) != (HERE / name).read_bytes().replace(b'\r\n', b'\n'):
            raise ValueError('PARENT_TOOL_CHANGED')
    _, before = parent.assemble()
    changed = previous.git('diff', '--name-only', BASE, SOURCE, '--', 'server').decode().splitlines()
    if changed != list(FILES) or previous.git('diff', '--name-only', BASE, SOURCE,
                                            '--', 'package.json', 'pnpm-lock.yaml').strip():
        raise ValueError('CREATION_SOURCE_SCOPE')
    files = {'api/' + name: previous.blob(SOURCE, name) for name in FILES}
    inventory = copy.deepcopy(json.loads(before['build/api/designer-flow-source.json']))
    if inventory['sourceCommit'] != BASE:
        raise ValueError('PARENT_INVENTORY_CHANGED')
    inventory['patches'].update({name: pin(files['api/' + name]) for name in FILES})
    inventory['sourceCommit'] = SOURCE
    canonical = lambda value: json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
    files['api/designer-flow-source.json'] = canonical(inventory)
    verifier = before['build/api/verify-api.mjs'].decode()
    if verifier.count(BASE) != 1:
        raise ValueError('PARENT_VERIFIER_CHANGED')
    verifier = verifier.replace(BASE, SOURCE)
    extra = """
const safety = await import('./server/context/ai-generation.ts');
const explicitExclusion = {creative_agent:{creative:{text:'银色戒指内侧刻 A&B，画面聚焦产品本身，不加入模特、品牌商标或虚构认证标识。'}}};
const admitted = safety.assessGenerationSafety(explicitExclusion);
requireValue(admitted.decision === 'allow' && admitted.policyVersion === '2026-10-03-v6'
  && admitted.fingerprint === safety.generationFingerprint(explicitExclusion)
  && safety.assessGenerationSafety({prompt:'加入品牌商标。'}).decision === 'review'
  && safety.assessGenerationSafety({prompt:'不要不加入品牌商标。'}).decision === 'review',
  'CREATION_ADMISSION_REGRESSION');
"""
    if verifier.count('console.log(JSON.stringify(') != 1 or verifier.count('files: found.size,') != 1:
        raise ValueError('VERIFIER_OUTPUT_CHANGED')
    verifier = verifier.replace('console.log(JSON.stringify(', extra + '\nconsole.log(JSON.stringify(')
    verifier = verifier.replace('files: found.size,', 'files: found.size, creationAdmissionVerified: true,')
    files['api/verify-api.mjs'] = verifier.encode()
    tag = 'ido-workspace-api-base:' + SOURCE[:12]
    files['api/Dockerfile'] = (f'FROM {tag}\nUSER root\n'
        + ''.join(f'COPY --chown=1000:1000 {name.removeprefix("api/")} /app/{name.removeprefix("api/")}\n'
                  for name in sorted(files))
        + 'USER 1000:1000\nRUN node /app/verify-api.mjs\n'
        + f'LABEL io.ido.designer-flow.source="{SOURCE}" io.ido.workspace.source="{SOURCE}" '
        + f'io.ido.workspace.parent="{BINDINGS["IMAGES"]["api"]}"\n').encode()
    files['delivery.json'] = canonical({'format': 'ido-workspace-image-inputs-v1',
        'roles': {'api': {'parentImage': BINDINGS['IMAGES']['api'], 'baselineCommit': BASE,
            'sourceCommit': SOURCE, 'baseTag': tag, 'productionChanges': len(FILES)}},
        'files': {name: pin(raw) for name, raw in sorted(files.items())},
        'databaseWrites': 0, 'paidCalls': 0, 'mobileBuilds': 0, 'runtimeSwitched': False})
    # Include only the exercised build functions; no switch/recovery/DDL interface.
    prefix = 'import hashlib, json, types\nfrom pathlib import Path, PurePosixPath\n'
    prefix += "ID = '34bcd68236c945dcaa6c181b1d505867'\n"
    for name, value in BINDINGS.items():
        prefix += name + ' = ' + ('Path(' + repr(value) + ')' if name == 'BUILD_ROOT' else repr(value)) + '\n'
    prefix += 'DELIVERY_SHA = ' + repr(pin(files['delivery.json'])['sha256']) + '\n'
    build = extract(before['update.py'],
        ('require', 'sha', 'canonical', 'module', 'builder', 'protected_directory', 'live_parents', 'build'), prefix)
    stage = extract(before['runtime/stage-support.py'], ('require', 'safe_read'), 'import os, stat\n')
    retention = extract(before['saved-work-delivery.py'], ('require', 'verify_proof'),
        "GENERATION = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'\n"
        "WORKSPACE = '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3'\n"
        "SAVED = '56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57'\n")
    parts = {'build.py': build, 'runtime/stage-support.py': stage,
        'retention-proof.py': retention, 'offline-build.py': before['offline-build.py'],
        **{'build/' + name: raw for name, raw in files.items()}}
    sealed = {name: {**pin(raw), 'data': base64.b64encode(zlib.compress(raw, 9)).decode()}
              for name, raw in sorted(parts.items())}
    template = (HERE / 'creation-feedback-image-template.py').read_text(encoding='utf-8-sig')
    raw = template.replace('SEALED = None', 'SEALED = ' + repr(sealed)).encode()
    compile(raw, 'creation-image-sealed', 'exec')
    return raw, parts


def main():
    previous = load('prepare-draft-update.py')
    commit = previous.git('rev-parse', 'HEAD').decode().strip()
    if previous.git('diff', '--name-only', 'HEAD').strip():
        raise ValueError('COMMIT_TOOLS_FIRST')
    for name in OWN:
        if previous.blob(commit, 'ops/designer-workspace/' + name) != (HERE / name).read_bytes().replace(b'\r\n', b'\n'):
            raise ValueError('COMMITTED_TOOLS_REQUIRED')
    raw, parts = assemble()
    folder = ROOT / '.tmp' / ('creation-feedback-image-' + commit[:12])
    folder.mkdir()
    script = folder / 'ido-creation-feedback-image-20261003.py'
    script.write_bytes(raw)
    # Readable multiline payload prevents a single oversized terminal line.
    body = raw.decode()
    sealed = ast.literal_eval(next(ast.get_source_segment(body, n.value) for n in ast.parse(body).body
        if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'SEALED'))
    lines = ['SEALED = {']
    for name, item in sorted(sealed.items()):
        lines.append(f"    {name!r}: {{'bytes': {item['bytes']}, 'sha256': {item['sha256']!r}, 'data': (")
        lines.extend('        ' + repr(item['data'][i:i+120]) for i in range(0, len(item['data']), 120))
        lines.append('    )},')
    lines.append('}')
    old = next(ast.get_source_segment(body, n) for n in ast.parse(body).body
        if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'SEALED')
    command = "sudo -n python3 -I -B - <<'IDO_CREATION_IMAGE'\n" + body.replace(old, '\n'.join(lines)) + "IDO_CREATION_IMAGE\n"
    command_path = folder / 'copy-server-image-command.txt'
    command_path.write_text(command, encoding='utf-8', newline='\n')
    record = {'status': 'creation-image-inputs-sealed-not-executed', 'toolCommit': commit,
        'sourceCommit': SOURCE, 'parentSource': BASE, 'bindings': BINDINGS,
        'script': pin(raw), 'command': pin(command.encode()),
        'parts': {name: pin(value) for name, value in sorted(parts.items())},
        'remoteApplied': False, 'serverImageBuilds': 0, 'mobileBuilds': 0, 'paidCalls': 0}
    (folder / 'evidence.json').write_bytes(canonical_record(record))
    print(json.dumps({'command': str(command_path), 'bytes': len(command.encode()), **record['command']}))


def canonical_record(value):
    return json.dumps(value, sort_keys=True, indent=2).encode()


if __name__ == '__main__':
    main()
