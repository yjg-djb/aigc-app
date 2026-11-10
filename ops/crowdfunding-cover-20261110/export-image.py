"""Seal the independently verified six-file API image package. No switch command is included."""
import importlib.util
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / '.tmp/crowdfunding-release-20261110-v2'
OUT = Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013/deliverables/crowdfunding-cover-release-20261110-v2')
spec = importlib.util.spec_from_file_location('old_prepare', ROOT / 'ops/hotfix-0148-20261107/prepare-build.py')
P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
scope = json.loads((OUT / 'release-scope.json').read_bytes())
local = json.loads((WORK / 'local-image-receipt.json').read_bytes())
assert local['status'] == 'local-sibling-image-verified' and local['sourceManifestSha256'] == scope['sourceManifestSha256']
baseline = json.loads((ROOT / 'ops/hotfix-0148-20261107/observed-image-receipt-v5.json').read_bytes())['receipt']
context = {p.relative_to(WORK / 'selective-context').as_posix(): p.read_bytes() for p in (WORK / 'selective-context').rglob('*') if p.is_file()}
pins = dict(PARENT=baseline['parentImage'], FAILED=baseline['apiImage'], FAILED_UNIFIED_LABELS=baseline['labels'],
            FAILED_SOURCE_MANIFEST=baseline['sourceManifestSha256'], HOTFIX_COMMIT=scope['fixCommit'],
            HOTFIX_SOURCE_MANIFEST=scope['sourceManifestSha256'], CONTEXT={n: P.pin(b) for n, b in sorted(context.items())},
            ALIAS='ido-unified-api-parent:' + baseline['parentImage'][7:], CHANGED_PATHS=local['changedPaths'])
script = (WORK / 'build-image-template.py').read_text(encoding='utf-8')
for key, value in pins.items():
    marker = '\n' + key + ' = None'
    assert script.count(marker) == 1
    script = script.replace(marker, '\n' + key + ' = ' + repr(value), 1)
compile(script, 'run.py', 'exec')
packed = P.pack({'run.py': script.encode(), **{'context/' + n: b for n, b in context.items()}})
unit = 'ido-crowdfunding-api-20261110-v2'
filename = 'crowdfunding-cover-api-20261110-v2.tar.gz'
launch = P.LAUNCH.format(filename=filename, size=len(packed), size_plus=len(packed) + 1,
                        packed_sha=P.sha(packed), script_sha=P.sha(script.encode()), unit=unit)
lines = launch.splitlines()
lines[1] = '# 仅构建并验证店铺众筹封面修复 API 镜像；不切换服务、不改数据库、不构建 APP。'
launch = '\n'.join(lines) + '\n'
status = f'''sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 8 /var/tmp/{unit}/progress.log
sudo -n test ! -f /var/tmp/{unit}/receipt.json || sudo -n cat /var/tmp/{unit}/receipt.json
sudo -n test ! -f /var/tmp/{unit}/receipt.json || sudo -n sha256sum /var/tmp/{unit}/receipt.json
'''
handoff = dict(status='image-package-ready-not-deployed', filename=filename, bytes=len(packed), sha256=P.sha(packed),
               scriptSha256=P.sha(script.encode()), unit=unit, receipt='/var/tmp/' + unit + '/receipt.json',
               sourceManifestSha256=scope['sourceManifestSha256'], baselineImage=baseline['apiImage'], parentImage=baseline['parentImage'],
               fixCommit=scope['fixCommit'], baselineSourceCommit=scope['baselineSourceCommit'], previousAttempt='v1-refused-HOTFIX_TREE_SCOPE', changedPaths=local['changedPaths'],
               switchIncluded=False, servicesChanged=False, mobileBuilds=0)
for name, raw in {filename: packed, '02构建店铺修复镜像.txt': launch.encode(), '03查看镜像结果.txt': status.encode(),
                  'image-handoff.json': json.dumps(handoff, indent=2, ensure_ascii=False).encode() + b'\n'}.items():
    path = OUT / name
    if path.exists(): assert path.read_bytes() == raw
    else: path.write_bytes(raw)
print(json.dumps(handoff))
