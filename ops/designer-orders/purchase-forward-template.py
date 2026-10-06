"""Pinned completion-only recovery for the installed timing purchase attempt."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import sys
import time
import traceback
import types

SOURCE_COMMIT = None
PREVIOUS_SOURCE = None
CURRENT_SOURCE = None
CONTROLLER_SHA = None
PREVIOUS_COMMIT = '445190aa908d152c25d95e5fdf4ed670ad1ce550'


def require(ok,code='PURCHASE_FORWARD_PACKAGE_REFUSED'):
    if ok is not True:raise ValueError(code)


def module(name,raw):
    value=types.ModuleType(name);value.__file__=__file__
    exec(compile(raw,name,'exec'),value.__dict__)
    return value


def prepare():
    previous=module('original_purchase_controller',PREVIOUS_SOURCE)
    current=module('completion_purchase_controller',CURRENT_SOURCE)
    require(previous.SOURCE_COMMIT==PREVIOUS_COMMIT and current.SOURCE_COMMIT==SOURCE_COMMIT)
    require(previous.FROZEN==current.FROZEN and previous.SOURCE_MANIFEST==current.SOURCE_MANIFEST)
    require(hashlib.sha256(json.dumps(current.SOURCES,sort_keys=True,separators=(',',':')).encode()).hexdigest()==CONTROLLER_SHA)
    original_root=previous.BASE/('purchase-controller-'+PREVIOUS_COMMIT[:12])
    original_files=previous.payload()
    def original_verify():
        for parent in (original_root,*original_root.parents):previous.directory(parent)
        for path in original_root.rglob('*'):
            require(not path.is_symlink())
            if path.is_dir():previous.directory(path)
            else:require(path.relative_to(original_root).as_posix() in original_files)
        for name,raw in original_files.items():previous.read_file(original_root/name,raw)
        return True
    original_verify()  # Missing original code is not recreated during recovery.
    root,current_verify=current.stage()
    def verify():
        require(original_verify() is True and current_verify() is True)
        return True
    def load(name):
        verify();path=root/'host'/name
        spec=importlib.util.spec_from_file_location(path.stem,path)
        value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value)
        return value
    execution=load('ops/designer-orders/purchase-execution.py')
    backup=load('ops/management/backup-rehearsal.py')
    return original_root,root,verify,execution,backup


def run():
    began=time.monotonic()
    summary=dict(status='purchase-forward-incomplete',stage='host',sourceCommit=SOURCE_COMMIT,
        originalControllerCommit=PREVIOUS_COMMIT,mobileBuilds=0,imagesBuilt=0,paymentTested=False,
        businessFlowsTested=False,automaticRetry=False)
    def report(stage):
        require(isinstance(stage,str) and re.fullmatch('[a-z][a-z0-9-]{0,79}',stage) is not None)
        summary['stage']=stage
        print(json.dumps(dict(status='purchase-forward-progress',stage=stage,
            elapsedSeconds=round(time.monotonic()-began))),flush=True)
    try:
        require(sys.platform=='linux' and os.geteuid()==0
                and socket.gethostname().split('.')[0]=='ido-staging-app-01','PURCHASE_WRONG_HOST')
        require(sys.argv[1:]==['complete-installed-purchase'],'PURCHASE_EXPLICIT_COMPLETION_REQUIRED')
        os.umask(0o022);sys.dont_write_bytecode=True
        report('verify-original-and-completion-controllers')
        original,root,verify,execution,backup=prepare()
        common=execution.I.L.load_common(execution.I.R.ROOT/'operations/deployment-common.py')
        common.target()
        report('acquire-original-lease-and-verify-installed-state')
        result=execution.execute(common,verify,str(original/'frozen/maintenance'),backup,
            mode='complete-installed',report=report,completion_controller_sha=CONTROLLER_SHA)
        require(result['status']=='purchase-service-live' and result['admissionOpened'] is True)
        summary.update(result,stage='complete',controllerDirectory=str(root),
            originalRecordsPreserved=True,installationRerun=False,originalWindowRenewed=False,
            completionWindowSeconds=1800,volumesRemoved=False)
    except (Exception,KeyboardInterrupt) as error:
        code='PURCHASE_FORWARD_INTERRUPTED' if isinstance(error,KeyboardInterrupt) else str(error)
        if not code or len(code)>100 or re.fullmatch('[A-Z_0-9]+',code) is None:code='PURCHASE_FORWARD_FAILED'
        frames=traceback.extract_tb(error.__traceback__)
        location=Path(frames[-1].filename).name+':'+str(frames[-1].lineno) if frames else 'unknown'
        summary.update(status='purchase-forward-stopped',code=code,errorType=type(error).__name__,
            errorLocation=location,liveStateVerified=False,elapsedSeconds=round(time.monotonic()-began))
        print(json.dumps(summary,sort_keys=True),flush=True)
        return 130 if isinstance(error,KeyboardInterrupt) else 1
    summary['elapsedSeconds']=round(time.monotonic()-began)
    print(json.dumps(summary,sort_keys=True),flush=True)
    return 0


if __name__=='__main__':sys.exit(run())
