"""Mainline management web source export (committed blobs only) for build-purchase-management.mjs.

Writes a verified source directory in the purchase-source-delivery format the reviewed builder accepts.
Never builds images or deploys. The consumer APP (apps/mobile) is not part of this source.
"""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess

ROOT = Path(__file__).resolve().parents[2]
PATHS = ('src', 'clients', 'server', 'management.html', 'vite.config.ts', 'package.json', 'pnpm-lock.yaml',
         'tsconfig.app.json', 'tsconfig.server.json', 'scripts/verify-bundle-budget.mjs',
         # 2026-11-04: the management build checks its scoped Tailwind scan list (absent in older commits; ls-tree skips it).
         'scripts/management-css-sources.mjs')
MANIFEST = 'purchase-source-manifest.json'


def require(ok, code='MAINLINE_WEB_REFUSED'):
    if not ok: raise ValueError(code)


def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()
def pin(raw): return dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
def git(*args): return subprocess.check_output(['git', *args], cwd=ROOT)


def safe(name):
    path = PurePosixPath(name)
    require(not path.is_absolute() and path.as_posix() == name and '\\' not in name and ':' not in name
            and not any(p in ('..', '.', '') or p.startswith('.env') for p in path.parts), 'MAINLINE_WEB_PATH')
    return name


def assemble(commit):
    commit = git('rev-parse', '--verify', commit + '^{commit}').decode().strip()
    files = {}
    for row in filter(None, git('ls-tree', '-r', '-z', commit, '--', *PATHS).split(b'\0')):
        metadata, name = row.split(b'\t', 1)
        mode, kind, oid = metadata.split()
        require(mode in (b'100644', b'100755') and kind == b'blob', 'MAINLINE_WEB_MODE')
        files[safe(name.decode())] = git('cat-file', 'blob', oid.decode())
    require('management.html' in files and 'src/management.tsx' in files and not any(n.startswith('apps/') for n in files), 'MAINLINE_WEB_SCOPE')
    manifest = dict(format='ido-purchase-source-delivery-v1', baselineSourceCommit=commit, pricingSourceCommit=commit, mainlineSourceCommit=commit,
                    files={n: pin(b) for n, b in sorted(files.items())}, deploymentReady=False, imagesBuilt=0, mobileBuilds=0)
    files[MANIFEST] = canonical(manifest)
    return files, commit


def prepare(commit, directory):
    files, commit = assemble(commit)
    out = Path(directory); out.mkdir(parents=True)  # Refuse an existing or partial export.
    for name, raw in files.items():
        target = out / name; target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as stream: stream.write(raw)
    return dict(sourceCommit=commit, sourceManifest=pin(files[MANIFEST]), files=len(files))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('commit'); parser.add_argument('directory')
    args = parser.parse_args(); print(json.dumps(prepare(args.commit, args.directory)))
