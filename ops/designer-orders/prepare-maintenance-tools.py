"""Package committed public maintenance source only; no app/image/mobile build."""
import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile


def main():
    repo = Path(__file__).resolve().parents[2]
    if len(sys.argv) != 2:
        raise ValueError('DESIGNER_TOOLS_OUTPUT_REQUIRED')
    output = (repo / sys.argv[1]).resolve()
    if not output.is_relative_to(repo / '.tmp') or output.exists():
        raise ValueError('DESIGNER_TOOLS_OUTPUT_REFUSED')
    def git(*args):
        return subprocess.run(['git', *args], cwd=repo, check=True, capture_output=True).stdout.decode().strip()
    if git('status', '--porcelain', '--untracked-files=normal'):
        raise ValueError('DESIGNER_TOOLS_COMMITTED_SOURCE_REQUIRED')
    commit = git('rev-parse', 'HEAD')
    path = Path(__file__).with_name('maintenance-installation.py')
    spec = importlib.util.spec_from_file_location('maintenance_inventory', path)
    inventory = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(inventory)
    files = {name: (repo / 'ops' / name).read_bytes().replace(b'\r\n', b'\n') for name in sorted(inventory.FILES)}
    pin = lambda raw: dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
    manifest = dict(format='ido-designer-maintenance-tools-v1', sourceCommit=commit,
                    files={name: pin(raw) for name, raw in files.items()})
    raw_manifest = json.dumps(manifest, sort_keys=True, separators=(',', ':')).encode()
    files[inventory.MANIFEST] = raw_manifest
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('xb') as target, gzip.GzipFile(filename='', mode='wb', fileobj=target, mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode='w|', format=tarfile.USTAR_FORMAT) as archive:
            for name, raw in sorted(files.items()):
                info = tarfile.TarInfo(name)
                info.size, info.mode, info.mtime = len(raw), 0o444, 0
                archive.addfile(info, io.BytesIO(raw))
    print(json.dumps(dict(sourceCommit=commit, manifest=pin(raw_manifest), archive=pin(output.read_bytes()),
        verifier=pin(files['designer-orders/maintenance-installation.py']),
        entry=pin(files['designer-orders/maintenance-host-entry.py']), files=len(files))))


if __name__ == '__main__':
    main()
