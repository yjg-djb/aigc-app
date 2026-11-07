"""Forward recovery of creation-review33 after ido-unified-switch-8147415d3844 failed at start-new (2026-11-07).

State left by that switch (verified read-only before any change): schema 0148 installed and verified (9 migrations),
review33 v1 selected, every container stopped, both gates closed, failure.json + recovery-required.json written.
Cause: the review33 API image ccf93ac3 refused to start on 0148 (bootstrap checked the 0138 ledger). The hotfix image
c77c82d6 differs from it only in server/bootstrap.mjs and its source manifest (host receipt faba3912...).

This controller embeds that switch's exact sealed controller (Codex v2 run.py) and reuses its modules unchanged: the
derivation, Host, health, units, state worker, schema verifier, retention and native checks. It adds one runtime,
review33 v2 = Codex's own review33 derivation with a new directory and the hotfix API image, and a recovery Host whose
"before" is review33 v1 (selected, stopped) and "after" is review33 v2. It never migrates, never restores a database,
never selects or starts review32 or review33 v1, and starts the service at most once.

Actions:
  preflight-review33-recovery   stage review33 v2 (a new inert directory, nothing points at it) if absent, compose the
                                recovery Host and run every read-only check. No unit, gate, state, database or service change.
  recover-review33-service      the same checks, then one intent: replace the failed attempt's disabled retention units,
                                select review33 v2, start once, verify the live 0148 ledger and schema, run all of
                                Codex's reopen checks, open admission, hand the daily retention over. On any failure:
                                close gates, stop, record recovery-required (no automatic retry, no rollback).
  prune-creation-review33       the daily retention job the recovery installs (Codex's maintain() on review33 v2).
"""
import base64
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import types

CODEX_ENTRY = None          # base85(gzip(Codex v2 run.py)), the controller of ido-unified-switch-8147415d3844.
CODEX_ENTRY_SHA = None
HOTFIX_RECEIPT = None       # The host receipt of ido-hotfix-api-23cef8d04f73, cross-checked against its printed digest.
HOTFIX_RECEIPT_SHA = None
HOTFIX_FOLDER = None
V1 = None                   # review33 v1 {manifest, template}; template equals the host's state.json (efc86215...).
V2 = None                   # review33 v2 {manifest, template}.
SOURCE_COMMIT = None

ID = '34bcd68236c945dcaa6c181b1d505867'
FAILED = 'creation-review33-switch-20261107-v2'
FAILED_UNIT = 'ido-unified-switch-8147415d3844.service'
FOLDER = 'creation-review33-recovery-20261107-v1'
V1_ROOT = '/srv/ido-mobile-candidate-v1/creation-review33-20261107-v1'
V2_ROOT = '/srv/ido-mobile-candidate-v1/creation-review33-20261107-v2'
SCHEMA_HEAD = '0148_display_payload_erasure_candidate'
REVIEW = dict(database='ido_mobile_candidate_' + ID, systemIdentifier='7683155203019587622', databaseOid='16384', schemaHead=SCHEMA_HEAD)
ACTIONS = ('preflight-review33-recovery', 'recover-review33-service', 'prune-creation-review33')
LEDGER_CHECK = r"""const ledger = await import('/app/server/candidates/designer-order-ledger.ts');
const profile = await import('/app/server/candidates/designer-order-host-profile.ts');
const { readFileSync } = await import('node:fs');
const display = ledger.designerOrderLedger(ledger.DISPLAY_RELEASE_SCHEMA), order = ledger.designerOrderLedger(ledger.DESIGNER_ORDER_SCHEMA);
const boot = readFileSync('/app/server/bootstrap.mjs', 'utf8');
const review = await import('/app/server/storage/postgres/agent-output-review-schema.ts');
const rewrite = review.EXPERIENCE_GUARD_REWRITE;
const ok = ledger.DISPLAY_RELEASE_SCHEMA === '0148_display_payload_erasure_candidate' && display.at(-1).id === ledger.DISPLAY_RELEASE_SCHEMA && order.at(-1).id === ledger.DESIGNER_ORDER_SCHEMA
  && display.length === order.length + 9 && typeof profile.selectDesignerOrderHostProfile === 'function'
  && boot.includes('orderProfile ? designerOrderLedger(orderProfile.schema) :') && !boot.includes('orderProfile ? designerOrderIntentsMigrations :')
  && boot.includes('import { designerOrderLedger } from "./candidates/designer-order-ledger.ts";')
  && typeof rewrite?.after === 'string' && rewrite.after.includes("then 'release_undelivered_v1' else route.undelivered_policy end;") && rewrite.before === 'NEW.undelivered_policy:=route.undelivered_policy;';
console.log(JSON.stringify({ displayLedgerHead: display.at(-1).id, displayLedgerLength: display.length, orderLedgerLength: order.length, bootstrapSelectsProfileLedger: ok }));
"""


