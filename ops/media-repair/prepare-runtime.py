"""Install verified public repair files and image; never switch or start services."""
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import types

PRIOR = Path('/srv/ido-mobile-candidate-v1/management-switch-20260913-v2/switch-management-runtime.py')
PRIOR_SHA = '913e80ef63a0e6fe8aea16acf34b61bd0db32497e82243a94f2c12cb978cc45a'
PRIOR_DELIVERY = '546197ecc00b05110d8942b5a98b7799cffb50f887e007515b5d8ff8494b4d0d'
CONTROL = Path('/srv/ido-mobile-candidate-v1/media-repair-control-20260916-v1')
ARCHIVE = Path('/var/tmp/ido-media-api-e22a60f53e50.tar.gz')
FIELDS = {'switch-media-runtime.py', 'derive-runtime.py'}


def require(value, code='MEDIA_PREPARATION_REFUSED'):
    if not value: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()
def spec(raw): return {'bytes': len(raw), 'sha256': sha(raw)}


def load(path, raw):
    module = types.ModuleType('media_prepare_' + path.stem.replace('-', '_'))
    module.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), module.__dict__)
    return module


def run(sources, descriptor_raw):
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    descriptor = json.loads(descriptor_raw)
    require(descriptor['format'] == 'ido-media-repair-control-v1'
            and set(sources) == set(descriptor['files']) == FIELDS)
    require(all(spec(raw) == descriptor['files'][name] for name, raw in sources.items()))
    for path in (PRIOR.parent, *PRIOR.parent.parents):
        st = path.lstat()
        require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o022)
    st = PRIOR.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_nlink == 1 and not st.st_mode & 0o022)
    raw = PRIOR.read_bytes()
    require(sha(raw) == PRIOR_SHA)
    prior = load(PRIOR, raw).operator(PRIOR_DELIVERY)
    derive = load(CONTROL / 'derive-runtime.py', sources['derive-runtime.py'])
    switch = load(CONTROL / 'switch-media-runtime.py', sources['switch-media-runtime.py'])
    try:
        prior.acquire()
        switch.validate_progress(prior.progress.value, sha(descriptor_raw))
        require(switch.FIELD not in prior.progress.value, 'MEDIA_ALREADY_SWITCHING')
        prior.ready(Path(derive.BEFORE), True)
        prior.queue_idle()
        initial = prior.inspect()
        C = prior.n.C
        fresh = prior.database("SELECT json_build_object('fresh',exists(select 1 from ai_agent_safety_reviews "
            "where data_id='" + derive.ACCEPTANCE + "' and purpose='probe' and state='completed' and decision='allow' "
            "and completed_at > clock_timestamp()-interval '23 hours 30 minutes' and completed_at <= clock_timestamp()));")
        require(fresh['fresh'] is True, 'MEDIA_FRESH_REVIEW_REQUIRED')
        files = derive.derive(lambda name: C.read(Path(derive.BEFORE) / name),
            api_image=descriptor['apiImage'], source_commit=descriptor['sourceCommit'])
        require(sha(files['ai-deployment-manifest.json']) == descriptor['manifestSha256'])
        # Read and hash the root-owned archive before handing those bytes to Docker.
        fd = os.open(ARCHIVE, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, 'rb') as stream:
            st = os.fstat(stream.fileno())
            require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_nlink == 1 and stat.S_IMODE(st.st_mode) == 0o600)
            expected = descriptor['apiImage']
            require(st.st_size == expected['bytes'] and st.st_size < 400 * 1024 * 1024)
            archive = stream.read(expected['bytes'] + 1)
            require(spec(archive) == {key: expected[key] for key in ('bytes', 'sha256')})
        C.docker(['load'], archive, timeout=120)
        image = C.inspect('image', expected['image'])
        require(image['Id'] == expected['image']
                and image['Config']['Labels']['org.opencontainers.image.revision'] == descriptor['sourceCommit'], 'MEDIA_IMAGE_MISMATCH')
        def publish(folder, items):
            for name, raw in items.items():
                derive.valid_name(name)
                target = folder / name
                for parent in reversed((target.parent, *target.parent.parents)):
                    if parent == folder or folder in parent.parents:
                        if not parent.exists(): parent.mkdir(mode=0o755)
                        C.directory(parent)
                C.write_new(target, raw)
        folder = Path(derive.AFTER)
        publish(folder, files)
        publish(CONTROL, {**sources, 'delivery.json': descriptor_raw})
        admission = folder / 'admission'
        if not admission.exists(): admission.mkdir(mode=0o755)
        require(not C.module(folder / 'runtime/linux-admission.py').verify())
        prior.R.load_runtime(folder, descriptor['manifestSha256'], sha(files['deploy.py']))
        require(prior.inspect() == initial, 'MEDIA_ALLOWANCE_CHANGED')
        return {'status': 'media-runtime-prepared', 'runtime': str(folder), 'filesVerified': len(files),
            'manifestSha256': descriptor['manifestSha256'], 'deliverySha256': sha(descriptor_raw),
            'serviceSwitches': 0, 'databaseMigrations': 0, 'modelCalls': 0, 'moderationCalls': 0, 'allowanceChanged': False}
    finally:
        if prior.progress: prior.progress.close()
