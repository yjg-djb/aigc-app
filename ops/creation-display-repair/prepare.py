"""Seal committed switching tools only; never build images or access a live host."""
import base64
import hashlib
import json
import subprocess
import types
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARENT = ROOT / '.tmp/designer-flow-rollout-fcd6c91805fb/host-runtime'


def main():
    def git(*args):
        return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, check=True).stdout
    if git('diff', '--name-only', 'HEAD').strip():
        raise ValueError('COMMIT_ROLLOUT_SOURCES_FIRST')
    commit = git('rev-parse', 'HEAD').decode().strip()
    mapping = {
        'derive-runtime.py': 'ops/creation-display-repair/derive.py',
        'rollout-switch.py': 'ops/creation-display-repair/switch.py',
        'rollout-database.py': 'ops/creation-display-repair/schema-check.py',
        'stage-support.py': 'ops/display-repair/stage.py',
        'operations-support.py': 'ops/display-repair/switch.py',
    }
    raw = {name: git('show', commit + ':' + path) for name, path in mapping.items()}
    sealed = {name: {'sha256': hashlib.sha256(content).hexdigest(),
        'data': base64.b64encode(zlib.compress(content, 9)).decode()} for name, content in raw.items()}
    source = git('show', commit + ':ops/creation-display-repair/control-template.py').decode()
    if source.count('SOURCES = None') != 1:
        raise ValueError('CONTROLLER_SEAL_REQUIRED')
    output = source.replace('SOURCES = None', 'SOURCES = ' + repr(sealed)).encode()
    compile(output, 'creation-display-rollout-v1.py', 'exec')
    def load(name):
        value = types.ModuleType(name)
        exec(compile(raw[name], name, 'exec'), value.__dict__)  # noqa: S102 - committed source modules only.
        return value
    derive, switch = load('derive-runtime.py'), load('rollout-switch.py')
    runtime = derive.derive(lambda name: (PARENT / name).read_bytes())
    folder = ROOT / '.tmp' / ('creation-display-rollout-' + commit[:12])
    folder.mkdir()
    path = folder / 'creation-display-rollout-v1.py'
    path.write_bytes(output)
    for name, content in runtime.items():
        target = folder / 'host-runtime' / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    manifest = derive.sha(runtime['ai-deployment-manifest.json'])
    template = derive.sha(runtime['runtime/linux-runtime-template.json'])
    plan = switch.scope(derive, manifest, template)
    record = {'path': str(path), 'toolSourceCommit': commit, 'applicationSourceCommit': derive.SOURCE,
        'sha256': derive.sha(output), 'bytes': len(output), 'scopeSha256': derive.sha(derive.canonical(plan)),
        'manifest': manifest, 'template': template, 'scope': plan}
    (folder / 'rollout-delivery.json').write_bytes(derive.canonical(record))
    print(json.dumps(record))


if __name__ == '__main__':
    main()
