"""Freeze a readable controller from exact local artifacts. No server access."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[2]
def load(path):
    spec=importlib.util.spec_from_file_location(path.stem,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def pin(path):
    raw=path.read_bytes();return dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':')).encode()
def main():
    if len(sys.argv)!=2:raise ValueError('LOCAL_TOOLS_RECEIPT_REQUIRED')
    receipt=(ROOT/sys.argv[1]).resolve()
    if not receipt.is_relative_to(ROOT/'.tmp'):raise ValueError('RECEIPT_PATH_REFUSED')
    package=json.loads(receipt.read_bytes());manifest=package['manifest']['sha256']
    head=subprocess.run(['git','rev-parse','HEAD'],cwd=ROOT,capture_output=True,check=True,text=True).stdout.strip()
    if head!=package['sourceCommit'] or subprocess.run(['git','status','--porcelain'],cwd=ROOT,capture_output=True,check=True,text=True).stdout.strip():raise ValueError('SOURCE_CHANGED')
    bundle=ROOT/'.tmp/ai-operations-maintenance-20260923-v1.tar.gz'
    if pin(bundle)!=package['archive']:raise ValueError('BUNDLE_CHANGED')
    host=load(ROOT/'ops/management/ai-operations-host.py')
    stage=load(ROOT/'ops/management/stage-ai-operations-runtime.py')
    derive=load(ROOT/'ops/management/derive-ai-operations-runtime.py')
    runtime=ROOT/'.tmp/ai-operations-runtime-20260923-v1.tar.gz'
    if pin(runtime)!=dict(bytes=stage.SIZE,sha256=stage.ARCHIVE):raise ValueError('RUNTIME_CHANGED')
    images={}
    for name,image,size,sha in (
        ('api-image.tar',derive.API,85742592,'5bf94d003ea46e4adf66cfb35d71656d0c6bfea533d7bfd5689f5cc14ee8e547'),
        ('agent-image.tar',derive.AGENT,90470400,'6f08f8843b31e2aaa5916360484e984ac93b01779fe69b49e473649a1c539c13')):
        observed=pin(ROOT/'.tmp/ai-operations-services-1add9f396'/name)
        if observed!=dict(bytes=size,sha256=sha):raise ValueError('IMAGE_CHANGED')
        images[name]={**observed,'image':image}
    delivery=dict(tools=package,images=images,runtime=pin(runtime),maintenanceScope={**host.SCOPE,'maintenanceSourceSha256':manifest})
    delivery['stageConsentSha256']=hashlib.sha256(canonical(delivery)).hexdigest()
    template=(ROOT/'ops/management/ai-operations-control-template.py').read_bytes().replace(b'\r\n',b'\n')
    if template.count(b'DELIVERY = None')!=1:raise ValueError('TEMPLATE_CHANGED')
    source=template.replace(b'DELIVERY = None',('DELIVERY = '+repr(delivery)).encode())
    compile(source,'ai-operations-control.py','exec')
    folder=ROOT/'.tmp/ai-operations-control-20260923-v1';folder.mkdir()
    (folder/'ai-operations-control.py').write_bytes(source)
    summary={**delivery,'maintenanceConsentSha256':hashlib.sha256(canonical(delivery['maintenanceScope'])).hexdigest(),'controller':pin(folder/'ai-operations-control.py')}
    (folder/'delivery.json').write_bytes(canonical(summary))
    print(json.dumps(summary,sort_keys=True))
if __name__=='__main__':main()
