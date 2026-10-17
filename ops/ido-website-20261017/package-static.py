"""Package only an independent static DIST; never read a repository or deploy.
Usage: python package-static.py DIST OUTPUT_DIRECTORY
"""
from __future__ import annotations
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import tarfile

FORMAT = 'ido-independent-website-v1'
EXTENSIONS = {'.html', '.css', '.js', '.mjs', '.json', '.txt', '.xml', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.avif', '.ico', '.woff', '.woff2', '.ttf', '.otf'}
TEXT_EXTENSIONS = {'.html', '.css', '.js', '.mjs', '.json', '.txt', '.xml', '.svg'}
MAX_FILES, MAX_FILE, MAX_TOTAL = 500, 10 * 1024 * 1024, 40 * 1024 * 1024


def require(ok, code):
    if not ok:
        raise ValueError(code)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')


def capture(root):
    require(root.is_dir() and not root.is_symlink(), 'DIST_NOT_PLAIN_DIRECTORY')
    resolved = root.resolve(strict=True)
    files, total = {}, 0
    for path in sorted(root.rglob('*')):
        metadata = path.lstat()
        name = path.relative_to(root).as_posix()
        parts = PurePosixPath(name).parts
        require(all(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*', part) and not part.startswith('.') for part in parts), 'UNSAFE_STATIC_PATH')
        require(not path.is_symlink() and path.resolve(strict=True).is_relative_to(resolved), 'STATIC_LINK_REJECTED')
        if stat.S_ISDIR(metadata.st_mode):
            continue
        require(stat.S_ISREG(metadata.st_mode) and metadata.st_nlink == 1, 'STATIC_NOT_PLAIN_FILE')
        require(path.suffix.lower() in EXTENSIONS and not name.endswith('.map'), 'NON_STATIC_FILE_REJECTED')
        require(metadata.st_size <= MAX_FILE, 'STATIC_FILE_TOO_LARGE')
        raw = path.read_bytes()
        require(len(raw) == metadata.st_size, 'STATIC_FILE_CHANGED')
        total += len(raw)
        require(total <= MAX_TOTAL and len(files) < MAX_FILES, 'STATIC_BUNDLE_LIMIT')
        require(not re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----', raw), 'PRIVATE_KEY_MARKER_REJECTED')
        if path.suffix.lower() in TEXT_EXTENSIONS:
            text = raw.decode('utf-8')
            require('\x00' not in text, 'BINARY_TEXT_REJECTED')
            if path.suffix.lower() in {'.html', '.css'}:
                require(not re.search(r'''(?:["'=\(])\s*/assets/''', text), 'ROOT_ASSET_URL_REJECTED')
        files[name] = raw
    require('index.html' in files and files['index.html'].strip(), 'INDEX_REQUIRED')
    return files


def assemble(root):
    files = capture(root)
    pins = {name: {'bytes': len(raw), 'sha256': digest(raw)} for name, raw in files.items()}
    contents_digest = digest(canonical(pins))
    manifest = {'format': FORMAT, 'basePath': '/ido/', 'contentSha256': contents_digest,
                'releaseId': 'ido-20261017-' + contents_digest[:16], 'files': pins,
                'serverCodeIncluded': False, 'credentialsIncluded': False, 'deploymentPerformed': False}
    manifest_bytes = canonical(manifest) + b'\n'
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w', format=tarfile.USTAR_FORMAT) as archive:
        entries = {'manifest.json': manifest_bytes, **{'site/' + name: raw for name, raw in files.items()}}
        for name, raw in sorted(entries.items()):
            info = tarfile.TarInfo(name)
            info.size, info.mode, info.mtime, info.uid, info.gid = len(raw), 0o644, 0, 0, 0
            info.uname = info.gname = ''
            archive.addfile(info, io.BytesIO(raw))
    packed = gzip.compress(buffer.getvalue(), compresslevel=9, mtime=0)
    return manifest, manifest_bytes, packed


def package(root, output):
    require(not output.exists(), 'OUTPUT_MUST_BE_NEW')
    require(not output.resolve().is_relative_to(root.resolve()), 'OUTPUT_INSIDE_DIST_REJECTED')
    manifest, raw, packed = assemble(root)
    output.mkdir(parents=True, exist_ok=False)
    archive_name = manifest['releaseId'] + '.tar.gz'
    receipt = {'format': 'ido-independent-website-package-receipt-v1', 'releaseId': manifest['releaseId'],
               'basePath': '/ido/', 'archive': archive_name, 'archiveBytes': len(packed), 'archiveSha256': digest(packed),
               'manifestSha256': digest(raw), 'files': len(manifest['files']), 'totalBytes': sum(item['bytes'] for item in manifest['files'].values()),
               'deploymentReady': False, 'nginxBaselineBound': False, 'serverActionsExecuted': False}
    for name, data in [(archive_name, packed), ('manifest.json', raw), ('package-receipt.json', canonical(receipt) + b'\n')]:
        with (output / name).open('xb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
    return receipt


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dist', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    print(json.dumps(package(args.dist, args.output), ensure_ascii=False, sort_keys=True))
