"""Read-only purchase host binding; verified loader supplies the owned modules.

Observes an existing Progress under its existing lock, never adopts its baseline
as migration authority. No credential access, SQL, service dispatch or CLI here.
"""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat

RECEIPT = 'a26a6d71f4250e6769e9b924db37b6dfee4a3245631663bd17d924b6f3169b07'
MANIFEST = 'dc2c1518599332d4fc7fa2145244bb6a9f77e7842ac58acd6f90d26376648f48'
IMAGE = 'sha256:f9a4b4ed8842d9d26006b62e96c9ea105159ff3b4372275184d5fd8281ea00f0'


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def inspect_host(common, runtime_module, derive, image_tools, receipt_raw, report):
    """Report safe identifiers only; all inputs/modules are pinned by the loader."""
    C, R, D, I = common, runtime_module, derive, image_tools
    report.update(status='purchase-host-preflight-incomplete', completedChecks=[],
                  databaseWrites=0, servicesStarted=0, servicesStopped=0, mobileBuilds=0,
                  businessFlowsTested=False, executionReady=False, allWritersVerified=False)

    def stage(name):
        report['stage'] = name

    def passed():
        report['completedChecks'].append(report['stage'])

    stage('host-and-existing-lock')
    C.target()
    C.directory(C.PRIVATE)
    require(stat.S_IMODE(C.PRIVATE.lstat().st_mode) == 0o700, 'PURCHASE_PRIVATE_MODE')
    # No O_CREAT: this inspection cannot initialize a journal or lock.
    lock = C.PRIVATE / 'lock'
    fd = os.open(lock, os.O_RDWR | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        opened = os.fstat(fd)
        require(stat.S_ISREG(opened.st_mode) and opened.st_uid == 0 and opened.st_nlink == 1
                and stat.S_IMODE(opened.st_mode) == 0o600, 'PURCHASE_LOCK_UNSAFE')
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        path = C.PRIVATE / 'progress.json'
        original = C.read(path, mode=0o600)
        baseline = json.loads(original)
        require(baseline.get('format') == 'ido-ai-deployment-progress-v1'
                and baseline.get('executionId') == R.ID and baseline.get('phase') == 'opened'
                and type(baseline.get('revision')) is int and baseline['revision'] >= 0
                and 'purchaseMigration' not in baseline, 'PURCHASE_BASELINE_NOT_UNSTARTED')
        require(isinstance(baseline.get('manifestSha256'), str) and
                re.fullmatch('[a-f0-9]{64}', baseline['manifestSha256']) is not None,
                'PURCHASE_BASELINE_MANIFEST')
        require(not any(p.name.startswith('purchase-') for p in C.PRIVATE.iterdir()),
                'PURCHASE_PREVIOUS_ATTEMPT_PRESENT')

        def stable():
            named = lock.lstat()
            require(stat.S_ISREG(named.st_mode) and (named.st_dev, named.st_ino) ==
                    (opened.st_dev, opened.st_ino) and C.read(path, mode=0o600) == original,
                    'PURCHASE_PROGRESS_CHANGED')

        stable()
        passed()
        stage('current-files-and-effective-units')
        runtime = R.CurrentRuntime(C)
        configuration = runtime.configuration()
        current, _ = runtime.public_files()
        initial = runtime.reader.read()
        require(initial['status'] == 'ready' and initial['pending'] is None, 'PURCHASE_CURRENT_NOT_READY')
        passed()
        stage('prepared-runtime-and-image')
        require(D.receipt_image(receipt_raw, RECEIPT) == IMAGE, 'PURCHASE_RECEIPT_IMAGE')
        target = Path(D.AFTER)
        files = D.derive(lambda name: C.read(R.ROOT / name),
                         lambda name: C.read(target / 'management-web' / name), receipt_raw, RECEIPT)
        require(digest(files['ai-deployment-manifest.json']) == MANIFEST, 'PURCHASE_TARGET_MANIFEST')
        for name, raw in files.items():
            require(C.read(target / name) == raw, 'PURCHASE_TARGET_FILE_CHANGED')
        gate = R.module('prepared_gate', files['runtime/linux-admission.py'], target / 'runtime/linux-admission.py')
        require(gate.DIRECTORY == target / 'admission' and gate.verify() is False, 'PURCHASE_TARGET_ALREADY_OPEN')
        parent, image = C.inspect('image', D.PARENT_IMAGE), C.inspect('image', IMAGE)
        require(parent['Id'] == D.PARENT_IMAGE and image['Id'] == IMAGE and parent['Os'] == 'linux'
                and parent['Architecture'] == 'amd64' and parent['Config']['User'] == '1000:1000'
                and bool(parent['RootFS']['Layers']), 'PURCHASE_IMAGE_IDENTITY')
        I.verify_successor(parent, image, {'imageManifestSha256': D.IMAGE_MANIFEST})
        passed()
        stage('current-service-health')
        # CurrentRuntime's stopped checker uses a single "current" runtime;
        # the shared ready checker expects the explicit before/after selection.
        ready = runtime.H.RuntimeHealth(C, runtime.binding,
            {'after': {**current, 'state': runtime.reader.states['before']}},
            runtime.reader.read, runtime.gate.verify)
        require(ready.verify_ready('after', True) is True, 'PURCHASE_CURRENT_HEALTH')
        require(runtime.reader.read() == initial and runtime.configuration() == configuration,
                'PURCHASE_RUNTIME_CHANGED')
        stable()
        passed()
        report.update(status='purchase-host-preflight-observed', stage='complete',
            configurationSha256=configuration, preparedManifestSha256=MANIFEST, image=IMAGE,
            observedBaseline={'sha256': digest(C.canonical(baseline)), 'phase': baseline['phase'],
                              'revision': baseline['revision'], 'manifestSha256': baseline['manifestSha256'],
                              'reviewedForExecution': False},
            maintenanceBaselineAdopted=False)
        return report
    finally:
        os.close(fd)
