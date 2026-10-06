"""One exact stopped purchase attempt -> corrected gateway -> verified admission.

The original installed session, all claims, windows and runtime remain immutable.
This entry has its own one-shot repair grant/claims and cannot run installation.
Export supplies authenticated public files; the previous controller is hash-bound.
"""
import base64
import copy
import gzip
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import stat
import sys
import time
import traceback
import types

SOURCE_COMMIT = None
PAYLOAD = None
PAYLOAD_SHA = None
MANIFEST_SHA = None
ORIGINAL = Path('/var/tmp/ido-purchase-complete-447dc1bc5575/run.py')
ORIGINAL_SHA = 'ea9f77212e81335a5cfc3f7f8771f4e48c9414fae421f3e5845993878cc09bd1'
OLD = Path('/srv/ido-mobile-candidate-v1/purchase-timing-20261006-v1')
TARGET = Path('/srv/ido-mobile-candidate-v1/purchase-edge-repair-20261006-v1')
OLD_TEMPLATE = '58fe7f563bc160ec9025b9b9a1b8f0cd3aa3adc89513d5414338632d3e0da8c7'
STATE_SHA = 'b6a5866d89cd78506712c0c8d734287fc7b55a35497e7e711a0260a33c6f5604'
FOLDER = 'purchase-edge-repair-20261006-v1'


