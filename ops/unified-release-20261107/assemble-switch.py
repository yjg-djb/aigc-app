"""Seal reviewed controller inputs. Does not bind images or create a success receipt locally."""
import base64,gzip,hashlib,json,sys,types
from pathlib import Path
def sha(b):return hashlib.sha256(b).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()
def load(n,b):
    m=types.ModuleType(n);m.__file__='/sealed/'+n;exec(compile(b,m.__file__,'exec'),m.__dict__);return m
def assemble(fixture,commit,out):
    fixture=Path(fixture);out=Path(out);out.mkdir(parents=True,exist_ok=False)
    files={p.relative_to(fixture/'files').as_posix():p.read_bytes() for p in (fixture/'files').rglob('*') if p.is_file()}
    for n,b in files.items():
        if n.endswith('.py'):compile(b,n,'exec')
    D=load('previous-derive.py',files['previous-derive.py']);S=load('previous-switch.py',files['previous-switch.py'])
    old={p.relative_to(fixture/'runtime32').as_posix():p.read_bytes() for p in (fixture/'runtime32').rglob('*') if p.is_file()}
    H=S.host_class(types.SimpleNamespace(Switch=object),D,old,{}, {},None,None,None)
    previous=H.complete_record(None,'after')
    assert previous['manifestSha256']=='b38d5af0c7157bfa56cea897fab162b30ffe7ca3df6fe24684edc12271e66501' and previous['creationReview32Live'] is True
    entry=files.pop('run-unified.py');files.pop('previous-switch.py');files.pop('previous-derive.py')
    value=dict(files={n:base64.b64encode(b).decode() for n,b in files.items()},pins={n:sha(b) for n,b in files.items()},
        previousComplete=previous,imageInputs=json.loads((fixture/'image-inputs.json').read_bytes()))
    raw=canonical(value);text=entry.decode()
    for k,v in dict(BUNDLE=base64.b85encode(gzip.compress(raw,mtime=0)).decode(),BUNDLE_SHA=sha(raw),SOURCE_COMMIT=commit).items():
        marker=k+'=None';assert text.count(marker)==1;text=text.replace(marker,k+'='+repr(v))
    source=text.encode();compile(source,'unified-service-switch.py','exec');packed=gzip.compress(source,mtime=0)
    filename='unified-service-switch-20261107-v2.py.gz';(out/filename).write_bytes(packed)
    report=dict(format='ido-unified-switch-handoff-v1',controllerCommit=commit,filename=filename,archiveBytes=len(packed),archiveSha256=sha(packed),scriptSha256=sha(source),
        imageBindings='read-and-verify-original-root-owned-server-receipt',originalReceiptSha256='0e789e656d863b67a31e69f05d42479f31638504fe96ccf16615f9a4abc8282f',
        sourceCommit='e6a90734c394ceb3b66236c9c619289207a2ab6d',webSourceCommit='24c4d59dc67fed6f196ae970b00685d5d9527761',
        remoteExecutionPending=True,servicesChanged=False,liveDatabaseWrites=0,mobileBuilds=0)
    (out/'switch-handoff.json').write_bytes(json.dumps(report,indent=2).encode()+b'\n')
    (out/'test-entry.py').write_bytes(source)
    (out/'expected-previous-complete.json').write_bytes(canonical(previous))
    print(json.dumps({k:v for k,v in report.items() if k not in ('originalReceiptSha256',)}))
if __name__=='__main__':assemble(*sys.argv[1:])