def require(ok, code='REVIEW33_RECOVERY_REFUSED'):
    if ok is not True: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def code(error):
    value = str(error)
    return value if re.fullmatch('[A-Z0-9_]{1,100}', value) else type(error).__name__


def load(name, raw, path):
    result = types.ModuleType(name); result.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), result.__dict__)
    return result


def sealed_codex(entry_path):
    """Codex's v2 controller as a module. Its __file__ is this entry, so the retention unit runs this controller."""
    raw = gzip.decompress(base64.b85decode(CODEX_ENTRY))
    require(sha(raw) == CODEX_ENTRY_SHA, 'REVIEW33_RECOVERY_CODEX_CONTROLLER_CHANGED')
    return load('codex_unified_entry', raw, entry_path)


def replace_once(raw, before, after):
    require(raw.count(before) == 1, 'REVIEW33_RECOVERY_ANCHOR_CHANGED')
    return raw.replace(before, after)


def derive_v2(U, files, D1):
    """Codex's review33 derivation with its own CORE, a new destination and the hotfix API image (and its source commit)."""
    source = replace_once(files['derive-unified.py'], ("AFTER='" + V1_ROOT + "'").encode(), ("AFTER='" + V2_ROOT + "'").encode())
    source = replace_once(source, ("IMAGE_SOURCE='" + D1.IMAGE_SOURCE + "'").encode(), ("IMAGE_SOURCE='" + HOTFIX_RECEIPT['sourceCommit'] + "'").encode())
    D2 = U.load('review33_v2_derive', source, '/sealed-recovery/derive-review33-v2.py')
    D2.CORE = U.load('review33_v2_core', files['core-derive.py'], '/sealed-recovery/core-derive.py')
    D2.bind(dict(apiParentImage=D1.OLD_IMAGE, agentParentImage=D1.OLD_AGENT_IMAGE, sourceCommit=HOTFIX_RECEIPT['sourceCommit'],
                 apiImage=HOTFIX_RECEIPT['apiImage'], agentImage=D1.AGENT_IMAGE))
    require(D2.AFTER == V2_ROOT and D1.AFTER == V1_ROOT and D2.IMAGE != D1.IMAGE and D2.AGENT_IMAGE == D1.AGENT_IMAGE, 'REVIEW33_RECOVERY_DERIVATION_SCOPE')
    return D2


def derived(D1, D2, read32, web):
    expected1, expected2 = D1.derive(read32, web.__getitem__), D2.derive(read32, web.__getitem__)
    for files, pins in ((expected1, V1), (expected2, V2)):
        require(sha(files['ai-deployment-manifest.json']) == pins['manifest'] and sha(files['runtime/linux-runtime-template.json']) == pins['template'],
                'REVIEW33_RECOVERY_RUNTIME_PIN')
    return expected1, expected2


