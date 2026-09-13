"""Derive/install the management candidate from already staged public assets.

Never migrates, changes units, starts services or creates accounts. Existing
files must match exactly; no overwrite of another candidate is permitted.
"""
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import stat
import types
import zipfile

CONTROL = Path('/srv/ido-mobile-candidate-v1/management-restart-control-20260913-v1')
CONTROL_PIN = '3832b80020c7c9a8ca1b0fb193e3f82abf0cafacff9fabe21b2f31a0ee36a559'
ZIP = Path('/home/ecs-user/ido-management-candidate-20260913-a510a52/management-public-candidate-a510a52.zip')
ZIP_SHA = 'e0a7be3c507bf65c498fd9cabf06d57546e942d1d33a964f1259a0a492f9e2b3'
MANIFEST = 'ea48b99fc5937db9e67ec9046fd7a82af2f48d1ac00b866e7ef399a8add913a0'
INSTALLER = 'a306e6f1d5d96423613f0781a55e6d031eeb61274a08832dbe71ad1bb26b94c9'


def require(value):
    if not value:
        raise ValueError('MANAGEMENT_PREPARATION_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def run(derive, edge_descriptor):
    import os
    import socket
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    for path in (CONTROL, *CONTROL.parents):
        meta = path.lstat()
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0 and not meta.st_mode & 0o022)
    for name in ('delivery.json', 'switch-restartable-baseline.py'):
        meta = (CONTROL / name).lstat()
        require(stat.S_ISREG(meta.st_mode) and meta.st_uid == 0 and meta.st_nlink == 1 and not meta.st_mode & 0o022)
    descriptor_raw = (CONTROL / 'delivery.json').read_bytes()
    require(sha(descriptor_raw) == CONTROL_PIN)
    source = (CONTROL / 'switch-restartable-baseline.py').read_bytes()
    require(json.loads(descriptor_raw)['files']['switch-restartable-baseline.py'] == {'bytes': len(source), 'sha256': sha(source)})
    module = types.ModuleType('management_restart_control')
    module.__file__ = str(CONTROL / 'switch-restartable-baseline.py')
    exec(compile(source, module.__file__, 'exec'), module.__dict__)
    op = module.operator(CONTROL_PIN)
    try:
        op.acquire()
        require(op.progress.value['revision'] == 203 and op.progress.value['phase'] == 'opened')
        op.check()
        C = op.n.C
        # SCP staging files are user-owned, unlike installed root-owned runtime
        # files. Bind one regular-file snapshot by exact bytes/hash, then publish
        # only hash-derived output using the stricter root-only writer below.
        import pwd
        require(ZIP.resolve() == ZIP)
        fd = os.open(ZIP, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, 'rb') as stream:
            st = os.fstat(stream.fileno())
            require(stat.S_ISREG(st.st_mode) and st.st_uid == pwd.getpwnam('ecs-user').pw_uid
                    and st.st_nlink == 1 and st.st_size == 3462746)
            raw = stream.read(4 * 1024 * 1024 + 1)
            after = os.fstat(stream.fileno())
            require((st.st_size, st.st_mtime_ns, st.st_ctime_ns) == (after.st_size, after.st_mtime_ns, after.st_ctime_ns))
        require(len(raw) == 3462746 and sha(raw) == ZIP_SHA)
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            names = archive.namelist()
            require(len(names) == len(set(names)) == 89)
            require(all(not PurePosixPath(n).is_absolute() and '..' not in PurePosixPath(n).parts and '\\' not in n for n in names))
            old = json.loads(archive.read('runtime/ai-deployment-manifest.json'))
            web_prefix = 'runtime/management-web/'
            files = derive.derive(lambda name: C.read(Path(derive.BEFORE) / name),
                api_image=old['images']['api-image.tar.gz'], source_commit=old['apiSourceCommit'],
                identity=json.loads(archive.read('identity/review.json')),
                web_files={n[len(web_prefix):]: archive.read(n) for n in names if n.startswith(web_prefix)},
                edge=archive.read('runtime/release/' + C.ID + '/remote-edge.mjs'), edge_descriptor=edge_descriptor)
            first_raw = archive.read('FIRST_PLATFORM_ACCOUNT.json')
            first = json.loads(first_raw)
            require(first['username'] == 'ido-platform-admin' and first['realm'] == 'ido-platform'
                    and first['realAccountCreated'] is False and first['credentialIncluded'] is False)
        require(sha(files['ai-deployment-manifest.json']) == MANIFEST and sha(files['deploy.py']) == INSTALLER)
        folder = Path(derive.AFTER)
        for name, content in files.items():
            path = folder / name
            for parent in reversed((path.parent, *path.parent.parents)):
                if parent == folder or folder in parent.parents:
                    if not parent.exists():
                        parent.mkdir(mode=0o755)
                    C.directory(parent)
            C.write_new(path, content)
        admission = folder / 'admission'
        if not admission.exists():
            admission.mkdir(mode=0o755)
        require(not C.module(folder / 'runtime/linux-admission.py').verify())
        for spec in json.loads(files['ai-deployment-manifest.json'])['images'].values():
            require(C.inspect('image', spec['image'])['Id'] == spec['image'])
        candidate, manifest = op.R.load_runtime(folder, MANIFEST, INSTALLER)
        require(manifest['managementIntegration']['deploymentReady'] is False)
        receipt = {'format': 'ido-management-candidate-installed-v2', 'runtime': str(folder), 'filesVerified': len(files),
            'runtimeManifestSha256': MANIFEST, 'installerSha256': INSTALLER, 'sourceRevision': 203,
            'apiSourceCommit': manifest['apiSourceCommit'], 'firstAccountPlanSha256': sha(first_raw),
            'newReviewAcceptanceId': manifest['managementRestartableBaseline']['acceptanceId'],
            'serviceSwitches': 0, 'databaseMigrations': 0, 'accountsCreated': 0, 'admissionOpen': False, 'deploymentReady': False}
        C.write_new(C.BASE / 'management-candidate-preparation-20260913-v2.json', C.canonical(receipt))
        return receipt
    finally:
        if op.progress:
            op.progress.close()
