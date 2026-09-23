"""Seal a reviewed API/DB/model deployment; no network, uploads or paid calls."""
import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile

ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'.tmp/managed-system-models-20260923-v1'
def pin(raw):return dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':')).encode()
def run(args):return subprocess.run(args,cwd=ROOT,capture_output=True,check=True,timeout=45).stdout
def archive(files):
    output=io.BytesIO()
    with gzip.GzipFile(filename='',mode='wb',fileobj=output,mtime=0) as z:
        with tarfile.open(fileobj=z,mode='w|',format=tarfile.USTAR_FORMAT) as t:
            for name,raw in sorted(files.items()):
                info=tarfile.TarInfo(name);info.size=len(raw);info.mode=0o444;t.addfile(info,io.BytesIO(raw))
    return output.getvalue()

def prepare(allow_dirty=False):
    if not allow_dirty and run(['git','status','--porcelain']).strip():raise ValueError('COMMITTED_SOURCE_REQUIRED')
    path=ROOT/'ops/management/derive-managed-system-models.py'
    spec=importlib.util.spec_from_file_location('managed_derive',path);derive=importlib.util.module_from_spec(spec);spec.loader.exec_module(derive)
    require=lambda ok: None if ok else (_ for _ in ()).throw(ValueError('MANAGED_DELIVERY_REFUSED'))
    image=ROOT/'.tmp/ai-operations-services-a203f32d4/api-managed-model-image.tar'
    require(pin(image.read_bytes())=={k:derive.IMAGE[k] for k in ('bytes','sha256')})
    require(run(['docker','image','inspect','ido-managed-model-api:a203f32d4','--format','{{.Id}}']).decode().strip()==derive.API)
    command="""import {readFile} from 'node:fs/promises';
import {designerOrderIntentsMigrations as m} from '/app/server/candidates/designer-order-intents-migrations.ts';
import {managedCompanyAssetsChecksum as c} from '/app/server/storage/postgres/managed-company-assets-candidate.ts';
const s=await readFile('/app/server/storage/postgres/managed-company-assets-candidate.ts','utf8');
console.log(JSON.stringify({ledger:m.map(({id,checksum})=>({id,checksum})),schemaSql:s.match(/const sql = `([\\s\\S]*?)`;/)[1],schemaChecksum:c}));"""
    schema=json.loads(run(['docker','run','--rm','--network','none','--entrypoint','node',derive.API,'--input-type=module','-e',command]))
    schema['schemaSql']=schema['schemaSql'].replace('\r\n','\n')
    require(pin(schema['schemaSql'].encode())['sha256']==schema['schemaChecksum'])
    parent=ROOT/'.tmp/ai-agent-repair-20260923-v1/runtime'
    files=derive.derive(lambda name:(parent/name).read_bytes())
    runtime=archive(files)
    sources={name:(ROOT/'ops/management'/name).read_bytes().replace(b'\r\n',b'\n') for name in (
        'derive-managed-system-models.py','managed-system-models-host.py','managed-system-model-import.mjs')}
    support=archive(sources)
    model=dict(ownerId='7a448f33-f112-447b-9f7a-2623cfd5ee69',originalAsset='c27069be-f6d6-4bea-a2a1-32b42052029d',
        assetId='af7997c6-4352-4c85-9b0c-127966391154',modelId='041ac550-aac7-41de-a7ab-749637d4193a',
        bytes=1839859,sha256='079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847',retention='until_revoked')
    delivery={**schema,'image':derive.IMAGE,'runtime':pin(runtime),'support':pin(support),
        'sources':{n:pin(b) for n,b in sources.items()},'sourceCommit':run(['git','rev-parse','HEAD']).decode().strip(),
        'runtimeManifest':pin(files['ai-deployment-manifest.json'])['sha256'],'beforeTemplate':'be0c80a6affdd4678bfac3cc03e3b1b7d6e091b413312dc220a14ceed08ba973',
        'afterTemplate':pin(files['runtime/linux-runtime-template.json'])['sha256'],'model':model}
    delivery['scope']=dict(operationId='managed-system-models-20260923-v1',maintenanceId='cc848136-b703-43b7-ac6d-a3a9488bb008',
        beforeManifest=derive.PARENT,afterManifest=delivery['runtimeManifest'],apiImage=derive.API,schemaChecksum=schema['schemaChecksum'],
        sourceBundleSha256=delivery['support']['sha256'],maintenanceSourceSha256='3663489e2252fa596ea64a22d0384f551771f582db65f94cde0670c395738adc',
        windowSeconds=1800,maximumModelReviews=1,model=model,imageGenerations=0,modelImports=1,mobileBuilds=0,restoreDatabases=False,
        dualDatabaseBackupRestoreCheck=True,reopenAfterHealth=True,failureCleanup=True)
    template=(ROOT/'ops/management/managed-system-models-control-template.py').read_text(encoding='utf-8')
    require(template.count('DELIVERY = None')==1)
    controller=template.replace('DELIVERY = None','DELIVERY = '+repr(delivery)).encode()
    compile(controller,'managed-models-control.py','exec')
    if not allow_dirty:OUT.mkdir(parents=True,exist_ok=False)
    return delivery,files,dict(runtime_tar=runtime,support_tar=support,controller=controller)

def main():
    delivery,files,payload=prepare()
    for name,raw in [('runtime.tar.gz',payload['runtime_tar']),('recovery-sources.tar.gz',payload['support_tar']),('managed-models-control.py',payload['controller'])]:
        (OUT/name).write_bytes(raw)
    for name,raw in files.items():
        path=OUT/'runtime'/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(raw)
    summary={**delivery,'controller':pin(payload['controller']),'consentSha256':pin(canonical(delivery['scope']))['sha256']}
    (OUT/'delivery.json').write_bytes(canonical(summary))
    print(json.dumps({k:v for k,v in summary.items() if k not in ('ledger','schemaSql')}))

if __name__=='__main__':main()
