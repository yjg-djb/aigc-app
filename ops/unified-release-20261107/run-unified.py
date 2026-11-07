"""Sealed review33 operator entry. Images bind only after reading the original server receipt."""
import base64,gzip,hashlib,json,os,re,sys,types
from pathlib import Path
BUNDLE=None
BUNDLE_SHA=None
SOURCE_COMMIT=None

def require(ok,code='UNIFIED_ENTRY_REFUSED'):
    if ok is not True:raise ValueError(code)
def sha(b):return hashlib.sha256(b).hexdigest()
def load(name,raw,path):
    m=types.ModuleType(name);m.__file__=str(path);exec(compile(raw,str(path),'exec'),m.__dict__);return m
def payload():
    raw=gzip.decompress(base64.b85decode(BUNDLE));require(sha(raw)==BUNDLE_SHA,'UNIFIED_BUNDLE_CHANGED')
    value=json.loads(raw);files={n:base64.b64decode(v,validate=True) for n,v in value['files'].items()}
    require(set(files)==set(value['pins']) and all(sha(b)==value['pins'][n] for n,b in files.items()),'UNIFIED_FILE_CHANGED')
    return value,files

def verify_images(C,D,value,files):
    B=load('unified_images',files['build-images.py'],'/sealed-unified/build-images.py')
    R=load('unified_receipt_check',files['receipt.py'],'/sealed-unified/receipt.py')
    receipt=R.verified_receipt(value['imageInputs'])
    require(receipt==value['imageReceipt'],'UNIFIED_RECEIPT_CHANGED_DURING_SWITCH')
    require(B.API_PARENT==D.OLD_IMAGE and B.AGENT_PARENT==D.OLD_AGENT_IMAGE,'UNIFIED_IMAGE_BASE_CHANGED')
    images={n:C.inspect('image',n) for n in (D.IMAGE,D.AGENT_IMAGE,D.OLD_IMAGE,D.OLD_AGENT_IMAGE)}
    require(all(images[n]['Id']==n for n in images),'UNIFIED_IMAGE_MISSING')
    for role,old,new,entry,args in (
        ('api',D.OLD_IMAGE,D.IMAGE,'node',['/app/verify-unified-image.mjs',value['imageInputs']['api']['sourceSha256']]),
        ('agent',D.OLD_AGENT_IMAGE,D.AGENT_IMAGE,'python',['-I','-B','/app/verify-unified-agent.py','successor'])):
        B.verify_successor(images[old],images[new],value['imageInputs'][role]['labels'])
        raw=C.transient(['run','--rm','--pull=never','--network=none','--read-only','--cap-drop=ALL',
            '--security-opt=no-new-privileges','--user=1000:1000','--memory=512m','--pids-limit=128',
            '--label','io.ido.ai-maintenance-execution='+D.ID,'--entrypoint='+entry,new,*args],new,timeout=180,limit=16384)
        require(D.canonical(json.loads(raw))==D.canonical(receipt[role+'Proof']),'UNIFIED_IMAGE_PROOF_CHANGED')

def prepare(value,files):
    R=load('unified_receipt',files['receipt.py'],'/sealed-unified/receipt.py')
    receipt=R.verified_receipt(value['imageInputs'])
    D=load('unified_derive',files['derive-unified.py'],'/sealed-unified/derive-unified.py')
    D.CORE=load('unified_core_derive',files['core-derive.py'],'/sealed-unified/core-derive.py');D.bind(receipt)
    value={**value,'imageReceipt':receipt}
    E=load('unified_entry_helpers',files['entry-review32.py'],__file__)
    schema=load('unified_schema',files['schema.py'],'/sealed-unified/schema.py')
    schema.INSTALL,schema.VERIFY,schema.INPUTS=files['install.sql'],files['verify.sql'],json.loads(files['migration-inputs.json'])
    original_load=E.load
    def components(name,raw,path):
        if name=='mainline_base':
            before=b"self.live_review() == self.intent['review']";after=b'self.live_review() == self.expected_review()'
            require(raw.count(before)==1,'UNIFIED_BASE_START_CHECK_CHANGED');raw=raw.replace(before,after)
        m=original_load(name,raw,path)
        if name=='mainline_switch':
            m.PREVIOUS_COMPLETE=value['previousComplete'];m.SCHEMA=schema
            m.RETRY=load('unified_retry',files['retry.py'],'/sealed-unified/retry.py')
            original=m.host_class
            def factory(*a,**k):
                schema.DB=m.DATABASE
                return original(*a,**k)
            m.host_class=factory
        return m
    E.load=components;E.verify_images=verify_images
    return D,E,value

