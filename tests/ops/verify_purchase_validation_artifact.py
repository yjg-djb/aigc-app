"""Audit exported bytes + actual frozen imports in disposable offline Linux.

No Docker daemon, credentials or server calls. Crypto is import-only here; an
explicit failing shim prevents accidental use in this source-loading audit.
"""
import gzip
import hashlib
import json
from pathlib import Path
import sys
import types


def sha(raw):return hashlib.sha256(raw).hexdigest()


def load(raw,path):
    m=types.ModuleType(path.stem);m.__file__=str(path)
    exec(compile(raw,str(path),'exec'),m.__dict__)
    return m


def main():
    delivery,completion,edge=map(Path,sys.argv[1:])
    report=json.loads((delivery/'handoff.json').read_bytes())
    packed=(delivery/'purchase-live-validation.py.gz').read_bytes();raw=gzip.decompress(packed)
    assert len(packed)==report['archiveBytes'] and sha(packed)==report['archiveSha256']
    assert sha(raw)==report['scriptSha256']
    entry=load(raw,Path('/isolated/purchase-live-validation.py'))
    assert entry.SOURCE_COMMIT==report['sourceCommit'] and entry.PATCH_SHA==report['validationSources']
    def stage(path,raw):
        path.parent.mkdir(parents=True,exist_ok=True)
        with path.open('xb') as f:f.write(raw)
        path.chmod(0o400)
    edge_raw=gzip.decompress((edge/'purchase-edge-repair.py.gz').read_bytes())
    stage(entry.EDGE_RUNNER,edge_raw)
    R=load(entry.pinned_runner(entry.EDGE_RUNNER,entry.EDGE_SHA),entry.EDGE_RUNNER)
    stage(R.ORIGINAL,gzip.decompress((completion/'purchase-complete.py.gz').read_bytes()))
    original=load(R.read_original(),R.ORIGINAL)
    for name in ('cryptography','cryptography.hazmat','cryptography.hazmat.primitives',
                 'cryptography.hazmat.primitives.ciphers','cryptography.hazmat.primitives.ciphers.aead'):
        sys.modules[name]=types.ModuleType(name)
    class CryptoNotExercised:
        def __init__(self,*a,**kw):raise AssertionError('not part of source-loading audit')
    sys.modules['cryptography.hazmat.primitives.ciphers.aead'].AESGCM=CryptoNotExercised
    previous=original.module('fixture_previous',original.PREVIOUS_SOURCE)
    Path('/srv/ido-mobile-candidate-v1').mkdir(parents=True)
    previous.stage()  # Establish historical SOURCE FILES in disposable tmpfs only.
    before,root,verify,E,backup=original.prepare()
    def sources():return {str(p):sha(p.read_bytes()) for d in (before,root) for p in d.rglob('*') if p.is_file()}
    snapshot=sources()
    old_phase=E.F.PH.PhaseBoundary
    assert not hasattr(old_phase,'live_plan')
    S=entry.install_validation(E,root)
    assert E.F.PH is E.A.P and E.F.PH.PhaseBoundary is not old_phase
    assert hasattr(E.F.PH.PhaseBoundary,'live_plan') and E.F.S is S
    assert callable(S.failure_report)
    for name in entry.PATCHES:
        assert sha(entry.PATCHES[name].encode())==entry.PATCH_SHA[name]
        # Confirm this actually replaces different historical source in memory.
        assert (root/'host/ops/designer-orders'/name).read_text()!=entry.PATCHES[name]
    image='sha256:99fd3afdf5fe15a91d35dd9fe2a25240a9161d60a1c4aa3cb86e53561d73d6a7'
    assert E.I.IMAGE==image and S.D.AFTER==str(R.OLD)
    assert E.I.RECEIPT_SHA=='87b5c683f451fb7386be7853a291d8a6d470448ca6afd101608c4cc4e024a3c9'
    assert E.I.MANIFEST=='53f8afbdb84a2102a0a58e40b29608f72afe8310196fc6c88663256a6f25f49c'
    assert S.R.ID==E.F.PH.P.R.ID==E.A.S.R.ID
    assert S.R.AUTHORITY==E.F.PH.P.R.AUTHORITY==E.A.S.R.AUTHORITY
    files=R.payload()
    assert sha(files['runtime/linux-runtime-template.json'])==entry.TEMPLATE_SHA
    assert sha(files['ai-deployment-manifest.json'])==R.MANIFEST_SHA
    state=dict(format='ido-linux-supervisor-state-v1',executionId=S.R.ID,authoritySha256=S.R.AUTHORITY,
        runtimeTemplateSha256=entry.TEMPLATE_SHA,revision=3235,status='stopped',pending=None,
        resources=dict(container={},network={},volume={r:'ido-mobile-candidate-v1-'+S.R.ID+'-'+r for r in ('app-db','identity-db')}))
    runtime=load(files['runtime/linux-runtime.py'],R.TARGET/'runtime/linux-runtime.py')
    assert sha(runtime.canonical(state)+b'\n')==entry.STATE_SHA
    assert sources()==snapshot and verify()
    # A corrupted validation source refuses before installing either module.
    E2=types.SimpleNamespace(F=types.SimpleNamespace(S='old',PH='old'),A=types.SimpleNamespace(P='old'))
    name='purchase-phase-boundary.py';saved=entry.PATCHES[name];entry.PATCHES[name]+='\n'
    try:entry.install_validation(E2,root)
    except ValueError:pass
    else:raise AssertionError('corrupt patch accepted')
    finally:entry.PATCHES[name]=saved
    assert E2.F.S==E2.F.PH==E2.A.P=='old'
    command=(delivery/'执行校验修复接续.txt').read_text()
    assert report['archiveSha256'] in command and report['scriptSha256'] in command
    compile(command.split("<<'IDO_PURCHASE_LIVE_VALIDATION'\n",1)[1].split('\nIDO_PURCHASE_LIVE_VALIDATION',1)[0],'<launcher>','exec')
    assert 'systemd-run' not in (delivery/'查看接续进度.txt').read_text()
    print(json.dumps(dict(status='purchase-validation-artifact-verified',sourceCommit=entry.SOURCE_COMMIT,
        sourceFilesUnchanged=len(snapshot),runtimeFiles=len(files),completionAndAdmissionPatched=True,
        stateDigestReconstructed=True,serverExecuted=False,servicesStarted=0,databaseWrites=0,cryptoExercised=False)))


if __name__=='__main__':main()
