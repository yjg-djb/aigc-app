"""Export fixed committed retry input; no server execution or mobile build."""
import argparse
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess

ROOT=Path(__file__).resolve().parents[2]
RETURN_COMMIT='cf237767c6d41c2f70d971141baf811c8261f7dd'
RETURN_SHA='a06a02b10832d8e7c5d3b2e8be832c50268f7205d74686e8475c2cb147b11c9c'


def assemble(commit):
    if re.fullmatch('[a-f0-9]{40}',commit) is None:raise ValueError('PURCHASE_RETRY_COMMIT_REQUIRED')
    def blob(revision,name):
        return subprocess.check_output(['git','show',revision+':'+name],cwd=ROOT).decode()
    def exporter(revision,name):
        path=ROOT/'ops/designer-workspace'/name
        value=importlib.util.module_from_spec(importlib.util.spec_from_file_location(name,path))
        exec(compile(blob(revision,path.relative_to(ROOT).as_posix()),str(path),'exec'),value.__dict__)
        return value
    returned=exporter(RETURN_COMMIT,'prepare-purchase-return.py').assemble(RETURN_COMMIT)
    if hashlib.sha256(returned).hexdigest()!=RETURN_SHA:raise ValueError('PURCHASE_ORIGINAL_RETURN_CHANGED')
    new,_=exporter(commit,'prepare-purchase-execution.py').assemble(commit)
    values=dict(SOURCE_COMMIT=commit,RETURN_SOURCE=returned.decode(),NEXT_SOURCE=new.decode(),
        ARCHIVE_SOURCE=blob(commit,'ops/designer-orders/purchase-archive-returned.py'))
    text=blob(commit,'ops/designer-orders/purchase-retry-template.py')
    for name,value in values.items():
        marker=name+' = None'
        if text.count(marker)!=1:raise ValueError('PURCHASE_RETRY_TEMPLATE_CHANGED')
        text=text.replace(marker,name+' = '+repr(value))
    compile(text,'purchase-retry.py','exec')
    return text.encode()


def export(commit,directory):
    raw=assemble(commit);packed=gzip.compress(raw,compresslevel=9,mtime=0)
    if gzip.decompress(packed)!=raw:raise ValueError('PURCHASE_RETRY_COMPRESSION_FAILED')
    sha=hashlib.sha256(raw).hexdigest();packed_sha=hashlib.sha256(packed).hexdigest()
    command=f'''# 上传 purchase-retry.py.gz 到 /home/ecs-user/ 后，在原服务器终端整段执行。
# 先核对原服务恢复成功并原样归档上次记录，再开始新的购买更新。
# 新更新会短暂关闭 APP 访问、备份并验证恢复、安装购买结构、切换服务及恢复访问。
# 不改 APP UI、不构建安装包、不发起支付、不修改商家价格。遇到失败请保留最后结果，不重跑旧 apply。
sudo -n python3 -I -B - <<'IDO_PURCHASE_RETRY'
import gzip
import hashlib
from pathlib import Path
import sys
p=Path('/home/ecs-user/purchase-retry.py.gz')
packed=p.read_bytes()
if hashlib.sha256(packed).hexdigest()!='{packed_sha}':raise SystemExit('STOP: retry upload incomplete or changed')
raw=gzip.decompress(packed)
if hashlib.sha256(raw).hexdigest()!='{sha}':raise SystemExit('STOP: retry source changed')
sys.argv=['purchase-retry.py','retry-after-return']
exec(compile(raw,'purchase-retry.py','exec'))
IDO_PURCHASE_RETRY
'''
    report=dict(sourceCommit=commit,sourceSha256=sha,compressedSha256=packed_sha,bytes=len(raw),
        compressedBytes=len(packed),originalReturnSha256=RETURN_SHA,serverExecuted=False,mobileBuilds=0)
    outputs={'purchase-retry.py.gz':packed,'重新执行购买更新命令.txt':command.encode(),
        'handoff.json':(json.dumps(report,indent=2)+'\n').encode()}
    folder=Path(directory);folder.mkdir(parents=True,exist_ok=True)
    for name,data in outputs.items():
        path=folder/name
        if path.exists() and path.read_bytes()!=data:raise ValueError('PURCHASE_RETRY_EXPORT_EXISTS')
        path.write_bytes(data)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('directory')
    args=parser.parse_args();print(json.dumps(export(args.commit,args.directory)))
