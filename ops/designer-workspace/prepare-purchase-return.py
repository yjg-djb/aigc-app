"""Export committed incident return code with the exact original controller."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess

ROOT=Path(__file__).resolve().parents[2]
ORIGINAL='3fcfc6335b4a6e0f73a4a8780d7a6951d2f39cc4'
ORIGINAL_SHA='9170d6d5ce4dea640604cd9e60b7ea34a953d6ff6b1c24391578026fe57b5f36'
TEMPLATE='''"""Fixed pre-install return. No purchase installation or window renewal."""
import hashlib
import json
from pathlib import Path
import sys
import time
import types

ORIGINAL = None
RECOVERY = None
SOURCE_COMMIT = None

def main():
    began=time.monotonic();context=None;current='load-original-controller'
    def report(stage):
        nonlocal current
        current=stage
        print(json.dumps(dict(status='purchase-return-progress',stage=stage,elapsedSeconds=round(time.monotonic()-began))),flush=True)
    try:
        report(current)
        require=lambda ok: None if ok else (_ for _ in ()).throw(ValueError('PURCHASE_RETURN_SOURCE_CHANGED'))
        require(hashlib.sha256(ORIGINAL.encode()).hexdigest()=='9170d6d5ce4dea640604cd9e60b7ea34a953d6ff6b1c24391578026fe57b5f36')
        package=types.ModuleType('original_purchase_package')
        exec(compile(ORIGINAL,'original-purchase-execute.py','exec'),package.__dict__)
        require(sys.platform=='linux' and package.os.geteuid()==0 and package.socket.gethostname().split('.')[0]=='ido-staging-app-01')
        require(len(sys.argv)==2 and sys.argv[1]=='return-before-install')
        package.os.umask(0o022);sys.dont_write_bytecode=True
        report('verify-original-controller')
        root,verify=package.stage()
        path=root/'host/ops/designer-orders/purchase-abort-before-install.py'
        recovery=types.ModuleType('fixed_purchase_return');recovery.__file__=str(path)
        exec(compile(RECOVERY,str(path),'exec'),recovery.__dict__)
        common=recovery.I.L.load_common(recovery.I.R.ROOT/'operations/deployment-common.py')
        common.target();report('lock-and-verify-original-records')
        context=recovery.I.HostInputs(common,verify)
        result=recovery.ReturnBeforeInstall(context,str(root/'frozen/maintenance'),report).run()
        print(json.dumps(dict(result,sourceCommit=SOURCE_COMMIT,stage='complete',mobileBuilds=0,imagesBuilt=0)),flush=True)
        return 0
    except (Exception,KeyboardInterrupt) as error:
        code='PURCHASE_RETURN_INTERRUPTED' if isinstance(error,KeyboardInterrupt) else str(error)
        if not code or len(code)>100 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for c in code):code='PURCHASE_RETURN_FAILED'
        print(json.dumps(dict(status='purchase-return-stopped',stage=current,code=code,errorType=type(error).__name__,
            liveStateVerified=False,automaticRetry=False,mobileBuilds=0,imagesBuilt=0)),flush=True)
        return 130 if isinstance(error,KeyboardInterrupt) else 1
    finally:
        if context is not None:context.close()

if __name__=='__main__':sys.exit(main())
'''


def assemble(commit):
    path=ROOT/'ops/designer-workspace/prepare-purchase-execution.py'
    module=importlib.util.module_from_spec(importlib.util.spec_from_file_location('original_export',path))
    module.__spec__.loader.exec_module(module)
    original,_=module.assemble(ORIGINAL)
    assert hashlib.sha256(original).hexdigest()==ORIGINAL_SHA
    recovery=subprocess.check_output(['git','show',commit+':ops/designer-orders/purchase-abort-before-install.py'],cwd=ROOT).decode()
    source=TEMPLATE
    for key,value in dict(ORIGINAL=original.decode(),RECOVERY=recovery,SOURCE_COMMIT=commit).items():
        marker=key+' = None';assert source.count(marker)==1;source=source.replace(marker,key+' = '+repr(value))
    compile(source,'purchase-return.py','exec');return source.encode()


def export(commit,directory):
    raw=assemble(commit);sha=hashlib.sha256(raw).hexdigest();folder=Path(directory);folder.mkdir(parents=True,exist_ok=True)
    command="""# 上传 purchase-return.py 到 /home/ecs-user/，在 ido-staging-app-01 整段执行。
# 仅在本次购买安装未开始时恢复原服务。保留原记录、备份和数据卷；不安装购买扩展、不构建 APP。
# 会显示阶段进度；不要关闭终端或按 Ctrl+C。失败时保留最后 JSON，不重复运行旧 apply。
sudo -n python3 -I -B - <<'IDO_PURCHASE_RETURN'
import hashlib
from pathlib import Path
import sys
p=Path('/home/ecs-user/purchase-return.py')
raw=p.read_bytes()
if hashlib.sha256(raw).hexdigest()!='DIGEST':raise SystemExit('STOP: return source changed')
sys.argv=[str(p),'return-before-install']
exec(compile(raw,str(p),'exec'))
IDO_PURCHASE_RETURN
""".replace('DIGEST',sha)
    report=dict(sourceCommit=commit,sha256=sha,bytes=len(raw),serverExecuted=False,mobileBuilds=0)
    for name,data in {'purchase-return.py':raw,'恢复原服务命令.txt':command.encode(),'handoff.json':json.dumps(report,indent=2).encode()}.items():
        target=folder/name
        if target.exists() and target.read_bytes()!=data:raise ValueError('RETURN_EXPORT_ALREADY_EXISTS')
        target.write_bytes(data)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('directory')
    args=parser.parse_args();print(json.dumps(export(args.commit,args.directory)))
