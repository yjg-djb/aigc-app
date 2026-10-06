"""Export committed host controller plus exact maintenance files already built in the image."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess

ROOT=Path(__file__).resolve().parents[2]
PATHS=[
    *['ops/designer-orders/'+name+'.py' for name in (
        'purchase-execution','purchase-admission','purchase-host-inputs','purchase-session','purchase-completion','purchase-phase-boundary',
        'purchase-stopped-writers','purchase-stop','purchase-flow','purchase-retirement','purchase-worker','purchase-host',
        'purchase-journal','purchase-readback','purchase-runtime','purchase-switch','purchase-transition','purchase-successor-probes',
        'maintenance-common','maintenance-host-key','maintenance-database','maintenance-backup','maintenance-backup-engine',
        'maintenance-channel','maintenance-state-transition')],
    *['ops/mobile-candidate/session-review-'+name+'.py' for name in ('runtime-binding','unit-switch','host','health',
        'proof-window','database','transition-worker','transition-channel')],
    'ops/designer-workspace/purchase-runtime-derive.py','ops/designer-workspace/build-purchase-image.py',
    'ops/management/backup-rehearsal.py',
]
TEMPLATE='ops/designer-orders/purchase-execution-template.py'


def assemble(commit):
    if re.fullmatch('[a-f0-9]{40}',commit) is None:raise ValueError('PURCHASE_COMMIT_REQUIRED')
    def blob(name):return subprocess.check_output(['git','show',commit+':'+name],cwd=ROOT).decode()
    sources={name:dict(source=blob(name)) for name in PATHS}
    for name,item in sources.items():
        compile(item['source'],name,'exec');item['sha256']=hashlib.sha256(item['source'].encode()).hexdigest()
    # The image's maintenance files come from its original delivery commit, not
    # today's host controller. Do not replace the mounted worker TS implicitly.
    delivery_path=ROOT/'ops/designer-workspace/prepare-purchase-delivery.py'
    module=importlib.util.module_from_spec(importlib.util.spec_from_file_location('delivery',delivery_path))
    exec(compile(blob('ops/designer-workspace/prepare-purchase-delivery.py'),str(delivery_path),'exec'),module.__dict__)
    files=module.assemble()
    frozen={name:files['ops/designer-orders/'+name].decode() for name in module.MAINTENANCE}
    values={'SOURCE_COMMIT':commit,'SOURCES':sources,'FROZEN':frozen,'SOURCE_MANIFEST':files[module.MANIFEST].decode()}
    text=blob(TEMPLATE)
    for name,value in values.items():
        marker=name+' = None'
        if text.count(marker)!=1:raise ValueError('PURCHASE_TEMPLATE_CHANGED')
        text=text.replace(marker,name+' = '+repr(value))
    compile(text,'purchase-execute.py','exec')
    return text.encode(),{name:item['sha256'] for name,item in sources.items()}


def export(commit,directory):
    raw,pins=assemble(commit);folder=Path(directory);folder.mkdir(parents=True,exist_ok=True)
    sha=hashlib.sha256(raw).hexdigest()
    command="""# 上传 purchase-execute.py 到 /home/ecs-user/，在 ido-staging-app-01 执行。
# 执行购买更新：关闭业务入口、停止候选服务、加密备份并验证恢复、安装购买扩展、切换服务。
# 健康及购买表结构检查通过后恢复 APP 访问；不构建 APP 安装包，不发起支付或修改商品价格。
sudo -n python3 -I -B - <<'IDO_PURCHASE_EXECUTE'
import hashlib
from pathlib import Path
import sys
p=Path('/home/ecs-user/purchase-execute.py')
raw=p.read_bytes()
if hashlib.sha256(raw).hexdigest()!='DIGEST':
    raise SystemExit('STOP: purchase execution source changed')
sys.argv=[str(p),'apply']
exec(compile(raw,str(p),'exec'))
IDO_PURCHASE_EXECUTE
""".replace('DIGEST',sha)
    report=dict(sourceCommit=commit,scriptSha256=sha,bytes=len(raw),modules=pins,serverExecuted=False,
                mobileBuilds=0,imagesBuilt=0,businessFlowsTested=False)
    outputs={'purchase-execute.py':raw,'服务器执行命令.txt':command.encode(),
             'handoff.json':(json.dumps(report,indent=2)+'\n').encode()}
    for name,data in outputs.items():
        target=folder/name
        if target.exists() and target.read_bytes()!=data:raise ValueError('PURCHASE_EXPORT_EXISTS')
        target.write_bytes(data)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('commit');parser.add_argument('directory')
    args=parser.parse_args();result=export(args.commit,args.directory)
    print(json.dumps({k:result[k] for k in ('sourceCommit','scriptSha256','bytes','serverExecuted')}))
