"""One exact stopped, already-selected runtime -> corrected validation -> admission.

Reuses the immutable edge-repair payload and original installed session. Never
stages a runtime, transitions owner state, edits units, or reruns installation.
Only this new grant/claims may be created; all earlier attempts stay immutable.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import sys
import time
import types

SOURCE_COMMIT = None
PATCHES = None
PATCH_SHA = None
EDGE_RUNNER = Path('/var/tmp/ido-purchase-edge-repair-a0eace6f7b3a/run.py')
EDGE_SHA = '061014b35a7e927c2c8496e4d98ca64b7e936b9706d683edfda151c3a989844a'
STATE_SHA = '15b1f8c68a14548961ffec11f8d06af8b1c56b3aac7237a1c69011ad1ea41a3c'
TEMPLATE_SHA = 'b1b3b73a4ce04ef6ab748fbbe0426094c36f7e8b6348b74b392475229c27ac3a'
PRIOR_SHA = {
    'service-start-dispatch': '324c3f460a803b1246b24c61315c3be58bf7ae9186f6cd19ed902b5350fa3eba',
    'service-stop-dispatch': '222463c8d3f95971f7bbd91cc4a578a1da19a81efe8851c286e39878ae8a7cfb',
    'switch': 'c69b53fcdf0d94c33779d05080650cae5568e5801a9e2c234687a9cdfe0f5444',
    'window': 'c4695d63bcb1b03aca543e099f058cf690d9905279463ab0f9f7a753df3c9504',
}
FOLDER = 'purchase-live-validation-20261006-v1'


def require(ok, code='PURCHASE_VALIDATION_CONTINUATION_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pinned_runner(path, digest):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        meta = os.fstat(fd)
        require(stat.S_ISREG(meta.st_mode) and meta.st_uid == 0 and meta.st_nlink == 1
                and stat.S_IMODE(meta.st_mode) == 0o400 and 0 < meta.st_size < 16777216)
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(16777216)
        require(len(raw) == meta.st_size and sha(raw) == digest, 'PURCHASE_CONTROLLER_SOURCE_CHANGED')
        return raw
    finally:
        os.close(fd)


def module(name, raw, path):
    value = types.ModuleType(name)
    value.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), value.__dict__)
    return value


def install_validation(E, root):
    """Load complete reviewed modules; dependencies remain in verified 447 source.

    No source-file writes. Both completion and admission must use this boundary.
    The script digest authenticates PATCHES; individual hashes catch misassembly.
    """
    require(set(PATCHES) == set(PATCH_SHA) == {'purchase-switch.py', 'purchase-phase-boundary.py'})
    for name, raw in PATCHES.items():
        require(sha(raw.encode()) == PATCH_SHA[name], 'PURCHASE_VALIDATION_SOURCE_CHANGED')
    folder = root / 'host/ops/designer-orders'
    switch = module('validated_purchase_switch', PATCHES['purchase-switch.py'], folder / 'purchase-switch.py')
    phase = module('validated_purchase_phase', PATCHES['purchase-phase-boundary.py'], folder / 'purchase-phase-boundary.py')
    require(hasattr(phase.PhaseBoundary, 'live_plan') and callable(switch.failure_report))
    E.F.S, E.F.PH, E.A.P = switch, phase, phase
    return switch


def make_classes(R):
    class Window(R.RepairWindow):
        def __init__(self, repair):
            self.prior_folder = repair.C.PRIVATE / R.FOLDER
            self.prior = {n: repair.C.read(self.prior_folder / (n + '.json'), mode=0o400)
                          for n in PRIOR_SHA}
            require({n: sha(b) for n, b in self.prior.items()} == PRIOR_SHA,
                    'PURCHASE_PRIOR_REPAIR_RECORD_CHANGED')
            super().__init__(repair)
            previous = json.loads(self.prior['window'])
            require(previous['format'] == 'ido-purchase-edge-repair-window-v1'
                    and previous['windowSeconds'] == 1800
                    and self.clock.elapsed(previous['started'], self.clock.clock()) >= 1800,
                    'PURCHASE_PRIOR_REPAIR_WINDOW_NOT_EXPIRED')
            self.binding.update(sourceCommit=SOURCE_COMMIT,
                purpose='validate-already-selected-purchase-only', observedStateSha256=STATE_SHA,
                beforeManifestSha256=R.MANIFEST_SHA, fromDirectory=str(R.TARGET),
                priorRepairRecords=PRIOR_SHA, validationSources=PATCH_SHA,
                priorRepairRunnerSha256=EDGE_SHA, runtimeSelectionRerun=False)

        def facts(self):
            super().facts()
            for name, raw in self.prior.items():
                require(self.C.read(self.prior_folder / (name + '.json'), mode=0o400) == raw,
                        'PURCHASE_PRIOR_REPAIR_RECORD_CHANGED')
            for name in ('admission-intent', 'admission-complete'):
                require(not self.repair.exists(self.prior_folder / (name + '.json')))
            return True

        def issue(self):
            require(self.record is None and not self.repair.exists(self.path.parent),
                    'PURCHASE_VALIDATION_ALREADY_ATTEMPTED')
            self.repair.preflight()
            self.record = dict(format='ido-purchase-live-validation-window-v1', binding=self.binding,
                               started=self.clock.clock(), windowSeconds=1800)
            self.path.parent.mkdir(mode=0o700)
            self.C.fsync_directory(self.path.parent.parent)
            self.C.write_new(self.path, self.C.canonical(self.record), 0o400)
            self.check(self.stop, 'select')

    class Continuation(R.Repair):
        def __init__(self, original, E, C, verify, source_directory, backup, files, report):
            self.original, self.E, self.C, self.verify, self.backup = original, E, C, verify, backup
            self.files, self.report = files, report
            self.new_folder = self.folder = C.PRIVATE / FOLDER
            require(not self.exists(self.folder), 'PURCHASE_VALIDATION_ALREADY_ATTEMPTED')
            frozen = json.loads(C.read(C.PRIVATE / 'purchase-plan.json', mode=0o400))
            self.inputs = E.I.HostInputs(C, verify, plan_sha256=frozen['planSha256'])
            try:
                self.old_files = self.inputs.files
                self.validate_payload()
                require(json.loads(files['ai-deployment-manifest.json'])['newTemplateSha256'] == TEMPLATE_SHA)
                self.window = Window(self)
                scope = dict(executionId=E.I.R.ID, **E.I.IDENTITIES, deliverySha256=E.I.D.SOURCE, image=E.I.IMAGE)
                def denied(*args):
                    raise ValueError('PURCHASE_VALIDATION_CANNOT_INSTALL')
                self.session = E.P.PurchaseSession(C, self.inputs.progress, scope, **E.I.BASELINE,
                    configuration_sha256=E.I.CONFIGURATION, source_directory=source_directory,
                    verify_sources=verify, authorize=denied, environment=denied, other_writers=None,
                    previous_worker=denied, host_inputs=self.inputs, report=report, completion_window=self.window)
                self.host_key = E.I.K.HostKey(C)
                self.host_key.check()
                runtime, _ = self.session.runtime.public_files()
                expected = {short: (role, runtime['template']['compose']['services'][role]['environment']['POSTGRES_USER'],
                    runtime['template']['compose']['services'][role]['environment']['POSTGRES_DB'],
                    runtime['template']['compose']['services'][role]['image'])
                    for role, short in (('app-db', 'app'), ('identity-db', 'identity'))}
                require(backup.SOURCES == expected)
                # Authenticate the original timing record without running its
                # old-only phase guard against the selected corrected runtime.
                old = E.F.S.PurchaseSwitch(self.session.runtime, self.session.flow.journal(frozen), frozen['plan'],
                    receipt_raw=self.inputs.receipt, receipt_sha256=E.I.RECEIPT_SHA,
                    web_read=self.inputs.web_read, manifest_sha256=E.I.MANIFEST,
                    guard=denied, released=denied, credentials=self.inputs.credentials,
                    completion_window=self.window)
                self.old = types.SimpleNamespace(switch=old)
                require(C.read(old.intent, mode=0o400) == C.canonical(old.record)
                        and old.receipt('start') and old.receipt('stop'))
                previous_delivery = self.inputs.delivery
                def delivery():
                    require(self.window.facts() and old.gate.verify() is False
                            and previous_delivery() is True and self.verify_files() is True)
                    return True
                self.inputs.delivery = delivery
                # Observe the last attempt under its immutable switch/stop
                # records first. No new claim exists during this preflight.
                self.folder = self.window.prior_folder
                self.probe = self.completion('stop')
                require(self.probe.switch.receipt('start') and self.probe.switch.receipt('stop'))
                self.observed = self.probe.switch.reader.read()
                self.verify_observed(self.probe.switch)
            except BaseException:
                self.inputs.close()
                raise

        def verify_observed(self, switch):
            state = switch.reader.read()
            require(state == self.observed and state['revision'] == 3235
                    and state['runtimeTemplateSha256'] == TEMPLATE_SHA
                    and state['status'] == 'stopped' and state['pending'] is None
                    and state['resources']['container'] == {} and state['resources']['network'] == {},
                    'PURCHASE_SELECTED_STATE_CHANGED')
            require(sha(switch.new_state.RUNTIME.canonical(state) + b'\n') == STATE_SHA,
                    'PURCHASE_SELECTED_STATE_CHANGED')
            return True

        def completion(self, action):
            S = self.E.F.S
            base = S.PurchaseSwitch
            owner = self
            class Selected(R.make_switch_class(S, self)):
                def select(self):
                    self.selection_guard()
                    owner.verify_observed(self)
                    require(self.binding.verify_effective_units('after') is True)
                    self.selection_guard()
                    owner.verify_observed(self)
                    return dict(status='purchase-selected-stopped', admissionOpened=False, releaseReady=False)
            try:
                S.PurchaseSwitch = Selected
                return self.E.F.PurchaseCompletion(self.session, self.backup, self.host_key,
                    self.inputs.credentials, **self.options(), action=action)
            finally:
                S.PurchaseSwitch = base

        def preflight(self):
            self.report('verify-selected-stopped-state-and-original-backup')
            require(self.folder == self.window.prior_folder)
            s = self.probe.switch
            self.window.facts()
            self.verify_observed(s)
            require(s.closed() and s.delivery() and s.stopped())
            require(s.binding.verify_effective_units('after') is True)
            self.probe.guard('stop', self.probe.plan, s.record)
            self.verify_observed(s)
            return True

        def run(self):
            try:
                self.report('bind-independent-validation-window')
                self.window.issue()
                self.folder = self.new_folder
                self.C.write_new(self.folder / 'switch.json', self.C.canonical(self.switch_record()), 0o400)
                completion = self.completion('start')
                self.report('start-once-and-verify-rendered-runtime')
                require(completion.finish()['status'] == 'purchase-ready-closed')
                self.report('verify-purchase-schema-and-open-access')
                admission = self.E.A.Admission(self.session, self.inputs, completion.switch)
                admission.intent = self.folder / 'admission-intent.json'
                admission.complete = self.folder / 'admission-complete.json'
                result = admission.open(completion)
                self.window.facts()
                return dict(result, originalRecordsPreserved=True, originalWindowRenewed=False,
                    installationRerun=False, runtimeSelectionRerun=False, runtimeDirectory=str(R.TARGET),
                    volumesRemoved=False, mobileBuilds=0, imagesBuilt=0)
            finally:
                self.inputs.close()
    return Window, Continuation


def main():
    began = time.monotonic()
    summary = dict(status='purchase-validation-stopped', sourceCommit=SOURCE_COMMIT,
        installationRerun=False, runtimeSelectionRerun=False, automaticRetry=False,
        mobileBuilds=0, imagesBuilt=0, paymentTested=False, businessFlowsTested=False)
    switch = None
    def report(stage):
        summary['stage'] = stage
        print(json.dumps(dict(status='purchase-validation-progress', stage=stage,
            elapsedSeconds=round(time.monotonic() - began))), flush=True)
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0
                and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
        require(sys.argv[1:] == ['validate-installed-purchase'])
        os.umask(0o022)
        sys.dont_write_bytecode = True
        report('verify-original-controller-and-validation-sources')
        R = module('pinned_edge_repair', pinned_runner(EDGE_RUNNER, EDGE_SHA), EDGE_RUNNER)
        original = module('pinned_completion', R.read_original(), R.ORIGINAL)
        source, root, verify, E, backup = original.prepare()
        require(verify() is True)
        switch = install_validation(E, root)
        C = E.I.L.load_common(E.I.R.ROOT / 'operations/deployment-common.py')
        C.target()
        _, Continuation = make_classes(R)
        result = Continuation(original, E, C, verify, str(source / 'frozen/maintenance'),
            backup, R.payload(), report).run()
        require(result['status'] == 'purchase-service-live' and result['admissionOpened'] is True)
        summary.update(result, stage='complete')
    except (Exception, KeyboardInterrupt) as error:
        if switch is not None:
            print(json.dumps(switch.failure_report(error, summary.get('stage', 'prepare')), sort_keys=True), flush=True)
        summary.update(code='PURCHASE_VALIDATION_STOPPED', errorType=type(error).__name__, liveStateVerified=False)
        print(json.dumps(dict(summary, elapsedSeconds=round(time.monotonic() - began)), sort_keys=True), flush=True)
        return 1
    print(json.dumps(dict(summary, elapsedSeconds=round(time.monotonic() - began)), sort_keys=True), flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
