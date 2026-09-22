"""Stage the fixed public candidate atomically; never select or start it.

The verified host loader supplies common and archive bytes after target checks.
No credential reads, image builds, database writes or service commands.
"""
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import tarfile

DEST = Path('/srv/ido-mobile-candidate-v1/designer-orders-0138-review-20260922-v1')
MANIFEST = '44364a0d941142a455d5ad9170d1a88b6d976d11365e667fea5f58b411fa71bd'
ARCHIVE = '8c80f9cc4be9956bcc6a20cb08532df6826518b1bdc2807cee0f1a2be8db20d6'
STAGING = DEST.with_name('.designer-orders-' + MANIFEST[:16] + '.staging')


def require(value):
    if value is not True:
        raise ValueError('DESIGNER_DELIVERY_STAGE_REFUSED')


def stage(common, raw):
    require(os.geteuid() == 0 and isinstance(raw, bytes) and len(raw) == 3402861
            and hashlib.sha256(raw).hexdigest() == ARCHIVE)
    files = {}
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:gz') as archive:
        members = archive.getmembers()
        require(len(members) == 85)
        for member in members:
            name = PurePosixPath(member.name)
            require(member.isfile() and not member.issparse() and not member.linkname
                    and not name.is_absolute() and '..' not in name.parts
                    and name.as_posix() == member.name and '\\' not in member.name
                    and ':' not in member.name and member.name not in files
                    and 0 < member.size <= 4 * 1024 * 1024)
            files[member.name] = archive.extractfile(member).read(member.size + 1)
            require(len(files[member.name]) == member.size)
    manifest_raw = files['ai-deployment-manifest.json']
    require(hashlib.sha256(manifest_raw).hexdigest() == MANIFEST)
    manifest = json.loads(manifest_raw)
    require(manifest['executionId'] == common.ID and manifest['destination'] ==
            '/srv/ido-mobile-candidate-v1/designer-orders-0138-review-20260922-v1'
            and set(files) == {'ai-deployment-manifest.json', *manifest['files']})
    for name, pin in manifest['files'].items():
        require(pin == dict(bytes=len(files[name]), sha256=hashlib.sha256(files[name]).hexdigest()))
    common.directory(DEST.parent)

    def verify(folder):
        common.directory(folder)
        actual = set()
        for parent, dirs, names in os.walk(folder, followlinks=False):
            for child in dirs:
                common.directory(Path(parent) / child)
            actual.update((Path(parent) / name).relative_to(folder).as_posix() for name in names)
        require(actual == set(files))
        for name, content in files.items():
            require(common.read(folder / name, mode=0o444) == content)
        common.directory(folder / 'admission')
        require(list((folder / 'admission').iterdir()) == [])

    if DEST.exists() or DEST.is_symlink():
        verify(DEST)
        return {'status': 'candidate-staged', 'manifestSha256': MANIFEST, 'serviceSelected': False}
    STAGING.mkdir(mode=0o755, exist_ok=True)
    common.directory(STAGING)
    for name, content in files.items():
        path = STAGING / name
        path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        common.write_new(path, content, 0o444)
    (STAGING / 'admission').mkdir(mode=0o755, exist_ok=True)
    verify(STAGING)
    for parent, dirs, _ in os.walk(STAGING, topdown=False):
        common.fsync_directory(Path(parent))
    require(not DEST.exists() and not DEST.is_symlink())
    os.rename(STAGING, DEST)
    common.fsync_directory(DEST.parent)
    verify(DEST)
    return {'status': 'candidate-staged', 'manifestSha256': MANIFEST, 'serviceSelected': False}