def verify_hotfix(C, E, D1, D2):
    """The hotfix receipt (root-owned, exact bytes) and the image itself: labels, layers, in-image proof and ledger selection."""
    E.RECEIPT_FOLDER = HOTFIX_FOLDER
    receipt = E.read_image_receipt()
    require(receipt == HOTFIX_RECEIPT and sha((json.dumps(receipt, sort_keys=True) + '\n').encode()) == HOTFIX_RECEIPT_SHA, 'REVIEW33_RECOVERY_RECEIPT_CHANGED')
    require(receipt['status'] == 'api-hotfix-image-built-not-deployed' and receipt['apiImage'] == D2.IMAGE and receipt['failedApiImage'] == D1.IMAGE
            and receipt['parentImage'] == D1.OLD_IMAGE and receipt['sourceCommit'] == D2.IMAGE_SOURCE, 'REVIEW33_RECOVERY_RECEIPT_SCOPE')
    new, failed, parent = (C.inspect('image', i) for i in (D2.IMAGE, D1.IMAGE, D1.OLD_IMAGE))
    require(new['Id'] == D2.IMAGE and failed['Id'] == D1.IMAGE and parent['Id'] == D1.OLD_IMAGE, 'REVIEW33_RECOVERY_IMAGE_MISSING')
    labels = new['Config'].get('Labels') or {}
    require({k: labels.get(k) for k in receipt['labels']} == receipt['labels']
            and new['RootFS']['Layers'][:len(parent['RootFS']['Layers'])] == parent['RootFS']['Layers']
            and len(new['RootFS']['Layers']) == len(failed['RootFS']['Layers']) == receipt['layers'], 'REVIEW33_RECOVERY_IMAGE_SHAPE')
    run = ['run', '--rm', '--pull=never', '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
           '--user=1000:1000', '--memory=512m', '--pids-limit=128', '--label', 'io.ido.ai-maintenance-execution=' + ID, '--entrypoint=node', D2.IMAGE]
    proof = json.loads(C.transient([*run, '/app/verify-unified-image.mjs', receipt['sourceManifestSha256']], D2.IMAGE, timeout=180, limit=16384))
    require(D1.canonical(proof) == D1.canonical(receipt['apiProof']), 'REVIEW33_RECOVERY_IMAGE_PROOF_CHANGED')
    ledger = json.loads(C.transient([*run, '--input-type=module', '-e', LEDGER_CHECK], D2.IMAGE, timeout=60, limit=4096))
    require(ledger == receipt['ledger'] and ledger['bootstrapSelectsProfileLedger'] is True, 'REVIEW33_RECOVERY_LEDGER_SELECTION')
    return dict(apiImage=D2.IMAGE, receiptSha256=HOTFIX_RECEIPT_SHA, proofVerified=True, ledgerSelection=ledger['displayLedgerHead'])


def view(D1, D2, expected1, read32):
    """What Codex's host_class reads from its derivation, for the recovery: before = review33 v1, after = review33 v2."""
    return types.SimpleNamespace(ID=D1.ID, BEFORE=D1.AFTER, AFTER=D2.AFTER, PARENT=V1['manifest'], OLD_TEMPLATE=V1['template'],
        OLD_IMAGE=D1.IMAGE, IMAGE=D2.IMAGE, OLD_AGENT_IMAGE=D1.AGENT_IMAGE, AGENT_IMAGE=D2.AGENT_IMAGE, IMAGE_SOURCE=D2.IMAGE_SOURCE,
        SOURCE=D1.SOURCE, OLD_WEB=sha(expected1['management-web/management-web-manifest.json']), AUTHORITY=D1.AUTHORITY,
        OLD_AUTHORITY=D1.OLD_AUTHORITY, sha=D1.sha, canonical=D1.canonical, derive=lambda read, web_read: D2.derive(read32, web_read))


def plan(R, expected2):
    return dict(format='ido-review33-forward-recovery-v1', operation=FOLDER, failedOperation=FAILED, failedUnit=FAILED_UNIT,
        beforeRuntime=R.BEFORE, afterRuntime=R.AFTER, beforeManifest=R.PARENT, afterManifest=sha(expected2['ai-deployment-manifest.json']),
        beforeImage=R.OLD_IMAGE, afterImage=R.IMAGE, agentImage=R.AGENT_IMAGE, imageSourceCommit=R.IMAGE_SOURCE, schema=SCHEMA_HEAD,
        migrationsExecuted=0, schemaChanges=0, startLimit=1, restoreOld=False, automaticDatabaseRestore=False, windowSeconds=3600,
        paidCalls=0, mobileBuilds=0)


