"""Export pinned purchase sources only; never build images, install or deploy."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[2]
BASE = '277bd84b02adfa2719cbadf9a448665c9f24b8bd'
SCOPES = 'badf36a46d2238a7d8a3d79b1f7cb69a8cd29a0a'
# Scope JSON was committed separately from the tested business source.
SCOPE_COMMIT = '315fdd3d775d3d88b467e5e00c6c2579a14c5a18'
WORKER = 'ec046bd0408275b8c81c71293a1705305036b9a8'
MAINTENANCE = (
    'purchase-entry.ts', 'purchase-input.ts', 'purchase-channel.ts', 'purchase-maintenance.ts',
    'purchase-worker.py', 'purchase-host.py', 'purchase-journal.py',
    'maintenance-channel.py', 'maintenance-backup.py', 'maintenance-readback.ts',
    'maintenance-migration.ts', 'atomic-migration.ts',
)
SUPPORT = ('package.json', 'pnpm-lock.yaml', 'management.html', 'vite.config.ts',
           'tsconfig.server.json', 'tsconfig.app.json', 'src/vite-env.d.ts',
           'scripts/verify-bundle-budget.mjs')
MANIFEST = 'purchase-source-manifest.json'


def require(ok, code):
    if not ok:
        raise ValueError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()


def pin(raw):
    return dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())


def safe_name(name):
    path = PurePosixPath(name)
    require(not path.is_absolute() and path.as_posix() == name and '\\' not in name
            and not any(p in ('..', '.', '') or p.startswith('.env') for p in path.parts), 'UNSAFE_SOURCE_PATH')
    return name


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def export(commit, paths):
    rows = git('ls-tree', '-r', '-z', commit, '--', *paths).split(b'\0')
    entries = []
    for row in filter(None, rows):
        metadata, name = row.split(b'\t', 1)
        mode, kind, oid = metadata.split()
        require(mode == b'100644' and kind == b'blob', 'SOURCE_MODE')
        entries.append((safe_name(name.decode()), oid))
    # Read Git blobs, not archive/checkout filters which can convert LF on Windows.
    raw = subprocess.check_output(['git', 'cat-file', '--batch'], cwd=ROOT,
                                  input=b''.join(oid + b'\n' for _, oid in entries))
    result = {}
    cursor = 0
    for name, oid in entries:
        end = raw.index(b'\n', cursor)
        found_oid, kind, size = raw[cursor:end].split()
        require(found_oid == oid and kind == b'blob' and name not in result, 'BLOB_RESPONSE')
        cursor = end + 1
        result[name] = raw[cursor:cursor + int(size)]
        cursor += int(size)
        require(raw[cursor:cursor + 1] == b'\n', 'BLOB_LENGTH')
        cursor += 1
    require(cursor == len(raw), 'BLOB_TRAILING_DATA')
    return result


def assemble():
    scopes = export(SCOPE_COMMIT, ['ops/designer-workspace/purchase-runtime-scope.json',
                                  'ops/designer-workspace/purchase-pricing-scope.json'])
    runtime_raw = scopes['ops/designer-workspace/purchase-runtime-scope.json']
    runtime = json.loads(runtime_raw)
    pricing = json.loads(scopes['ops/designer-workspace/purchase-pricing-scope.json'])
    require(runtime['baselineSourceCommit'] == BASE and pricing['sourceCommit'] == SCOPES
            and pin(runtime_raw)['sha256'] == 'd1139dd0b21ce659713b07d98cde4e2c51ce031e81036d72894b872631718267'
            and pricing['purchaseRuntimeScope']['sha256'] == '7a037b12176c5cc1e6493daa4d10e26d431af93c8379ec4e85b1330dd5205a1d'
            and pin(runtime_raw.replace(b'\n', b'\r\n'))['sha256'] == pricing['purchaseRuntimeScope']['sha256'], 'SCOPE_BINDING')
    # Prefix exports contain complete API and Web source trees, not partial imports.
    files = export(BASE, ['server', 'src', 'clients', *[p for p in SUPPORT if not p.startswith('src/')]])
    origins = {name: BASE for name in files}
    groups = [(runtime['purchaseSourceCommit'], runtime['files'], 17),
              (SCOPES, pricing['serverFiles'], 4), (SCOPES, pricing['webSourceFiles'], 7)]
    replaced = set()
    for commit, entries, count in groups:
        require(len(entries) == count, 'PATCH_COUNT')
        patches = export(commit, [entry['path'] for entry in entries])
        require(set(patches) == {entry['path'] for entry in entries}, 'PATCH_MEMBERSHIP')
        for entry in entries:
            name = safe_name(entry['path'])
            require(name not in replaced and pin(patches[name])['sha256'] == entry['sha256'], 'PATCH_HASH')
            replaced.add(name)
            files[name], origins[name] = patches[name], commit
    for name in ('package.json', 'pnpm-lock.yaml'):
        require(export(SCOPES, [name])[name] == files[name], 'DEPENDENCIES_CHANGED')
    maintenance = export(WORKER, ['ops/designer-orders/' + name for name in MAINTENANCE])
    require(len(maintenance) == len(MAINTENANCE), 'MAINTENANCE_MEMBERSHIP')
    files.update(maintenance)
    origins.update({name: WORKER for name in maintenance})
    files.update(scopes)
    origins.update({name: SCOPE_COMMIT for name in scopes})
    require(sum(name.startswith('server/') for name in files) == 536, 'SERVER_TREE_COUNT')
    manifest = dict(format='ido-purchase-source-delivery-v1', baselineSourceCommit=BASE,
        scopeCommit=SCOPE_COMMIT, purchaseSourceCommit=runtime['purchaseSourceCommit'],
        pricingSourceCommit=SCOPES, maintenanceSourceCommit=WORKER,
        historicalScopeReferenceEncoding='Phase57 reference used CRLF; delivery preserves exact LF Git blob',
        serverPatchCount=21, webPatchCount=7, maintenanceFiles=len(maintenance),
        files={name: dict(**pin(raw), sourceCommit=origins[name]) for name, raw in sorted(files.items())},
        deploymentReady=False, imagesBuilt=0, mobileBuilds=0,
        limitations=['Source delivery only; no executable host orchestration or server images',
            'Web artifacts require a separate build with explicit public environment',
            'Actual configuration, writer boundary and fresh backup/restore remain required'])
    files[MANIFEST] = canonical(manifest)
    return files


def verify(directory):
    directory = Path(directory)
    require(directory.is_dir() and not directory.is_symlink(), 'SOURCE_DIRECTORY')
    expected = assemble()
    found = set()
    for path in directory.rglob('*'):
        require(not path.is_symlink(), 'SOURCE_SYMLINK')
        if path.is_dir():
            continue
        name = path.relative_to(directory).as_posix()
        require(name in expected and path.read_bytes() == expected[name], 'SOURCE_BYTES_CHANGED')
        found.add(name)
    require(found == set(expected), 'SOURCE_FILE_MISSING')
    return pin(expected[MANIFEST])


def tar_bytes(files):
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, mode='wb', filename='', mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode='w', format=tarfile.USTAR_FORMAT) as archive:
            for name, raw in sorted(files.items()):
                safe_name(name)
                info = tarfile.TarInfo(name)
                info.size, info.mode, info.mtime = len(raw), 0o644, 0
                archive.addfile(info, io.BytesIO(raw))
    return stream.getvalue()


def prepare(directory):
    files = assemble()
    directory = Path(directory)
    directory.mkdir()  # Refuse existing delivery, including partial ones.
    source = directory / 'source'
    source.mkdir()
    for name, raw in files.items():
        target = source / safe_name(name)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as output:
            output.write(raw)
    verify(source)
    archive = tar_bytes(files)
    (directory / 'purchase-source.tar.gz').write_bytes(archive)
    receipt = dict(sourceManifest=pin(files[MANIFEST]), archive=pin(archive), files=len(files),
                   deploymentReady=False, mobileBuilds=0, imagesBuilt=0)
    (directory / 'source-receipt.json').write_bytes(canonical(receipt))
    return receipt


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['prepare', 'verify'])
    parser.add_argument('directory')
    args = parser.parse_args()
    print(json.dumps(prepare(args.directory) if args.mode == 'prepare' else verify(args.directory)))
