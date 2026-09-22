"""Install only the fixed public web successor; never select or start services.

Caller verifies this source and supplies the verified root common module and
pure derivation. Existing live files, credentials, units and databases stay put.
"""
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import tarfile

DEST = Path('/srv/ido-mobile-candidate-v1/management-login-20260922-v1')
MANIFEST = 'b2921a1a9c9834f1fd28ede3ce7058bce770fbdc2628d57dc6a8fbc976163e91'
ARCHIVE = '19be483048a78e3f929b42b50d6bdacf4f12ee5ea7044d986990fb7221317d44'
SIZE = 3415991
THEME = {'theme.properties': 'ido-theme.properties', 'login.ftl': 'ido-login.ftl', 'resources/css/ido-login.css': 'ido-login.css', 'messages/messages_zh_CN.properties': 'ido-messages-zh-CN.properties', 'messages/messages_en.properties': 'ido-messages-en.properties', 'resources/js/ido-login.js': 'ido-login.js'}
STAGING = DEST.with_name('.management-login-' + MANIFEST[:16] + '.staging')


def require(ok):
    if ok is not True:
        raise ValueError('ONBOARDING_WEB_INSTALL_REFUSED')


def unpack(raw):
    require(type(raw) is bytes and len(raw) == SIZE and hashlib.sha256(raw).hexdigest() == ARCHIVE)
    files = {}
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:gz') as archive:
        members = archive.getmembers()
        require(len(members) == 89)
        for member in members:
            name = PurePosixPath(member.name)
            require(member.isfile() and not member.issparse() and not member.linkname
                    and member.mode == 0o444 and member.uid == member.gid == 0
                    and not name.is_absolute() and '..' not in name.parts
                    and str(name) == member.name and '\\' not in member.name and ':' not in member.name
                    and member.name not in files and 0 < member.size <= 4 * 1024 * 1024)
            files[member.name] = archive.extractfile(member).read(member.size + 1)
            require(len(files[member.name]) == member.size)
    raw = files['ai-deployment-manifest.json']
    require(hashlib.sha256(raw).hexdigest() == MANIFEST)
    descriptor = json.loads(raw)
    require(descriptor['destination'] == DEST.as_posix() and set(files) == {'ai-deployment-manifest.json', *descriptor['files']})
    for name, pin in descriptor['files'].items():
        require(pin == {'bytes': len(files[name]), 'sha256': hashlib.sha256(files[name]).hexdigest()})
    return files


def verify(common, files, folder=None):
    # Resolve the fixed delivery binding at call time, including reuse by the
    # phone-theme successor. A captured default would recheck the old runtime.
    if folder is None:
        folder = DEST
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
    return True


def stage(common, raw, derivation):
    require(os.geteuid() == 0)
    common.target()
    files = unpack(raw)
    # Re-derive from the ACTUAL old host files; a manifest alone is insufficient.
    expected = derivation.derive(lambda n: common.read(Path(derivation.BEFORE) / n),
                                lambda n: files['management-web/' + n],
                                lambda n: files['release/34bcd68236c945dcaa6c181b1d505867/'+THEME[n]])
    require(expected == files and derivation.AFTER == str(DEST))
    common.directory(DEST.parent)
    if DEST.exists() or DEST.is_symlink():
        verify(common, files)
    else:
        # Interrupted staging is retained for inspection, never silently erased.
        require(not STAGING.exists() and not STAGING.is_symlink())
        STAGING.mkdir(mode=0o755)
        common.directory(STAGING)
        for name, content in files.items():
            path = STAGING / name
            path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
            common.write_new(path, content, 0o444)
        (STAGING / 'admission').mkdir(mode=0o755)
        verify(common, files, STAGING)
        for parent, _, _ in os.walk(STAGING, topdown=False):
            common.fsync_directory(Path(parent))
        require(not DEST.exists() and not DEST.is_symlink())
        os.rename(STAGING, DEST)
        common.fsync_directory(DEST.parent)
        verify(common, files)
    return {'status': 'onboarding-web-installed-not-selected', 'manifestSha256': MANIFEST,
            'files': len(files), 'servicesStopped': 0, 'databaseWrites': 0, 'admissionOpened': False}