def recovery_class(Host, S, C, D1, D2, expected1, expected2, read32, web, files, check_images):
    R = S.RETENTION
    PLAN = plan(types.SimpleNamespace(BEFORE=D1.AFTER, AFTER=D2.AFTER, PARENT=V1['manifest'], OLD_IMAGE=D1.IMAGE, IMAGE=D2.IMAGE,
                                      AGENT_IMAGE=D2.AGENT_IMAGE, IMAGE_SOURCE=D2.IMAGE_SOURCE), expected2)

    class Recovery(Host):
        def __init__(self):
            super().__init__()
            try:
                self.failed_folder = C.PRIVATE / FAILED
                self.folder = C.PRIVATE / FOLDER
                self.retention_replaced = False
            except BaseException:
                self.progress.close(); raise

        def verify_delivery(self):
            self.lease()
            require(D1.derive(read32, web.__getitem__) == expected1 and D2.derive(read32, web.__getitem__) == expected2, 'REVIEW33_RECOVERY_DERIVATION_CHANGED')
            for root, files_ in ((D1.AFTER, expected1), (D2.AFTER, expected2)):
                require(all(C.read(Path(root) / n, mode=0o444) == b for n, b in files_.items()), 'REVIEW33_RECOVERY_RUNTIME_CHANGED')
            require(all(C.inspect('image', i)['Id'] == i for i in (D2.IMAGE, D1.IMAGE, D1.AGENT_IMAGE)), 'REVIEW33_RECOVERY_IMAGE_MISSING')
            return True

        def guard(self, action='select'):
            self.lease()
            require(self.intent is not None and self.intent['scope'] == PLAN
                    and json.loads(C.read(self.folder / 'intent.json', mode=0o400)) == self.intent, 'REVIEW33_RECOVERY_INTENT_CHANGED')
            if self.cleanup_mode:
                require(action != 'start', 'REVIEW33_RECOVERY_CLEANUP_CANNOT_START')
                return True
            elapsed = self.window.elapsed(self.intent['started'], self.window.clock())
            require(elapsed < (2700 if action == 'start' else 3600), 'REVIEW33_RECOVERY_WINDOW_EXPIRED')
            return True

        def failed_units(self):
            return {p: v for p, v in R.own(self, self.failed_folder).items() if p.parent == R.ROOT}

        def verify_failed_attempt(self):
            folder = self.failed_folder
            C.directory(folder)
            value = lambda n: json.loads(C.read(folder / (n + '.json'), mode=0o400))
            require(sha(C.read(folder / 'maintenance.py', mode=0o400)) == CODEX_ENTRY_SHA, 'REVIEW33_RECOVERY_FAILED_RUNNER_CHANGED')
            intent = value('intent')
            require(intent['scope']['operation'] == FAILED and intent['scope']['afterManifest'] == V1['manifest']
                    and intent['scope']['afterImage'] == D1.IMAGE and intent['progressSha256'] == sha(self.initial_raw), 'REVIEW33_RECOVERY_FAILED_INTENT')
            require(value('failure') == dict(phase='start-new', code='AI_DEPLOY_COMMAND_FAILED', automaticRetry=False), 'REVIEW33_RECOVERY_FAILURE_CHANGED')
            require(value('recovery-required') == dict(admissionOpen=False, automaticRetry=False, volumesRemoved=False, databasesRestored=False),
                    'REVIEW33_RECOVERY_REQUIRED_CHANGED')
            require(value('schema-installed') == dict(schema=SCHEMA_HEAD, migrations=9, sqlSha256=sha(files['install.sql']), policyActivated=False, verified=True),
                    'REVIEW33_RECOVERY_SCHEMA_RECORD_CHANGED')
            require(value('after-start-claim') == dict(unit='ido-mobile-candidate-v1.service', runtime='after'), 'REVIEW33_RECOVERY_START_CLAIM_CHANGED')
            require(value('new-selected')['state']['runtimeTemplateSha256'] == V1['template'], 'REVIEW33_RECOVERY_SELECTION_RECORD_CHANGED')
            for name in ('complete', 'recovered-old', 'before-start-claim', 'retention-taken-over', 'retention-initial'):
                require(not (folder / (name + '.json')).exists() and not (folder / (name + '.json')).is_symlink(), 'REVIEW33_RECOVERY_FAILED_ATTEMPT_CHANGED')
            require(self.systemctl('show', FAILED_UNIT, '--property=ActiveState', '--value').strip() in (b'inactive', b'failed'), 'REVIEW33_RECOVERY_FAILED_JOB_ACTIVE')
            return True

        def precheck(self):
            """Read-only. Everything that can be checked while the service is stopped."""
            require(not self.folder.exists() and not self.folder.is_symlink(), 'REVIEW33_RECOVERY_ALREADY_CLAIMED')
            self.lease(); self.verify_delivery(); self.verify_failed_attempt()
            require(self.selected() == 'before', 'REVIEW33_RECOVERY_SELECTION_CHANGED')
            state = self.reader.read()
            require(state['runtimeTemplateSha256'] == V1['template'], 'REVIEW33_RECOVERY_STATE_CHANGED')
            require(all(g.verify() is False for g in self.gates.values()), 'REVIEW33_RECOVERY_GATE_OPEN')
            require(self.health.verify_all_stopped() is True, 'REVIEW33_RECOVERY_NOT_STOPPED')
            for volume in state['resources']['volume'].values():
                require(C.docker(['container', 'ls', '-aq', '--filter', 'volume=' + volume]).strip() == b'', 'REVIEW33_RECOVERY_VOLUME_IN_USE')
            for unit in self.units.UNITS:
                require(self.systemctl('show', unit, '--property=ActiveState', '--value').strip() in (b'inactive', b'failed'), 'REVIEW33_RECOVERY_UNIT_ACTIVE')
            require(self.binding.verify_effective_units('before') is True, 'REVIEW33_RECOVERY_UNITS_CHANGED')
            self.verify_release_inputs(); self.verify_startup_tls()
            images = check_images()
            native = S.NATIVE.host_preflight()
            R.verify_files(self, R.previous(self)); R.verify_files(self, self.failed_units())
            require(R.unit_state(self, R.NAME) == (b'disabled', b'inactive'), 'REVIEW33_RECOVERY_RETENTION_STATE')
            previous = R.unit_state(self, R.PREVIOUS)
            return dict(status='review33-recovery-preflight-passed', failedAttemptVerified=True, selected='review33-v1', stopped=True,
                gatesClosed=True, runtimeV2Staged=True, runtimeV2ManifestSha256=V2['manifest'], hotfix=images, nativeHost=native,
                previousRetentionTimer=[x.decode() for x in previous], schema=SCHEMA_HEAD, servicesChanged=False, databaseWrites=0, mobileBuilds=0)

        def replace_retention(self):
            """The failed attempt's units (disabled, inactive, its runner can never prune review33 v2) are replaced by ours."""
            self.guard()
            old = self.failed_units(); R.verify_files(self, old)
            require(R.unit_state(self, R.NAME) == (b'disabled', b'inactive')
                    and self.systemctl('show', R.NAME + '.service', '--property=ActiveState', '--value').strip() in (b'inactive', b'failed'),
                    'REVIEW33_RECOVERY_RETENTION_STATE')
            self.record('retention-leftover-replaced', dict(attempt=FAILED, units=[R.NAME + '.service', R.NAME + '.timer']))
            for path in old: path.unlink()
            self.systemctl('daemon-reload')
            self.retention_replaced = True
            for path, (raw, mode) in R.own(self).items(): C.write_new(path, raw, mode)
            C.command(['/usr/bin/systemd-analyze', 'verify', str(R.ROOT / (R.NAME + '.service')), str(R.ROOT / (R.NAME + '.timer'))], timeout=20)
            self.systemctl('daemon-reload'); R.verify(self)
            self.record('retention-installed', dict(timer=R.NAME + '.timer', retentionDays=30, enabled=False))

        def verify_live_schema(self):
            S.SCHEMA.live(self)
            bound = self.db.binding(self.reader.read())
            require(S.SCHEMA.ledger(C, bound[0]) == S.SCHEMA.INPUTS['after'], 'REVIEW33_RECOVERY_LEDGER_CHANGED')
            require(self.db.binding(self.reader.read()) == bound, 'REVIEW33_RECOVERY_DATABASE_CHANGED')
            self.record('schema-verified', dict(schema=SCHEMA_HEAD, ledgerEntries=len(S.SCHEMA.INPUTS['after']), migrationsExecuted=0, readOnly=True))

        def safe_stop(self):
            self.cleanup_mode = True
            try:
                if self.retention_replaced: R.disable_own(self)
            finally:
                self.close_gates(); self.stop_if_needed()
            self.record('recovery-required', dict(admissionOpen=False, automaticRetry=False, volumesRemoved=False, databasesRestored=False))

        def recover(self):
            pre = self.precheck()
            self.intent = dict(scope=PLAN, started=self.window.clock(), review=REVIEW, progressSha256=sha(self.initial_raw), state=self.reader.read())
            self.folder.mkdir(mode=0o700); C.fsync_directory(self.folder.parent)
            self.record('intent', self.intent)
            self.schema_committed = True
            phase = 'retention-units'
            try:
                self.guard()
                self.record('failed-attempt-verified', dict(attempt=FAILED, failure='start-new', hotfixReceiptSha256=HOTFIX_RECEIPT_SHA))
                self.replace_retention()
                for p in ('select-review33-v2', 'start-review33-v2', 'verify-live-schema', 'verify-and-open'):
                    phase = p
                    print(json.dumps(dict(status='review33-recovery-progress', phase=phase)), flush=True)
                    if p == 'select-review33-v2': self.close_gates(); self.select()
                    elif p == 'start-review33-v2': self.start('after')
                    elif p == 'verify-live-schema': self.verify_live_schema()
                    else: self.reopen('after')
                return dict(status='creation-review33-service-live', recovered=True, failedOperation=FAILED, image=D2.IMAGE, failedImage=D1.IMAGE,
                    agentImage=D2.AGENT_IMAGE, imageSourceCommit=D2.IMAGE_SOURCE, runtime=D2.AFTER, runtimeManifestSha256=V2['manifest'],
                    schema=SCHEMA_HEAD, migrationsExecuted=0, admissionOpen=True, retentionTimer=R.NAME + '.timer', preflight=pre['status'],
                    automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)
            except BaseException as error:
                failure = dict(phase=phase, code=code(error), automaticRetry=False)
                print(json.dumps(dict(status='review33-recovery-stopping', **failure)), flush=True)
                try:
                    self.close_gates(); self.record('failure', failure); self.safe_stop()
                except BaseException as stop:
                    print(json.dumps(dict(status='review33-recovery-stop-failed', code=code(stop))), flush=True)
                    raise
                return dict(status='review33-recovery-required', admissionOpen=False, failure=failure, automaticRetry=False,
                    automaticDatabaseRestore=False, mobileBuilds=0)

    return Recovery