def main(action):
    require(action in ('preflight-creation-review33','switch-creation-review33-service','prune-creation-review33'),'UNIFIED_ACTION_REQUIRED')
    import resource
    resource.setrlimit(resource.RLIMIT_CORE,(0,0));os.umask(0o077)
    value,files=payload();D,E,value=prepare(value,files)
    common=files['deployment-common.py']
    if action=='prune-creation-review33':
        old=b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir='/run') as config:\n"
        require(common.count(old)==1,'UNIFIED_RETENTION_TMPDIR');common=common.replace(old,old.replace(b'dir=\'/run\'',b'dir=PRIVATE'))
    C=load('unified_common',common,Path(D.BEFORE)/'operations/deployment-common.py');C.target()
    web={n.removeprefix('web/'):b for n,b in files.items() if n.startswith('web/')}
    expected=D.derive(lambda n:C.read(Path(D.BEFORE)/n),web.__getitem__)
    value['runtimeManifestSha256']=D.sha(expected['ai-deployment-manifest.json'])
    if action=='preflight-creation-review33':
        # Original root-owned receipt, complete runtime inventory and offline successor proofs.
        verify_images(C,D,value,files)
        E.preflight(C,D,expected,value,files)
        print(json.dumps(dict(status='unified-preflight-passed',originalReceiptVerified=True,
            imageSourceCommit=D.IMAGE_SOURCE,webSourceCommit=D.SOURCE,runtimeManifestSha256=value['runtimeManifestSha256'],
            servicesChanged=False,liveDatabaseWrites=0,mobileBuilds=0)),flush=True)
        return 0
    if action=='switch-creation-review33-service':
        initial=C.read(C.PRIVATE/'progress.json',mode=0o600);lease=C.Progress(json.loads(initial)['manifestSha256'])
        try:
            require(C.read(C.PRIVATE/'progress.json',mode=0o600)==initial,'UNIFIED_LEASE_CHANGED')
            require(sha(C.read(Path(D.BEFORE)/'operations/deployment-common.py'))==sha(files['deployment-common.py']),'UNIFIED_COMMON_CHANGED')
            E.stage(C,D,expected)
        finally:lease.close()
    host=E.compose(C,D,expected,web,value,files)
    try:
        result=host.maintain() if action=='prune-creation-review33' else host.apply()
        result['controllerCommit']=SOURCE_COMMIT
        print(json.dumps(result,sort_keys=True),flush=True)
        return 0 if result['status'] in ('creation-review33-service-live','creation-review33-retention-complete') else 2
    finally:host.close()

if __name__=='__main__':
    try:
        require(len(sys.argv)==2,'UNIFIED_ARGUMENTS');sys.exit(main(sys.argv[1]))
    except BlockingIOError:
        if len(sys.argv)==2 and sys.argv[1]=='prune-creation-review33':
            print(json.dumps(dict(status='unified-retention-skipped-maintenance-busy')),flush=True);sys.exit(0)
        print(json.dumps(dict(status='unified-switch-refused',code='UNIFIED_MAINTENANCE_BUSY')),flush=True);sys.exit(1)
    except Exception as error:
        value=str(error);safe=value if re.fullmatch('[A-Z0-9_]{1,100}',value) else type(error).__name__
        print(json.dumps(dict(status='unified-switch-refused',code=safe,automaticRetry=False,automaticDatabaseRestore=False,mobileBuilds=0)),flush=True);sys.exit(1)
