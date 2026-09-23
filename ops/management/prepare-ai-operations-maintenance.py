"""Create a deterministic committed-source operations bundle; never upload/run."""
import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile

def load(path):
    spec=importlib.util.spec_from_file_location(path.stem,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

def main():
    repo=Path(__file__).resolve().parents[2]
    if len(sys.argv)!=2:raise ValueError('OUTPUT_REQUIRED')
    output=(repo/sys.argv[1]).resolve()
    if not output.is_relative_to(repo/'.tmp') or output.exists():raise ValueError('OUTPUT_REFUSED')
    def git(*args):return subprocess.run(['git',*args],cwd=repo,check=True,capture_output=True).stdout.decode().strip()
    if git('status','--porcelain','--untracked-files=normal'):raise ValueError('COMMITTED_SOURCE_REQUIRED')
    v=load(repo/'ops/designer-orders/maintenance-installation.py')
    load(repo/'ops/management/ai-operations-installation.py').configure(v)
    files={name:((repo/name) if name.startswith('server/') else(repo/'ops'/name)).read_bytes().replace(b'\r\n',b'\n') for name in sorted(v.FILES)}
    pin=lambda raw:dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
    manifest=dict(format=v.FORMAT,sourceCommit=git('rev-parse','HEAD'),files={name:pin(raw) for name,raw in files.items()})
    files[v.MANIFEST]=json.dumps(manifest,sort_keys=True,separators=(',',':')).encode()
    output.parent.mkdir(parents=True,exist_ok=True)
    with output.open('xb') as target,gzip.GzipFile(filename='',mode='wb',fileobj=target,mtime=0) as compressed:
        with tarfile.open(fileobj=compressed,mode='w|',format=tarfile.USTAR_FORMAT) as archive:
            for name,raw in sorted(files.items()):
                info=tarfile.TarInfo(name);info.size=len(raw);info.mode=0o444;info.mtime=0;archive.addfile(info,io.BytesIO(raw))
    print(json.dumps(dict(sourceCommit=manifest['sourceCommit'],archive=pin(output.read_bytes()),manifest=pin(files[v.MANIFEST]),
        installer=pin(files['designer-orders/maintenance-installation.py']),configuration=pin(files['management/ai-operations-installation.py']),
        entry=pin(files['management/ai-operations-maintenance-entry.py']),files=len(files),destination=str(v.ROOT))))

if __name__=='__main__':main()
