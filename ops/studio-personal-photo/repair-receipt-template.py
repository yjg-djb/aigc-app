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

SOURCE_COMMIT = None
READ_RECEIPT_SOURCE = None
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
