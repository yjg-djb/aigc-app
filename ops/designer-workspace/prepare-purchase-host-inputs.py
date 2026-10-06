"""Export committed fixed-host check sources; no build, upload or deployment."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[2]
PATHS = [
    'ops/designer-orders/purchase-host-inputs.py',
    'ops/designer-orders/purchase-runtime.py',
    'ops/designer-orders/maintenance-common.py',
    'ops/designer-orders/purchase-journal.py',
    'ops/designer-orders/maintenance-host-key.py',
    'ops/designer-workspace/purchase-runtime-derive.py',
    'ops/designer-workspace/build-purchase-image.py',
    'ops/management/backup-rehearsal.py',
    *['ops/mobile-candidate/session-review-' + name + '.py' for name in
      ('runtime-binding', 'unit-switch', 'host', 'health', 'proof-window', 'database')],
]
TEMPLATE = 'ops/designer-orders/purchase-inputs-control-template.py'


def assemble(commit):
    if re.fullmatch('[a-f0-9]{40}', commit) is None:
        raise ValueError('PURCHASE_COMMIT_REQUIRED')
    def blob(name):
        return subprocess.check_output(['git', 'show', commit + ':' + name], cwd=ROOT).decode('utf-8')
    sources = {name:dict(source=blob(name)) for name in PATHS}
    for name, item in sources.items():
        compile(item['source'], name, 'exec')
        item['sha256'] = hashlib.sha256(item['source'].encode()).hexdigest()
    template = blob(TEMPLATE)
    if template.count('SOURCE_COMMIT = None') != 1 or template.count('SOURCES = None') != 1:
        raise ValueError('PURCHASE_CONTROL_TEMPLATE_CHANGED')
    script = template.replace('SOURCE_COMMIT = None', 'SOURCE_COMMIT = ' + repr(commit))
    script = script.replace('SOURCES = None', 'SOURCES = ' + repr(sources))
    compile(script, 'purchase-host-inputs-check.py', 'exec')
    return script.encode(), {name:item['sha256'] for name,item in sources.items()}


def export(commit, directory):
    raw, pins = assemble(commit)
    folder = Path(directory)
    folder.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(raw).hexdigest()
    outputs = {'purchase-host-inputs-check.py':raw}
    command = """# 上传 purchase-host-inputs-check.py 到 /home/ecs-user/ 后，整段执行。
# 检查购买更新的新执行条件：原维护锁、未完成任务、私有启动和备份模块。
# 不停服务、不改数据库、不解密凭据、不构建 APP 安装包。
sudo -n python3 -I -B - <<'IDO_PURCHASE_INPUTS'
import hashlib
from pathlib import Path
p = Path('/home/ecs-user/purchase-host-inputs-check.py')
raw = p.read_bytes()
if hashlib.sha256(raw).hexdigest() != 'DIGEST':
    raise SystemExit('STOP: purchase input check changed')
exec(compile(raw, str(p), 'exec'))
IDO_PURCHASE_INPUTS
""".replace('DIGEST', digest)
    outputs['服务器执行命令.txt'] = command.encode()
    report = dict(sourceCommit=commit, scriptSha256=digest, bytes=len(raw), modules=pins,
                  serverExecuted=False, executionReady=False, mobileBuilds=0)
    outputs['handoff.json'] = (json.dumps(report,indent=2)+'\n').encode()
    for name, content in outputs.items():
        path = folder/name
        if path.exists() and path.read_bytes() != content:
            raise ValueError('PURCHASE_HANDOFF_ALREADY_EXISTS')
        path.write_bytes(content)
    return report


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('commit');parser.add_argument('output')
    args=parser.parse_args()
    result=export(args.commit,args.output)
    print(json.dumps({k:result[k] for k in ('sourceCommit','scriptSha256','bytes','serverExecuted')}))
