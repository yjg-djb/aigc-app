"""One bounded permission normalization, then resume the unchanged sealed v2 switch."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import types

SOURCE_COMMIT = 'e8c69a54b69d882b6b0a4ad0ea3a25436e3d16db'
READ_RECEIPT_SOURCE = 'def read_image_receipt(*, repair_expected=None):\n    """Read the fixed root-owned build receipt through held directory descriptors.\n\n    /var/tmp may be shared and sticky. This exception is confined to this\n    receipt reader; deployment and private-state directory rules stay strict.\n    """\n    directory_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC\n    descriptors, bindings = [], []\n    identity = lambda m: (m.st_dev, m.st_ino, m.st_mode, m.st_uid, m.st_gid)\n    try:\n        fd = os.open(\'/\', directory_flags)\n        descriptors.append(fd)\n        root = os.fstat(fd)\n        require(root.st_uid == 0 and not root.st_mode & 0o022, \'PHOTO_COMPAT_RECEIPT_ROOT_UNSAFE\')\n        for name in (\'var\', \'tmp\', \'ido-photo-compat-image-3504cb7ebf04\'):\n            parent = fd\n            fd = os.open(name, directory_flags, dir_fd=parent)\n            descriptors.append(fd)\n            meta = os.fstat(fd)\n            require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0, \'PHOTO_COMPAT_RECEIPT_DIRECTORY_UNSAFE\')\n            if name == \'tmp\':\n                require(not meta.st_mode & 0o022 or bool(meta.st_mode & stat.S_ISVTX), \'PHOTO_COMPAT_RECEIPT_TMP_UNSAFE\')\n            elif name == \'var\':\n                require(not meta.st_mode & 0o022, \'PHOTO_COMPAT_RECEIPT_PARENT_UNSAFE\')\n            else:\n                require(stat.S_IMODE(meta.st_mode) == 0o700, \'PHOTO_COMPAT_RECEIPT_JOB_UNSAFE\')\n            bindings.append((parent, name, fd, identity(meta)))\n        directory = fd\n        fd = os.open(\'receipt.json\', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=directory)\n        descriptors.append(fd)\n        before = os.fstat(fd)\n        mode = stat.S_IMODE(before.st_mode)\n        if repair_expected is not None:\n            print(json.dumps(dict(status=\'photo-compat-receipt-metadata\', regular=stat.S_ISREG(before.st_mode),\n                ownerUid=before.st_uid, mode=oct(mode), links=before.st_nlink, bytes=before.st_size)), flush=True)\n        require(stat.S_ISREG(before.st_mode), \'PHOTO_COMPAT_RECEIPT_NOT_REGULAR\')\n        require(before.st_uid == 0, \'PHOTO_COMPAT_RECEIPT_OWNER_UNSAFE\')\n        require(before.st_nlink == 1, \'PHOTO_COMPAT_RECEIPT_LINKS_UNSAFE\')\n        require(mode == 0o600 or (repair_expected is not None and mode == 0o644), \'PHOTO_COMPAT_RECEIPT_MODE_UNSAFE\')\n        require(0 < before.st_size <= 16384, \'PHOTO_COMPAT_RECEIPT_SIZE_UNSAFE\')\n        chunks, remaining = [], 16385\n        while remaining:\n            chunk = os.read(fd, remaining)\n            if not chunk: break\n            chunks.append(chunk); remaining -= len(chunk)\n        raw = b\'\'.join(chunks)\n        signature = lambda m: (*identity(m), m.st_nlink, m.st_size, m.st_mtime_ns, m.st_ctime_ns)\n        require(len(raw) == before.st_size and signature(before) == signature(os.fstat(fd))\n            == signature(os.stat(\'receipt.json\', dir_fd=directory, follow_symlinks=False)), \'PHOTO_COMPAT_RECEIPT_CHANGED\')\n        for parent, name, opened, original in bindings:\n            require(original == identity(os.fstat(opened))\n                == identity(os.stat(name, dir_fd=parent, follow_symlinks=False)), \'PHOTO_COMPAT_RECEIPT_PATH_CHANGED\')\n        value = json.loads(raw)\n        if repair_expected is not None:\n            require(type(repair_expected) is dict and value == repair_expected, \'PHOTO_COMPAT_BUILD_RECEIPT_CHANGED\')\n            # Only narrow the already pinned, root-owned receipt\'s permissions.\n            # Never modify an unexpected file or follow a substituted pathname.\n            if mode == 0o644: os.fchmod(fd, 0o600)\n            after = os.fstat(fd)\n            require(stat.S_IMODE(after.st_mode) == 0o600 and before.st_ino == after.st_ino\n                and before.st_dev == after.st_dev and before.st_uid == after.st_uid == 0\n                and before.st_size == after.st_size and after.st_nlink == 1\n                and after.st_mtime_ns == before.st_mtime_ns, \'PHOTO_COMPAT_RECEIPT_REPAIR_UNCONFIRMED\')\n            print(json.dumps(dict(status=\'photo-compat-receipt-permissions-verified\', previousMode=oct(mode),\n                mode=\'0o600\', changed=mode == 0o644)), flush=True)\n        return value\n    finally:\n        for fd in reversed(descriptors): os.close(fd)\n'
V2_ARCHIVE_SHA = '5049890e10ebe65a316a8f61f93b4d086cdc8c7e90d711d70e27d612d503868e'
V2_SCRIPT_SHA = 'ce225de736469b72f4b206d6bcd4b7802353edc2e3fb3334ab7961668e060e57'
PREVIOUS_UNIT = 'ido-photo-compat-switch-cd5b136b2d8c.service'


def require(ok, code='PHOTO_COMPAT_RECEIPT_RESUME_REFUSED'):
    if ok is not True: raise ValueError(code)


def source():
    path='/home/ecs-user/studio-personal-photo-switch-20261008-v2.py.gz'
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        before=os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_size==64576,'PHOTO_COMPAT_V2_ARCHIVE_UNEXPECTED')
        with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read(64577)
        require(hashlib.sha256(packed).hexdigest()==V2_ARCHIVE_SHA,'PHOTO_COMPAT_V2_ARCHIVE_CHANGED')
    finally:os.close(fd)
    raw=gzip.decompress(packed)
    require(hashlib.sha256(raw).hexdigest()==V2_SCRIPT_SHA,'PHOTO_COMPAT_V2_SCRIPT_CHANGED')
    module=types.ModuleType('photo_compat_v2_verified')
    exec(compile(raw,'sealed-photo-compat-v2','exec'),module.__dict__)
    return raw,module


def previous_failure():
    result=subprocess.run(['/usr/bin/systemctl','show',PREVIOUS_UNIT,'--no-pager',
        '--property=ActiveState,SubState,Result,ExecMainStatus'],capture_output=True,timeout=15)
    require(result.returncode==0 and len(result.stdout)<4096,'PHOTO_COMPAT_PREVIOUS_STATUS_UNAVAILABLE')
    fields=dict(line.split('=',1) for line in result.stdout.decode().splitlines() if '=' in line)
    require(fields==dict(ActiveState='failed',SubState='failed',Result='exit-code',ExecMainStatus='1'),
        'PHOTO_COMPAT_PREVIOUS_JOB_NOT_FAILED')


def normalize(expected):
    module=types.ModuleType('photo_compat_receipt_reader')
    module.__dict__.update(os=os,stat=stat,json=json,require=require)
    exec(compile(READ_RECEIPT_SOURCE,'verified-receipt-reader','exec'),module.__dict__)
    require(module.read_image_receipt(repair_expected=expected)==expected,'PHOTO_COMPAT_BUILD_RECEIPT_CHANGED')


def main():
    require(sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01',
        'PHOTO_COMPAT_WRONG_HOST')
    import resource
    resource.setrlimit(resource.RLIMIT_CORE,(0,0));os.umask(0o077)
    raw,v2=source();value,files=v2.payload()
    D=v2.load('verified_photo_derive',files['derive-runtime.py'],'/sealed/derive-runtime.py')
    C=v2.load('verified_photo_common',files['deployment-common.py'],Path(D.BEFORE)/'operations/deployment-common.py')
    C.target();previous_failure()
    C.directory(C.PRIVATE)
    operation=C.PRIVATE/'studio-personal-photo-switch-20261008-v1'
    require(not operation.exists() and not operation.is_symlink(),'PHOTO_COMPAT_SWITCH_ALREADY_CLAIMED')
    unit='ido-photo-compat-resume-'+SOURCE_COMMIT[:12]
    folder=C.PRIVATE/unit
    # An exclusive new folder prevents duplicate launches, including uncertain outcomes.
    folder.mkdir(mode=0o700);C.fsync_directory(folder.parent)
    C.write_new(folder/'plan.json',C.canonical(dict(controllerCommit=SOURCE_COMMIT,
        switchScriptSha256=V2_SCRIPT_SHA,receiptModeBeforeAllowed=['0o600','0o644'],receiptModeAfter='0o600',
        databaseWrites=0,mobileBuilds=0)),0o400)
    normalize(value['imageReceipt'])
    # Recheck with the original strict v2 reader before launching any service operation.
    require(v2.read_image_receipt()==value['imageReceipt'],'PHOTO_COMPAT_RECEIPT_REPAIR_UNCONFIRMED')
    C.write_new(folder/'run.py',raw,0o400)
    C.write_new(folder/'progress.log',b'',0o600)
    result=subprocess.run(['/usr/bin/systemd-run','--unit='+unit,'--property=Type=exec','--property=Restart=no',
        '--property=UMask=0077','--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),
        '--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',
        str(folder/'run.py'),'switch-photo-compat-service'],capture_output=True,timeout=20)
    require(result.returncode==0,'PHOTO_COMPAT_RESUME_LAUNCH_UNCONFIRMED')
    print(json.dumps(dict(status='photo-compat-receipt-resume-launched',unit=unit,
        log=str(folder/'progress.log'),mobileBuilds=0)),flush=True)


if __name__=='__main__':
    try:main()
    except Exception as error:
        message=str(error)
        code=message if re.fullmatch('[A-Z0-9_]{1,100}',message) else type(error).__name__
        print(json.dumps(dict(status='photo-compat-receipt-resume-stopped',code=code,automaticRetry=False,mobileBuilds=0)),flush=True)
        sys.exit(1)
