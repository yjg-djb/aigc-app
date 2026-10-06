"""Sealed purchase input check; never stops services or installs schemas."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path, PurePosixPath
import socket
import stat
import sys
import tempfile

SOURCE_COMMIT = None
SOURCES = None


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def run():
    report = dict(status='purchase-host-inputs-incomplete', stage='host', sourceCommit=SOURCE_COMMIT,
                  databaseWrites=0, servicesStopped=0, mobileBuilds=0, credentialsDecrypted=False,
                  executionReady=False, businessFlowsTested=False)
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0
                and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'PURCHASE_WRONG_HOST')
        require(len(sys.argv) == 1, 'PURCHASE_CHECK_TAKES_NO_APPLY_ARGUMENT')
        with tempfile.TemporaryDirectory(prefix='ido-purchase-inputs-') as name:
            root = Path(name)
            for relative, item in SOURCES.items():
                path = PurePosixPath(relative)
                require(path.as_posix() == relative and not path.is_absolute()
                        and '..' not in path.parts and '\\' not in relative, 'PURCHASE_PACKAGE_PATH')
                raw = item['source'].encode()
                require(hashlib.sha256(raw).hexdigest() == item['sha256'], 'PURCHASE_PACKAGE_CHANGED')
                target = root / relative
                target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                target.write_bytes(raw)
                target.chmod(0o444)

            def verify():
                for relative, item in SOURCES.items():
                    target = root / relative
                    info = target.lstat()
                    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1
                            and stat.S_IMODE(info.st_mode) == 0o444
                            and hashlib.sha256(target.read_bytes()).hexdigest() == item['sha256'],
                            'PURCHASE_PACKAGE_CHANGED')
                return True

            def load(relative):
                verify()
                path = root / relative
                spec = importlib.util.spec_from_file_location(path.stem, path)
                result = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(result)
                return result

            report['stage'] = 'backup-runtime-import'
            # Import the exact backup engine dependency, including AES-GCM.
            # No backup, restoration or package installation is invoked.
            backup = load('ops/management/backup-rehearsal.py')
            require(callable(backup.Snapshot) and callable(backup.encrypt) and callable(backup.restore),
                    'PURCHASE_BACKUP_RUNTIME_UNAVAILABLE')
            report['stage'] = 'fixed-progress-and-prepared-inputs'
            inputs = load('ops/designer-orders/purchase-host-inputs.py')
            common = inputs.L.load_common(inputs.R.ROOT / 'operations/deployment-common.py')
            context = inputs.HostInputs(common, verify)
            try:
                report['stage'] = 'idle-workers-private-start-and-backup-key'
                report.update(context.check())
                report.update(stage='complete', sourceModules=len(SOURCES), backupRuntimeImported=True)
            finally:
                context.close()
    except Exception as error:
        code = str(error)
        if not code or len(code) > 100 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for c in code):
            code = 'PURCHASE_HOST_INPUT_CHECK_FAILED'
        report.update(status='purchase-host-inputs-stopped', code=code, errorType=type(error).__name__)
        print(json.dumps(report, sort_keys=True))
        return 1
    print(json.dumps(report, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(run())