def main(action):
    require(action in ACTIONS, 'REVIEW33_RECOVERY_ACTION_REQUIRED')
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0)); os.umask(0o077)
    U = sealed_codex(Path(__file__))
    value, files = U.payload()
    D1, E, value = U.prepare(value, files)   # Reads and verifies the original review33 image receipt (ccf93ac3 / d614d73b).
    common = files['deployment-common.py']
    if action == 'prune-creation-review33':
        old = b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir='/run') as config:\n"
        common = replace_once(common, old, old.replace(b"dir='/run'", b'dir=PRIVATE'))
    C = U.load('unified_common', common, Path(D1.BEFORE) / 'operations/deployment-common.py'); C.target()
    web = {n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}
    read32 = lambda n: C.read(Path(D1.BEFORE) / n)
    D2 = derive_v2(U, files, D1)
    expected1, expected2 = derived(D1, D2, read32, web)
    E.verify_staged(C, types.SimpleNamespace(AFTER=D1.AFTER), expected1)   # review33 v1 exactly as derived, gate closed.
    if action != 'prune-creation-review33':
        U.verify_images(C, D1, value, files)    # The original receipt and both original successor proofs, unchanged.
        verify_hotfix(C, E, D1, D2)
        initial = C.read(C.PRIVATE / 'progress.json', mode=0o600)
        lease = C.Progress(json.loads(initial)['manifestSha256'])
        try:
            require(C.read(C.PRIVATE / 'progress.json', mode=0o600) == initial, 'REVIEW33_RECOVERY_LEASE_CHANGED')
            E.stage(C, D2, expected2)
        finally:
            lease.close()
    original = E.load

    def components(name, raw, path):
        m = original(name, raw, path)
        if name == 'mainline_switch':
            factory = m.host_class
            m.host_class = lambda *a, **k: recovery_class(factory(*a, **k), m, C, D1, D2, expected1, expected2, read32, web, files,
                                                          lambda: verify_hotfix(C, E, D1, D2))
        return m
    E.load = components
    host = E.compose(C, view(D1, D2, expected1, read32), expected2, web, value, files)
    try:
        if action == 'preflight-review33-recovery': result = host.precheck()
        elif action == 'recover-review33-service': result = host.recover()
        else: result = host.maintain()
        result['controllerCommit'] = SOURCE_COMMIT
        print(json.dumps(result, sort_keys=True), flush=True)
        return 0 if result['status'] in ('review33-recovery-preflight-passed', 'creation-review33-service-live', 'creation-review33-retention-complete') else 2
    finally:
        host.close()


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2, 'REVIEW33_RECOVERY_ARGUMENTS')
        sys.exit(main(sys.argv[1]))
    except BlockingIOError:
        if len(sys.argv) == 2 and sys.argv[1] == 'prune-creation-review33':
            print(json.dumps(dict(status='creation-review33-retention-skipped-maintenance-busy')), flush=True); sys.exit(0)
        print(json.dumps(dict(status='review33-recovery-refused', code='REVIEW33_RECOVERY_MAINTENANCE_BUSY')), flush=True); sys.exit(1)
    except Exception as error:
        print(json.dumps(dict(status='review33-recovery-refused', code=code(error), automaticRetry=False, automaticDatabaseRestore=False,
                              mobileBuilds=0)), flush=True)
        sys.exit(1)
