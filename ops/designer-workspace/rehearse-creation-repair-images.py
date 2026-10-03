"""Exercise the exact packaged verifiers on pinned local parent source inventories."""
import hashlib
import importlib.util
import json
import shutil
import subprocess
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def parent_tree(source, target, role):
    names = ['ai-operations-source.json', 'designer-flow-source.json']
    if role == 'agent':
        names.insert(1, 'display-repair-source.json')
    inventory = {}
    for name in names:
        raw = (source / name).read_bytes()
        value = json.loads(raw)
        if name == 'ai-operations-source.json':
            inventory.update({item['path']: {key: item[key] for key in ('bytes', 'sha256')} for item in value['files']})
        else:
            inventory.update(value['patches'])
        (target / name).write_bytes(raw)
    for name, expected in inventory.items():
        raw = (source / name).read_bytes()
        if {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()} != expected:
            raise ValueError('LOCAL_PARENT_SOURCE_CHANGED')
        path = target / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)
    if role == 'api':
        for name in ('schema-operation.mjs', 'saved-work-schema-operation.mjs'):
            path = target / 'ops/designer-workspace' / name
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / 'ops/designer-workspace' / name, path)


def main():
    if len(sys.argv) != 3:
        raise ValueError('NODE_AND_BACKEND_PYTHON_REQUIRED')
    node, python = (str(Path(value).resolve()) for value in sys.argv[1:])
    prepare = load('prepare-creation-repair-images.py')
    template = load('creation-repair-images-template.py')
    raw, parts = prepare.assemble()
    config = json.loads(parts['config.json'])
    folder = ROOT / '.tmp' / ('creation-repair-source-rehearsal-' + uuid.uuid4().hex[:12])
    folder.mkdir()
    proofs = {}
    builder = template.builder(parts, config)
    for role, source in (('api', ROOT / '.tmp/restriction-source-rehearsal-e77f4374813d/api'),
                         ('agent', ROOT / '.tmp/restriction-source-rehearsal-e77f4374813d/agent')):
        target = folder / role
        target.mkdir()
        parent_tree(source, target, role)
        for name, data in parts.items():
            prefix = 'build/' + role + '/'
            if name.startswith(prefix):
                path = target / name.removeprefix(prefix)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
        verifier = 'verify-api.mjs' if role == 'api' else 'verify-agent.py'
        text = (target / verifier).read_text(encoding='utf-8')
        before = "const root = '/app';" if role == 'api' else "root = Path('/app')"
        after = 'const root = ' + json.dumps(target.as_posix()) + ';' if role == 'api' else 'root = Path(' + repr(target.as_posix()) + ')'
        if text.count(before) != 1:
            raise ValueError('REHEARSAL_PATH_MAPPING')
        path = target / ('verify-local.mjs' if role == 'api' else 'verify-local.py')
        path.write_text(text.replace(before, after), encoding='utf-8', newline='\n')
        command = [node, str(path)] if role == 'api' else [python, '-B', str(path)]
        result = subprocess.run(command, cwd=target, capture_output=True, text=True, encoding='utf-8', timeout=90, check=False)
        if result.returncode:
            print(result.stderr, file=sys.stderr)
            raise ValueError('LOCAL_' + role.upper() + '_VERIFIER_FAILED')
        proof = json.loads(result.stdout)
        # Use the REAL packaged result through the same host-side proof contract.
        builder.docker = lambda args, result=proof: SimpleNamespace(stdout=json.dumps(result))
        builder.proof(role, 'local-source-rehearsal', prepare.SOURCE, True)
        proofs[role] = proof
    record = {'status': 'creation-repair-source-rehearsal-passed', 'sourceCommit': prepare.SOURCE,
        'sealedSha256': hashlib.sha256(raw).hexdigest(), 'proofs': proofs,
        'mode': 'local-source-with-synthetic-responses', 'nativeDockerImagesVerified': False,
        'remoteBuilt': False, 'databaseWrites': 0, 'paidCalls': 0, 'mobileBuilds': 0}
    (folder / 'evidence.json').write_text(json.dumps(record, sort_keys=True, indent=2), encoding='utf-8')
    print(json.dumps({'folder': str(folder), **record}))


if __name__ == '__main__':
    main()
