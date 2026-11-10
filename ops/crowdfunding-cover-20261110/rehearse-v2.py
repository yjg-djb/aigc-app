"""Local real-Docker reproduction of the host mode mismatch and the v2 fix; no host evidence."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import types

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / '.tmp/crowdfunding-release-20261110-v2'
OLD = ROOT / '.tmp/crowdfunding-release-20261110'
OUT = Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013/deliverables/crowdfunding-cover-release-20261110-v2')
scope = json.loads((OUT / 'release-scope.json').read_bytes())
observed = json.loads((ROOT / 'ops/hotfix-0148-20261107/observed-image-receipt-v5.json').read_bytes())['receipt']
raw = subprocess.check_output(['git', 'show', scope['fixCommit'] + ':ops/hotfix-0148-20261107/build-api.py'], cwd=ROOT)
B = types.ModuleType('original_builder'); B.__file__ = str(ROOT / 'ops/hotfix-0148-20261107/build-api.py')
exec(compile(raw, B.__file__, 'exec'), B.__dict__)


def docker(*args, timeout=60, data=None):
    result = subprocess.run(['docker', *args], capture_output=True, input=data, timeout=timeout)
    if result.returncode:
        (WORK / 'rehearsal-error.log').write_bytes(result.stdout + result.stderr)
        raise ValueError('LOCAL_DOCKER_FAILED_SEE_LOG')
    return result.stdout


def build_raw(context, receipt_name):
    iid = WORK / receipt_name
    assert not iid.exists(), 'Local image already built; verify it instead of silently retrying.'
    docker('build', '--pull=false', '--network=none', '--no-cache', '--iidfile', str(iid), '-', data=B.context_tar(context), timeout=1800)
    return iid.read_text().strip()


def windows_receipt(path, value):
    # Image metadata is checked inside Linux. Only host file receipt serialization differs on Windows.
    with path.open('x', encoding='utf-8', newline='\n') as stream: json.dump(value, stream, sort_keys=True); stream.write('\n')


B.docker = docker
B.host_ok = lambda: True
B.write_receipt = windows_receipt
parent_context = WORK / 'fixture-parent-context'; parent_context.mkdir(exist_ok=False)
(parent_context / 'Dockerfile').write_text('FROM ido-hotfix-rehearsal-parent:local\nUSER root\nRUN chmod 0700 /app/server/engines && chmod 0400 /app/server/engines/product-photo-oss-storage.ts\nUSER 1000:1000\n', encoding='utf-8', newline='\n')
parent = build_raw(parent_context, 'fixture-parent.iid')
alias = 'ido-crowdfunding-v2-rehearsal-parent:20261110'
docker('image', 'tag', parent, alias)
print(json.dumps(dict(phase='host-metadata-parent-prepared', image=parent)), flush=True)
baseline = WORK / 'fixture-baseline-context'
for path in (OLD / 'baseline-rehearsal/bundle/context/api').rglob('*'):
    if path.is_file():
        name = path.relative_to(OLD / 'baseline-rehearsal/bundle/context/api').as_posix(); value = path.read_bytes()
        if name == 'payload/verify-unified-extensions.mjs': value = subprocess.check_output(['git', 'show', scope['baselineSourceCommit'] + ':ops/unified-release-20261107/verify-extensions.mjs'], cwd=ROOT)
        if name == 'Dockerfile': value = value.replace(('FROM ido-unified-api-parent:' + observed['parentImage'][7:]).encode(), ('FROM ' + alias).encode())
        target = baseline / name; target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(value)
old_image = build_raw(baseline, 'fixture-baseline.iid')
print(json.dumps(dict(phase='host-metadata-baseline-prepared', image=old_image)), flush=True)
candidate = WORK / 'local-context'
for path in (WORK / 'selective-context').rglob('*'):
    if path.is_file():
        name = path.relative_to(WORK / 'selective-context').as_posix(); value = path.read_bytes()
        if name == 'Dockerfile': value = value.replace(('FROM ido-unified-api-parent:' + observed['parentImage'][7:]).encode(), ('FROM ' + alias).encode())
        target = candidate / name; target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(value)
B.PARENT = parent; B.FAILED = old_image; B.ALIAS = alias
B.FAILED_UNIFIED_LABELS = observed['labels']; B.FAILED_SOURCE_MANIFEST = observed['sourceManifestSha256']
B.HOTFIX_COMMIT = scope['fixCommit']; B.HOTFIX_SOURCE_MANIFEST = scope['sourceManifestSha256']
B.CONTEXT = {p.relative_to(candidate).as_posix(): B.pin(p.read_bytes()) for p in candidate.rglob('*') if p.is_file()}
B.CHANGED_PATHS = sorted('/app/' + n.removeprefix('payload/') for n in scope['contextChanged'] if n.startswith('payload/'))
# The exact additional v2 guard checks both the baseline and the result in real Linux containers.
exec(compile((ROOT / 'ops/crowdfunding-cover-20261110/image-preflight-v2.py').read_bytes(), '<metadata-guard>', 'exec'), B.__dict__)
metadata_before = B.verify_metadata(old_image)
print(json.dumps(dict(phase='actual-metadata-verified', metadata=metadata_before)), flush=True)
result = B.build(candidate, WORK / 'local-builder-receipt.json')
assert B.verify_metadata(result['apiImage']) == metadata_before
# Reproduce the v1 error on this corrected baseline: only the engines directory mode is changed to 0755.
original_tar = B.context_tar
def bad_tar(folder):
    source = tarfile.open(fileobj=io.BytesIO(original_tar(folder)), mode='r:'); output = io.BytesIO()
    with tarfile.open(fileobj=output, mode='w', format=tarfile.PAX_FORMAT) as archive:
        for item in source.getmembers():
            if item.name == 'payload/server/engines': item.mode = 0o755
            archive.addfile(item, source.extractfile(item) if item.isfile() else None)
    source.close(); return output.getvalue()
B.context_tar = bad_tar
try:
    B.build(candidate, WORK / 'negative-control-should-not-exist.json')
    raise AssertionError('V1 mismatch was not rejected')
except ValueError as error:
    assert str(error) == 'HOTFIX_TREE_SCOPE', str(error)
    assert not (WORK / 'negative-control-should-not-exist.json').exists()
result.update(kind='local-docker-rehearsal-not-host-evidence', status='local-sibling-image-verified',
              engineMetadata=metadata_before, v1PermissionFailureReproduced=True, v2MetadataPreserved=True,
              note='Real local API images with observed host 0700/0400 metadata, same parent/layer count, full tree and original verifier checks. Local dependency image/layer count differ from host; no server ID fabricated. Historical host-attempt guard tested separately with explicit fixtures.')
(WORK / 'local-image-receipt.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
print(json.dumps(dict(status=result['status'], apiImage=result['apiImage'], layers=result['layers'], changedPaths=result['changedPaths'], v1FailureReproduced=True, metadataPreserved=True)), flush=True)