def require(ok, code='PURCHASE_EDGE_REPAIR_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read_original():
    fd = os.open(ORIGINAL, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        m = os.fstat(fd)
        require(stat.S_ISREG(m.st_mode) and m.st_uid == 0 and m.st_nlink == 1
                and stat.S_IMODE(m.st_mode) == 0o400 and 0 < m.st_size < 4000000)
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(4000000)
        require(len(raw) == m.st_size and sha(raw) == ORIGINAL_SHA)
        return raw
    finally:
        os.close(fd)


def payload():
    raw = gzip.decompress(base64.b85decode(PAYLOAD))
    require(sha(raw) == PAYLOAD_SHA)
    files = {n: base64.b64decode(b, validate=True) for n, b in json.loads(raw).items()}
    for n in files:
        p = PurePosixPath(n)
        require(not p.is_absolute() and p.as_posix() == n and '..' not in p.parts
                and '\\' not in n and ':' not in n)
    require(sha(files['ai-deployment-manifest.json']) == MANIFEST_SHA)
    manifest = json.loads(files['ai-deployment-manifest.json'])
    require(manifest['destination'] == TARGET.as_posix()
            and set(files) == {'ai-deployment-manifest.json', *manifest['files']})
    for n, pin in manifest['files'].items():
        require(pin == dict(bytes=len(files[n]), sha256=sha(files[n])))
    return files


class RepairWindow:
    """A separate grant; never edits or impersonates the expired completion grant."""
    def __init__(self, repair):
        self.repair, self.C, self.inputs = repair, repair.C, repair.inputs
        self.clock = repair.E.I.R.algorithm('proof-window')
        self.path = repair.folder / 'window.json'
        self.record = None
        cw = repair.E.load('purchase-completion-window')
        self.originals = {n: self.C.read(self.C.PRIVATE / ('purchase-' + n + '.json'), mode=0o400)
                          for n in (*cw.NAMES, 'switch', 'service-start-dispatch',
                                    'service-stop-dispatch', 'completion-window')}
        self.progress = self.C.read(self.C.PRIVATE / 'progress.json', mode=0o600)
        require(json.loads(self.progress)['revision'] == 289)
        self.stop = json.loads(self.originals['stop-intent'])
        self.old_window = json.loads(self.originals['completion-window'])
        self.absent = ('worker-cleanup', 'worker-recovery', 'admission-intent', 'admission-complete')
        self.binding = dict(sourceCommit=SOURCE_COMMIT, purpose='repair-installed-purchase-edge-only',
            originalControllerSha256=repair.original.CONTROLLER_SHA,
            originalRecords={n: sha(b) for n, b in self.originals.items()},
            progressSha256=sha(self.progress), observedStateSha256=STATE_SHA,
            beforeManifestSha256=repair.E.I.MANIFEST, afterManifestSha256=MANIFEST_SHA,
            fromDirectory=str(OLD), toDirectory=str(TARGET), installationRerun=False)
        w = self.old_window
        expected = dict(controllerSha256=repair.original.CONTROLLER_SHA,
            sessionSha256=sha(self.C.canonical(json.loads(self.originals['session']))),
            planSha256=json.loads(self.originals['plan'])['planSha256'],
            records={n: sha(self.originals[n]) for n in cw.NAMES},
            progressSha256=sha(self.progress), image=repair.E.I.IMAGE,
            manifestSha256=repair.E.I.MANIFEST, receiptSha256=repair.E.I.RECEIPT_SHA,
            purpose='complete-installed-purchase-only')
        require(set(w) == {'format', 'binding', 'started', 'windowSeconds'}
                and w['format'] == 'ido-purchase-completion-window-v1'
                and w['binding'] == expected and w['windowSeconds'] == 1800)
        require(self.clock.elapsed(w['started'], self.clock.clock()) >= w['windowSeconds'],
                'PURCHASE_PRIOR_COMPLETION_WINDOW_NOT_EXPIRED')
        self.facts()

    def facts(self):
        require(self.inputs.lease() is True)
        for n, b in self.originals.items():
            require(self.C.read(self.C.PRIVATE / ('purchase-' + n + '.json'), mode=0o400) == b,
                    'PURCHASE_EDGE_ORIGINAL_RECORD_CHANGED')
        require(self.C.read(self.C.PRIVATE / 'progress.json', mode=0o600) == self.progress)
        for n in self.absent:
            require(not self.repair.exists(self.C.PRIVATE / ('purchase-' + n + '.json')))
        if self.record is not None:
            require(self.C.read(self.path, mode=0o400) == self.C.canonical(self.record))
        return True

    def issue(self):
        require(self.record is None and not self.repair.exists(self.repair.folder))
        self.repair.preflight()
        self.record = dict(format='ido-purchase-edge-repair-window-v1', binding=self.binding,
                           started=self.clock.clock(), windowSeconds=1800)
        self.repair.folder.mkdir(mode=0o700)
        self.C.fsync_directory(self.repair.folder.parent)
        self.C.write_new(self.path, self.C.canonical(self.record), 0o400)
        self.check(self.stop, 'select')

    def check(self, stop, action):
        require(action in ('select', 'start', 'stop') and stop == self.stop)
        self.facts()
        # Old completion is used read-only for initial stopped/backup inspection.
        if self.record is None:
            require(action == 'stop')
        else:
            elapsed = self.clock.elapsed(self.record['started'], self.clock.clock())
            require(action == 'stop' or elapsed < 1800, 'PURCHASE_EDGE_REPAIR_WINDOW_EXPIRED')
        return True


def make_switch_class(S, repair):
    class EdgeSwitch(S.PurchaseSwitch):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)  # Authenticate the unchanged old installed delivery.
            require(self.record == repair.old.switch.record and self.files == repair.old_files)
            self.files = repair.files
            self.manifest = json.loads(self.files['ai-deployment-manifest.json'])
            self.template = json.loads(self.files['runtime/linux-runtime-template.json'])
            self.target = TARGET
            self.record = repair.switch_record()
            self.intent = repair.folder / 'switch.json'
            self.U.BEFORE, self.U.AFTER = str(OLD), str(TARGET)
            runtime = S.R.module('edge_repair_runtime', self.files['runtime/linux-runtime.py'],
                                 TARGET / 'runtime/linux-runtime.py')
            raw = self.files['runtime/linux-state.py'].decode()
            require(raw.count(S.R.STATE_IMPORT) == 1)
            self.new_state = S.R.module('edge_repair_state', raw.replace(S.R.STATE_IMPORT, ''),
                TARGET / 'runtime/linux-state.py', RUNTIME=runtime)
            self.gate = S.R.module('edge_repair_gate', self.files['runtime/linux-admission.py'],
                                  TARGET / 'runtime/linux-admission.py')
            require(self.gate.DIRECTORY == TARGET / 'admission')
            self.reader.states = {'before': repair.old.switch.new_state, 'after': self.new_state}
            health = S.R.algorithm('health'); health.AUTHORITY = S.R.AUTHORITY
            self.health = health.RuntimeHealth(self.C, self.binding,
                {'before': dict(manifest=repair.old.switch.manifest, template=repair.old.switch.template,
                                state=repair.old.switch.new_state),
                 'after': dict(manifest=self.manifest, template=self.template, state=self.new_state)},
                lambda: self.reader.read(), lambda: not self.closed())
            self.units = self.U.UnitSelection(self.C, self.systemctl, self.selection_fast_guard,
                                               self.binding.baseline_units())
            proxy = copy.copy(self)
            proxy.current = types.SimpleNamespace(public_files=lambda: (
                dict(manifest=repair.old.switch.manifest, template=repair.old.switch.template), repair.old_files))
            self.transition = S.T.PurchaseTransition(proxy)
            probes = S.load(S.HERE / 'purchase-successor-probes.py')
            self.probes = probes.PurchaseSuccessorProbes(self, repair.inputs.credentials)
            self.ready, self.purchase_readback = self.probes.ready, self.probes.purchase_readback

        def dispatch_path(self, action):
            require(action in ('start', 'stop'))
            return repair.folder / ('service-' + action + '-dispatch.json')

        def claim(self, action):
            super().claim(action)
            self.C.fsync_directory(repair.folder)
            self.service_guard(action)

        def closed(self):
            require(repair.old.switch.gate.verify() is False)
            return super().closed()

        def delivery(self):
            require(repair.inputs.delivery() is True)
            return True

        def selection_fast_guard(self):
            # Full backup/foreign-writer proof is checked before/after the unit
            # transaction. Each inner CAS still binds live lease, grant, files,
            # claims, exact stopped owner state and inactive systemd processes.
            repair.window.check(self.stop, 'select')
            require(self.C.read(self.intent, mode=0o400) == self.C.canonical(self.record))
            require(not self.receipt('start') and not self.receipt('stop') and self.closed() is True)
            repair.verify_files()
            state = self.reader.read()
            expected = copy.deepcopy(repair.observed)
            expected['runtimeTemplateSha256'] = self.record['afterTemplateSha256']
            expected['revision'] += 1
            require(state in (repair.observed, expected), 'PURCHASE_EDGE_OWNER_STATE_CHANGED')
            for unit in self.U.UNITS:
                fields = dict(line.split('=', 1) for line in self.systemctl('show', unit,
                    '--property=ActiveState,SubState,MainPID,ControlPID,Job,Restart').decode().splitlines())
                require(fields in (dict(ActiveState=a, SubState=b, MainPID='0', ControlPID='0', Job='', Restart='no')
                                    for a, b in (('inactive', 'dead'), ('failed', 'failed'))))
            return True

        def selected_guard(self):
            self.selection_fast_guard()
            require(self.binding.verify_effective_units('after') is True)
            return True

        def select(self):
            self.selection_guard()  # Full backup, completed worker and actual inventory.
            require(self.units.select_candidate() is True)
            self.selected_guard()
            require(self.transition.transition_candidate(self.selected_guard) is True)
            self.selected_guard()
            self.selection_guard()  # Full proof again before a service start claim.
            return dict(status='purchase-selected-stopped', admissionOpened=False, releaseReady=False)
    return EdgeSwitch


class Repair:
    def __init__(self, original, E, C, verify, source_directory, backup, files, report):
        self.original, self.E, self.C, self.verify, self.backup = original, E, C, verify, backup
        self.files, self.report = files, report
        self.folder = C.PRIVATE / FOLDER
        require(not self.exists(self.folder), 'PURCHASE_EDGE_REPAIR_ALREADY_ATTEMPTED')
        frozen = json.loads(C.read(C.PRIVATE / 'purchase-plan.json', mode=0o400))
        self.inputs = E.I.HostInputs(C, verify, plan_sha256=frozen['planSha256'])
        try:
            self.old_files = self.inputs.files
            self.validate_payload()
            self.window = RepairWindow(self)
            scope = dict(executionId=E.I.R.ID, **E.I.IDENTITIES, deliverySha256=E.I.D.SOURCE, image=E.I.IMAGE)
            def denied(*args):
                raise ValueError('PURCHASE_EDGE_REPAIR_CANNOT_INSTALL')
            self.session = E.P.PurchaseSession(C, self.inputs.progress, scope, **E.I.BASELINE,
                configuration_sha256=E.I.CONFIGURATION, source_directory=source_directory,
                verify_sources=verify, authorize=denied, environment=denied, other_writers=None,
                previous_worker=denied, host_inputs=self.inputs, report=report, completion_window=self.window)
            self.host_key = E.I.K.HostKey(C); self.host_key.check()
            runtime, _ = self.session.runtime.public_files()
            expected = {short: (role, runtime['template']['compose']['services'][role]['environment']['POSTGRES_USER'],
                runtime['template']['compose']['services'][role]['environment']['POSTGRES_DB'],
                runtime['template']['compose']['services'][role]['image'])
                for role, short in (('app-db', 'app'), ('identity-db', 'identity'))}
            require(backup.SOURCES == expected)
            self.old = E.F.PurchaseCompletion(self.session, backup, self.host_key, self.inputs.credentials,
                **self.options(old=True), action='stop')
            require(self.old.switch.receipt('start') and self.old.switch.receipt('stop'))
            self.observed = self.old.switch.reader.read()
            require(self.observed['revision'] == 3196 and self.observed['runtimeTemplateSha256'] == OLD_TEMPLATE
                    and self.observed['status'] == 'stopped' and self.observed['pending'] is None
                    and self.observed['resources']['container'] == {} and self.observed['resources']['network'] == {})
            require(sha(self.old.switch.new_state.RUNTIME.canonical(self.observed) + b'\n') == STATE_SHA,
                    'PURCHASE_EDGE_OBSERVED_STATE_CHANGED')
        except BaseException:
            self.inputs.close()
            raise

    @staticmethod
    def exists(path):
        return path.exists() or path.is_symlink()

    def options(self, old=False):
        def authorization(action, plan, record):
            require(action in (('stop',) if old else ('select', 'start', 'stop')))
            require(self.inputs.lease() is True and self.session.flow.frozen()['plan'] == plan
                    and record['planSha256'] == self.session.flow.journal(self.session.flow.frozen()).plan_sha)
            require(record['afterManifestSha256'] == (self.E.I.MANIFEST if old else MANIFEST_SHA))
            return True
        return dict(receipt_raw=self.inputs.receipt, receipt_sha256=self.E.I.RECEIPT_SHA,
            web_read=self.inputs.web_read, manifest_sha256=self.E.I.MANIFEST,
            authorize=authorization, environment=None, other_writers=None, host_inputs=self.inputs)

    def validate_payload(self):
        require(set(self.files) == set(self.old_files))
        manifest = json.loads(self.files['ai-deployment-manifest.json'])
        require(sha(self.files['ai-deployment-manifest.json']) == MANIFEST_SHA
                and manifest['destination'] == TARGET.as_posix())
        # Public asset bytes and API/database/agent images are unchanged.
        for name, raw in self.old_files.items():
            if name.startswith('management-web/') and not name.endswith('/management-web-manifest.json'):
                require(self.files[name] == raw)
        before = json.loads(self.old_files['runtime/linux-runtime-template.json'])
        after = json.loads(self.files['runtime/linux-runtime-template.json'])
        expected = json.loads(json.dumps(before).replace(str(OLD), str(TARGET)))
        for launcher in expected['launchers']:
            if launcher['name'] == 'remote-edge.mjs':
                raw = self.files['release/' + self.E.I.R.ID + '/remote-edge.mjs']
                launcher.update(bytes=len(raw), sha256=sha(raw))
        require(after == expected and sha(self.files['runtime/linux-runtime-template.json']) == manifest['newTemplateSha256'])

    def preflight(self):
        self.report('verify-stopped-purchase-and-original-backup')
        self.window.facts()
        require(self.old.switch.reader.read() == self.observed)
        require(self.old.switch.closed() and self.old.switch.delivery() and self.old.switch.stopped())
        require(self.old.switch.binding.verify_effective_units('after') is True)
        self.old.guard('stop', self.old.plan, self.old.switch.record)
        require(self.old.switch.reader.read() == self.observed)
        require(not self.exists(TARGET / 'admission/open.json'))
        return True

    def stage(self):
        self.report('stage-separate-corrected-runtime')
        require(not self.exists(TARGET), 'PURCHASE_EDGE_RUNTIME_ALREADY_STAGED')
        for parent in TARGET.parents:
            self.C.directory(parent)
        TARGET.mkdir(mode=0o755)
        for name, raw in self.files.items():
            path = TARGET / name
            path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
            self.C.write_new(path, raw, 0o555 if name.endswith('.sh') else 0o444)
        (TARGET / 'admission').mkdir(mode=0o755)
        self.C.fsync_directory(TARGET)
        self.C.fsync_directory(TARGET.parent)
        self.verify_files()

    def verify_files(self):
        require(self.verify() is True)
        for folder, files in ((OLD, self.old_files), (TARGET, self.files)):
            for n, raw in files.items():
                require(self.C.read(folder / n) == raw, 'PURCHASE_EDGE_RUNTIME_FILE_CHANGED')
        return True

    def switch_record(self):
        record = copy.deepcopy(self.old.switch.record)
        record.update(beforeManifestSha256=self.E.I.MANIFEST, beforeTemplateSha256=OLD_TEMPLATE,
            afterManifestSha256=MANIFEST_SHA,
            afterTemplateSha256=json.loads(self.files['ai-deployment-manifest.json'])['newTemplateSha256'],
            fromDirectory=str(OLD), toDirectory=str(TARGET))
        return record

    def run(self):
        try:
            self.preflight()
            self.stage()
            self.report('bind-one-shot-edge-repair-window')
            self.window.issue()
            self.C.write_new(self.folder / 'switch.json', self.C.canonical(self.switch_record()), 0o400)
            old_delivery = self.inputs.delivery
            def delivery():
                require(self.window.facts() is True and self.old.switch.gate.verify() is False
                        and old_delivery() is True and self.verify_files() is True)
                return True
            self.inputs.delivery = delivery
            base = self.E.F.S.PurchaseSwitch
            try:
                self.E.F.S.PurchaseSwitch = make_switch_class(self.E.F.S, self)
                completion = self.E.F.PurchaseCompletion(self.session, self.backup, self.host_key,
                    self.inputs.credentials, **self.options())
            finally:
                self.E.F.S.PurchaseSwitch = base
            self.report('select-corrected-runtime-and-start-once')
            require(completion.finish()['status'] == 'purchase-ready-closed')
            self.report('verify-purchase-schema-and-open-access')
            admission = self.E.A.Admission(self.session, self.inputs, completion.switch)
            admission.intent, admission.complete = self.folder / 'admission-intent.json', self.folder / 'admission-complete.json'
            result = admission.open(completion)
            self.window.facts()
            return dict(result, originalRecordsPreserved=True, originalWindowRenewed=False,
                installationRerun=False, correctedRuntime=str(TARGET), repairWindowSeconds=1800,
                volumesRemoved=False, mobileBuilds=0, imagesBuilt=0)
        finally:
            self.inputs.close()


def main():
    began = time.monotonic()
    summary = dict(status='purchase-edge-repair-stopped', sourceCommit=SOURCE_COMMIT,
                   installationRerun=False, automaticRetry=False, paymentTested=False, mobileBuilds=0)
    def report(stage):
        summary['stage'] = stage
        print(json.dumps(dict(status='purchase-edge-repair-progress', stage=stage,
                              elapsedSeconds=round(time.monotonic() - began))), flush=True)
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0
                and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
        require(sys.argv[1:] == ['repair-installed-purchase-edge'])
        os.umask(0o022); sys.dont_write_bytecode = True
        report('verify-pinned-original-controller')
        original = types.ModuleType('verified_purchase_completion'); original.__file__ = str(ORIGINAL)
        exec(compile(read_original(), str(ORIGINAL), 'exec'), original.__dict__)
        source, _, verify, execution, backup = original.prepare()
        common = execution.I.L.load_common(execution.I.R.ROOT / 'operations/deployment-common.py')
        common.target()
        result = Repair(original, execution, common, verify, str(source / 'frozen/maintenance'),
                        backup, payload(), report).run()
        require(result['status'] == 'purchase-service-live' and result['admissionOpened'] is True)
        summary.update(result, stage='complete')
    except (Exception, KeyboardInterrupt) as error:
        code = str(error)
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = 'PURCHASE_EDGE_REPAIR_FAILED'
        frames = traceback.extract_tb(error.__traceback__)
        summary.update(code=code, errorType=type(error).__name__, liveStateVerified=False,
            errorLocation=Path(frames[-1].filename).name + ':' + str(frames[-1].lineno) if frames else 'unknown')
        print(json.dumps(dict(summary, elapsedSeconds=round(time.monotonic() - began)), sort_keys=True), flush=True)
        return 1
    print(json.dumps(dict(summary, elapsedSeconds=round(time.monotonic() - began)), sort_keys=True), flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
