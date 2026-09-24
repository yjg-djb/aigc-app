"""Seal the committed rollout controller, with no live access or package build."""
import base64
import hashlib
import importlib.util
import json
import subprocess
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main():
    def git(*args):
        return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, check=True).stdout
    if git('diff', '--name-only', 'HEAD').strip():
        raise ValueError('COMMIT_ROLLOUT_SOURCES_FIRST')
    commit = git('rev-parse', 'HEAD').decode().strip()
    folder = ROOT / '.tmp' / ('designer-flow-rollout-' + commit[:12])
    folder.mkdir()
    sql = folder / 'schema.sql'
    subprocess.run(['node', 'ops/designer-flow/export-rollout-schema.mjs', str(sql)], cwd=ROOT, check=True)
    mapping = {name: 'ops/designer-flow/' + name for name in (
        'derive-runtime.py', 'rollout-switch.py', 'rollout-database.py')}
    mapping.update({'stage-support.py': 'ops/display-repair/stage.py',
                    'operations-support.py': 'ops/display-repair/switch.py'})
    raw = {name: git('show', commit + ':' + path) for name, path in mapping.items()}
    raw['edge-before.ts'] = git('show', '92cd2b7570a51aa94f159b7dd4b80f335a79a3b0:ops/mobile-candidate/edge-response.ts')
    raw['edge-after.ts'] = git('show', 'd4b3d7894265847908ea3d6ac66152987d7fbc51:ops/mobile-candidate/edge-response.ts')
    raw['schema.sql'] = sql.read_bytes()
    sealed = {name: {'sha256': hashlib.sha256(content).hexdigest(),
                    'data': base64.b64encode(zlib.compress(content, 9)).decode()} for name, content in raw.items()}
    source = git('show', commit + ':ops/designer-flow/rollout-control-template.py').decode()
    if source.count('SOURCES = None') != 1:
        raise ValueError('CONTROLLER_SEAL_REQUIRED')
    output = source.replace('SOURCES = None', 'SOURCES = ' + repr(sealed)).encode()
    compile(output, 'designer-flow-rollout-v1.py', 'exec')
    path = folder / 'designer-flow-rollout-v1.py'
    path.write_bytes(output)
    def load(name):
        spec = importlib.util.spec_from_file_location(name, ROOT / 'ops/designer-flow' / name)
        value = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(value)
        return value
    derive, switch = load('derive-runtime.py'), load('rollout-switch.py')
    parent = ROOT / '.tmp/display-repair-20260923-v1/host-runtime'
    runtime = derive.derive(lambda name: (parent / name).read_bytes(), raw['edge-before.ts'], raw['edge-after.ts'])
    destination = folder / 'host-runtime'
    destination.mkdir()
    for name, content in runtime.items():
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    manifest = derive.sha(runtime['ai-deployment-manifest.json'])
    template = derive.sha(runtime['runtime/linux-runtime-template.json'])
    plan = switch.scope(derive, manifest, template)
    record = {'path': str(path), 'sourceCommit': commit, 'applicationSourceCommit': derive.SOURCE,
        'sha256': derive.sha(output), 'bytes': len(output), 'scopeSha256': derive.sha(derive.canonical(plan)),
        'manifest': manifest, 'template': template, 'scope': plan}
    (folder / 'rollout-delivery.json').write_bytes(derive.canonical(record))
    print(json.dumps(record))


if __name__ == '__main__':
    main()
