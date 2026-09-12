"""Read-only entry audit against the existing immutable v3 runtime control chain.

Does not instantiate Progress/Journal, decrypt credentials, create a lease, close
admission, stop services or import a realm. A passing audit is not a maintenance
window or proof that state will remain unchanged when an executor acquires a lock.
"""
import datetime
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import stat
import sys
from types import SimpleNamespace

ID = '34bcd68236c945dcaa6c181b1d505867'
CONTROL = Path('/srv/ido-mobile-candidate-v1/try-on-switch-20260911-v3')
CONTROL_SHA = '7f10bd20ab10c28d91599176f9790d8fbe72402836b4afb78ad0a9ea1da53676'
DELIVERY_SHA = '3dcb5ab747af9155b0e114c80d68e3a441a9a8decc10072ad7f2bc29d71218ad'
RUNTIME = Path('/srv/ido-mobile-candidate-v1/alipay-ai-try-on-20260911-v1')
MANIFEST_SHA = '63ab09a4dc1a0287c06ff94729a7f386fb7ed4efb7c719c2a9965616564890f2'
AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
TEMPLATE = '55e13074e29c8c3cba299e409a89b41dbb6a107b8a229f7b7a5d7deb366d90f2'
KEYCLOAK = 'sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a'
POSTGRES = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'


def require(value):
    if not value:
        raise ValueError('ALIPAY_MAINTENANCE_ENTRY_MISMATCH')


def trusted(path, digest):
    for parent in (path.parent, *path.parent.parents):
        info = parent.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        before = os.fstat(stream.fileno())
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and not before.st_mode & 0o022 and 0 < before.st_size <= 262144)
        raw = stream.read(262145)
        fields = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns, s.st_mode, s.st_uid, s.st_nlink)
        require(len(raw) == before.st_size and fields(before) == fields(os.fstat(stream.fileno())) == fields(path.lstat()))
    require(hashlib.sha256(raw).hexdigest() == digest)
    return raw


def inspect():
    require(sys.platform == 'linux' and socket.gethostname().split('.')[0] == 'ido-staging-app-01' and os.geteuid() == 0)
    source = CONTROL / 'switch-try-on-runtime.py'
    raw = trusted(source, CONTROL_SHA)
    trusted(CONTROL / 'try-on-switch.json', DELIVERY_SHA)
    control = importlib.util.module_from_spec(importlib.util.spec_from_file_location('alipay_current_control', source))
    exec(compile(raw, str(source), 'exec'), control.__dict__)
    ctx = control.load(DELIVERY_SHA)
    ctx.C.target(root=True)
    old, live = ctx.d.live_source()
    authority = old.pin()
    require(authority == AUTHORITY and ctx.delivery['manifestSha256'] == MANIFEST_SHA)
    progress_raw = ctx.C.read(ctx.C.PRIVATE / 'progress.json', mode=0o600)
    progress_value = json.loads(progress_raw)
    require(progress_value.get('phase') == 'opened')
    progress = SimpleNamespace(value=progress_value, cloud_committed=True)
    audit, _ = control.check_progress(ctx, progress)
    require(audit['status'] == 'opened' and audit['operatorRevision'] == 3)
    require(ctx.n.verify_units(old, authority))
    current, folder = control.state(ctx, authority)
    require(folder == RUNTIME and current['status'] == 'ready' and current['pending'] is None
            and current['runtimeTemplateSha256'] == TEMPLATE)
    opened = control.admission(ctx, folder)
    control.ready(ctx, old, live, authority, folder, opened)
    control.queue_idle(ctx, current, folder)
    control.quota(ctx, current)
    for role, image in (('identity', KEYCLOAK), ('identity-db', POSTGRES)):
        item = ctx.C.inspect('container', current['resources']['container'][role])
        require(item['Image'] == image and item['State']['Running'] is True and not item['State']['OOMKilled']
                and item['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == ID
                and item['Config']['Labels'].get('io.ido.mobile-candidate-role') == role
                and not item['HostConfig'].get('PortBindings'))
    identity = ctx.C.inspect('container', current['resources']['container']['identity-db'])
    mounts = [m for m in identity['Mounts'] if m['Destination'] == '/var/lib/postgresql/data']
    require(len(mounts) == 1 and mounts[0]['Type'] == 'volume' and mounts[0]['RW'] is True
            and mounts[0]['Name'] == current['resources']['volume']['identity-db'])
    require(ctx.C.read(ctx.C.PRIVATE / 'progress.json', mode=0o600) == progress_raw)
    after, after_folder = control.state(ctx, authority)
    require(after == current and after_folder == folder and control.admission(ctx, folder) == opened)
    return {'status': 'current-runtime-readonly-audit-passed', 'observedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
            'host': 'ido-staging-app-01', 'executionId': ID, 'manifestSha256': MANIFEST_SHA,
            'authoritySha256': AUTHORITY, 'runtimeTemplateSha256': TEMPLATE,
            'controlSha256': CONTROL_SHA, 'controlDeliverySha256': DELIVERY_SHA,
            'progressRevision': progress_value['revision'], 'supervisorRevision': current['revision'],
            'admissionOpen': opened, 'ready': True, 'currentQueuePolicyPassed': True, 'heldWorkPreserved': True,
            'existingQuotaAuditPassed': True, 'identityImagesAndVolumeMatch': True,
            'serverModified': False, 'credentialsDecrypted': False, 'leaseAcquired': False,
            'maintenanceApproved': False, 'clientRegistrationVerified': False, 'deviceAcceptance': False}


if __name__ == '__main__':
    try:
        require(sys.argv[1:] == ['--inspect-current'])
        print(json.dumps(inspect(), indent=2))
    except Exception as error:
        print(json.dumps({'status': 'current-runtime-audit-stopped', 'errorType': type(error).__name__, 'serverModified': False}))
        sys.exit(1)
