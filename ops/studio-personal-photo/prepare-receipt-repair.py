"""Export a small self-contained recovery command; no new upload or image build."""
import argparse
import ast
import base64
import gzip
import hashlib
import json
from pathlib import Path
import subprocess

ROOT=Path(__file__).resolve().parents[2]
def sha(raw):return hashlib.sha256(raw).hexdigest()
def blob(commit,path):return subprocess.check_output(['git','show',commit+':'+path],cwd=ROOT)

def export(commit,destination):
    template=blob(commit,'ops/studio-personal-photo/run-template.py').decode()
    function=next(n for n in ast.parse(template).body if isinstance(n,ast.FunctionDef) and n.name=='read_image_receipt')
    helper=ast.get_source_segment(template,function)+'\n'
    raw=blob(commit,'ops/studio-personal-photo/repair-receipt-template.py').decode()
    for name,value in dict(SOURCE_COMMIT=commit,READ_RECEIPT_SOURCE=helper).items():
        marker=name+' = None'
        if raw.count(marker)!=1:raise ValueError('REPAIR_TEMPLATE_CHANGED')
        raw=raw.replace(marker,name+' = '+repr(value))
    compile(raw,'receipt-repair','exec')
    script=raw.encode();packed=gzip.compress(script,mtime=0);encoded=base64.b85encode(packed).decode()
    command="# 无需上传新文件。在 ido-staging-app-01 整段执行一次；先核验回执再收紧权限，成功后继续原切换。\n"
    command+="sudo -n python3 -I -B - <<'IDO_PHOTO_RECEIPT_RESUME'\nimport base64,gzip,hashlib\n"
    command+='packed=base64.b85decode('+repr(encoded)+')\n'
    command+="if hashlib.sha256(packed).hexdigest()!="+repr(sha(packed))+":raise SystemExit('STOP: repair command changed')\n"
    command+="raw=gzip.decompress(packed)\n"
    command+="if hashlib.sha256(raw).hexdigest()!="+repr(sha(script))+":raise SystemExit('STOP: repair source changed')\n"
    command+="exec(compile(raw,'photo-compat-receipt-resume.py','exec'),{'__name__':'__main__'})\nIDO_PHOTO_RECEIPT_RESUME\n"
    unit='ido-photo-compat-resume-'+commit[:12]
    path='/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/'+unit+'/progress.log'
    status='sudo -n systemctl show '+unit+'.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\nsudo -n tail -n 15 '+path+'\n'
    report=dict(controllerCommit=commit,scriptSha256=sha(script),packedSha256=sha(packed),scriptBytes=len(script),
        unit=unit,switchScriptSha256='ce225de736469b72f4b206d6bcd4b7802353edc2e3fb3334ab7961668e060e57',
        newUploadRequired=False,imageBuilds=0,mobileBuilds=0,remoteExecutionPending=True)
    dest=Path(destination);dest.mkdir(parents=True,exist_ok=True)
    files={'07核验修复回执并继续.txt':command.encode(),'08查看继续执行结果.txt':status.encode(),
        'receipt-repair.py':script,'receipt-repair-handoff.json':json.dumps(report,indent=2).encode()}
    for name,data in files.items():
        file=dest/name
        if file.exists() and file.read_bytes()!=data:raise ValueError('REPAIR_OUTPUT_EXISTS')
        file.write_bytes(data)
    return report

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('commit');p.add_argument('destination');a=p.parse_args()
    print(json.dumps(export(a.commit,a.destination)))
