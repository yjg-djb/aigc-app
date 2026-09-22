"""Prepare a public operations source archive. Never builds/uploads an app."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]


def main():
    if sys.argv[1:] != ['--source-only']:
        raise ValueError('SOURCE_ONLY_REQUIRED')
    spec = importlib.util.spec_from_file_location('account_executor',ROOT/'ops/management/password-account-executor.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    source = subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
    dirty = subprocess.check_output(['git','status','--porcelain','--',*module.FILES],cwd=ROOT,text=True)
    if dirty.strip(): raise ValueError('COMMITTED_DELIVERY_SOURCES_REQUIRED')
    parent = ROOT/'.tmp/business-release'; parent.mkdir(parents=True,exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix='password-account-delivery-',dir=parent))
    tree = folder/'public'; tree.mkdir()
    files = {}
    for name in module.FILES:
        raw = (ROOT/name).read_bytes().replace(b'\r\n',b'\n')
        path = tree/name; path.parent.mkdir(parents=True,exist_ok=True); path.write_bytes(raw)
        files[name] = {'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()}
    descriptor = json.dumps({'format':'ido-password-account-maintenance-v1','files':files},sort_keys=True,separators=(',',':')).encode()+b'\n'
    (tree/'delivery.json').write_bytes(descriptor)
    archive = folder/'password-account-maintenance-20260922-v1.tar.gz'
    with tarfile.open(archive,'w:gz') as stream:
        for name in sorted([*files,'delivery.json']):
            path = tree/name
            item = stream.gettarinfo(str(path),arcname=name)
            item.uid=item.gid=0; item.uname=item.gname='root'; item.mode=0o644
            with path.open('rb') as raw: stream.addfile(item,raw)
    result = {'sourceCommit':source,'archive':str(archive),'bytes':archive.stat().st_size,
        'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),
        'deliverySha256':hashlib.sha256(descriptor).hexdigest(),'files':len(files)+1,
        'installationDestination':'/srv/ido-mobile-candidate-v1/password-account-maintenance-20260922-v1',
        'packageBuild':False,'containsCredentials':False}
    (folder/'source-delivery.json').write_text(json.dumps(result,indent=2))
    print(json.dumps(result))


if __name__=='__main__': main()
