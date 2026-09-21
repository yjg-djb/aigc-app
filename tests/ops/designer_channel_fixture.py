"""Isolated protocol fixture: real Progress, synthetic evidence, no database or server."""
import importlib.util
import os
from pathlib import Path
import shutil
import sys
import tempfile


def module(name):
    spec = importlib.util.spec_from_file_location(name, Path('/work/ops/designer-orders') / (name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


L, J, P = (module(name) for name in ('maintenance-common', 'maintenance-journal', 'maintenance-channel'))
with tempfile.TemporaryDirectory(dir='/run') as directory:
    source = Path(directory) / 'common.py'
    shutil.copyfile('/fixture/deployment-common.py', source)
    source.chmod(0o444)
    common = L.load_common(source)
    common.PRIVATE = Path(directory) / 'private'
    common.PRIVATE.mkdir(mode=0o700)
    baseline = dict(format='ido-ai-deployment-progress-v1', executionId=common.ID,
                    manifestSha256='b' * 64, phase='runtime-installed', revision=8)
    common.write_new(common.PRIVATE / 'progress.json', common.canonical(baseline), 0o600)
    progress = common.Progress('b' * 64)
    try:
        journal = J.MaintenanceJournal(common, progress, baseline_sha256=common.sha(common.canonical(baseline)),
                                       baseline_revision=8, baseline_phase='runtime-installed', plan_sha256='a' * 64)

        def inspect():
            return dict(planSha256=('b' if sys.argv[1] == 'wrong-plan' else 'a') * 64,
                        databaseIdentity='c' * 64, backupSha256='d' * 64, leaseHeld=True,
                        windowValid=True, admissionClosed=True, allWritersStopped=True,
                        backupAfterStop=True, backupRestoreVerified=True)

        if sys.argv[1] == 'lost-write-reply':
            original = progress.set

            def uncertain(*args, **kwargs):
                original(*args, **kwargs)
                os._exit(23)  # Already durable; never return the CAS acknowledgement.

            progress.set = uncertain
        P.serve(sys.stdin, sys.stdout, journal, inspect)
    finally:
        progress.close()
