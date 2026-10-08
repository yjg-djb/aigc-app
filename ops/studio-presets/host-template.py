"""Add four reviewed system models to the exact current staging runtime. No service or payment actions."""
import base64
import gzip
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import sys
import types

BUNDLE = None
BUNDLE_SHA = None
RUNTIME = Path('/srv/ido-mobile-candidate-v1/publication-materials-20261008-v1')
MANIFEST_SHA = '1c77bb85927efd474df273f679385e8b5844198a1c3ce588a7807527f9df6ae9'
TEMPLATE_SHA = '6c122b6040b8f37fa486a658d0a109495b1614b9250458dc23431b5029bde04c'
IMAGE = 'sha256:432fbffe7d5fa16ceda838f61edb40d68abed8cf2549006b8395c9b50dcbcdf1'
BATCH = 'd8c5da20-5c49-47eb-b65d-bd9b77d32823'

def require(ok, code='STUDIO_MODEL_IMPORT_REFUSED'):
    if ok is not True: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()

def payload():
    raw=gzip.decompress(base64.b85decode(BUNDLE)); require(sha(raw)==BUNDLE_SHA)
    value=json.loads(raw)
    files={name:base64.b64decode(data,validate=True) for name,data in value['files'].items()}
    require(set(files)==set(value['pins']))
    for name,raw in files.items(): require(sha(raw)==value['pins'][name])
    return files

def verify_runtime(C):
    raw=C.read(RUNTIME/'ai-deployment-manifest.json',mode=0o444)
    require(sha(raw)==MANIFEST_SHA,'STUDIO_RUNTIME_CHANGED')
    manifest=json.loads(raw)
    require(manifest['executionId']==C.ID and manifest['destination']==str(RUNTIME) and manifest['newTemplateSha256']==TEMPLATE_SHA)
    for name,pin in manifest['files'].items():
        path=PurePosixPath(name)
        require(not path.is_absolute() and path.as_posix()==name and '..' not in path.parts and '\\' not in name)
        content=C.read(RUNTIME/name,mode=0o444)
        require(len(content)==pin['bytes'] and sha(content)==pin['sha256'],'STUDIO_RUNTIME_FILE_CHANGED')
    return manifest

def snapshot(C):
    import pwd
    raw=C.read(Path('/var/lib/ido-mobile-candidate-v1/state.json'),limit=16384,owners=(0,pwd.getpwnam('ecs-user').pw_uid),mode=0o600)
    state=json.loads(raw)
    require(state['format']=='ido-linux-supervisor-state-v1' and state['executionId']==C.ID
        and state['runtimeTemplateSha256']==TEMPLATE_SHA and state['status']=='ready' and state['pending'] is None,'STUDIO_RUNTIME_NOT_READY')
    cid=state['resources']['container']['api']; require(re.fullmatch('[a-f0-9]{64}',cid) is not None)
    observed=C.inspect('container',cid)
    require(observed['Id']==cid and observed['Image']==IMAGE and observed['State']['Running'] is True
        and observed['Config']['Labels'].get('io.ido.mobile-candidate-deployment')==C.ID
        and observed['Config']['Labels'].get('io.ido.mobile-candidate-role')=='api','STUDIO_CONTAINER_CHANGED')
    mounts=[m for m in observed['Mounts'] if m['Destination']=='/candidate-start.mjs']
    require(len(mounts)==1 and mounts[0]['Type']=='bind' and mounts[0]['RW'] is False
        and mounts[0]['Source']==str(RUNTIME/'release'/C.ID/'api-start.mjs'),'STUDIO_LAUNCHER_CHANGED')
    return raw,cid

def dispatch(C, files, cid):
    secret=None; frame=bytearray(); raw=bytearray()
    try:
        secret=C.credentials(); frame=secret.frame('api')
        model_files={name:base64.b64encode(data).decode() for name,data in files.items() if name=='manifest.json' or name.startswith('assets/')}
        require(len(model_files)==5)
        raw=bytearray(C.canonical(dict(frame=frame.decode('ascii'),files=model_files)))
        invoke="\nsetTimeout(()=>process.exit(124),190000).unref();run(process.stdin).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.log(JSON.stringify({status:'studio-model-import-unconfirmed',automaticRetry:false}));process.exitCode=1;});"
        result=json.loads(C.docker(['exec','-i','--user','1000:1000',cid,'node','--input-type=module','-e',files['import.mjs'].decode()+invoke],raw,timeout=200,limit=4096))
        require(result['status']=='studio-models-imported' and result['batchId']==BATCH and result['modelCount']==4
            and result['generationCalls']==0 and result['userCreditCharges']==0 and type(result['moderationPosts']) is int
            and 0<=result['moderationPosts']<=4,'STUDIO_IMPORT_UNCONFIRMED')
        return result
    finally:
        frame[:]=b'\0'*len(frame); raw[:]=b'\0'*len(raw)
        if secret is not None: secret.close()

def execute(C, files):
    C.target(); os.umask(0o077)
    verify_runtime(C)
    initial=C.read(C.PRIVATE/'progress.json',mode=0o600)
    lease=C.Progress(json.loads(initial)['manifestSha256'])
    try:
        require(C.read(C.PRIVATE/'progress.json',mode=0o600)==initial)
        before,cid=snapshot(C)
        folder=C.PRIVATE/'studio-models-20261008-v1'
        if not folder.exists(): folder.mkdir(mode=0o700)
        C.directory(folder)
        # Unknown dispatch outcomes are inspected, never blindly repeated.
        if (folder/'complete.json').exists():
            result=json.loads(C.read(folder/'complete.json',mode=0o600));require(result['batchId']==BATCH)
            return dict(status='studio-model-import-already-recorded',batchId=BATCH,modelCount=4,automaticRetry=False)
        require(not (folder/'dispatch.json').exists(),'STUDIO_IMPORT_ALREADY_DISPATCHED')
        # The verified current runtime owns the two credential parsers; no stale runtime modules are loaded.
        C.OLD=RUNTIME; C.DEST=RUNTIME
        C.write_new(folder/'dispatch.json',C.canonical(dict(batchId=BATCH,maximumReviews=4,containerId=cid)),0o600)
        result=dispatch(C,files,cid)
        require(snapshot(C)==(before,cid),'STUDIO_RUNTIME_CHANGED_DURING_IMPORT')
        require(C.read(C.PRIVATE/'progress.json',mode=0o600)==initial)
        C.write_new(folder/'complete.json',C.canonical(result),0o600)
        return {**result,'mobileBuilds':0,'serviceActions':0}
    finally: lease.close()

def main():
    require(sys.argv[1:]==['import-studio-models'],'STUDIO_IMPORT_ACTION_REQUIRED')
    files=payload()
    C=types.ModuleType('studio_import_common');C.__file__=str(RUNTIME/'operations/deployment-common.py')
    exec(compile(files['deployment-common.py'],C.__file__,'exec'),C.__dict__)
    return execute(C,files)

if __name__=='__main__':
    try: print(json.dumps(main(),ensure_ascii=False))
    except Exception as error:
        value=str(error);code=value if re.fullmatch('[A-Z0-9_]{1,100}',value) else 'STUDIO_IMPORT_UNCONFIRMED'
        print(json.dumps(dict(status='studio-model-import-unconfirmed',code=code,automaticRetry=False,mobileBuilds=0)));sys.exit(1)
