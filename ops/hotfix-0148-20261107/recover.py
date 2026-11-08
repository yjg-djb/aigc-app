"""Forward recovery of creation-review33, attempt 5 (2026-11-08).

History (each verified read-only before any change):
- ido-unified-switch-8147415d3844 installed schema 0148 (verified) and failed at start-new: review33 v1 (API ccf93ac3)
  refused because bootstrap checked the 0138 ledger.
- recovery attempt 1 (creation-review33-recovery-20261107-v1) selected review33 v2 (API c77c82d6, ledger fix) and failed
  at start: reproduced locally with the server's exact environment and Codex's own install.sql, two more defects:
  the review33 deployment contract was re-serialized with sorted keys (the API requires JSON.stringify order), and the
  0148 experience runtime rewrites the output review guard so the Agent host refused (fixed in API 1487fa7c).
  With both fixed the server's startup path reached readiness 200 locally (external services simulated).
- recovery attempt 2 (creation-review33-recovery-20261107-v2) selected review33 v3 (API 1487fa7c, ordered contract) and
  failed at start: the 0148 Agent host preflights /mobile-contract/wearable-display and /mobile-contract/vehicle-catalog-film
  through the edge, whose Agent allowlist only admitted manifest|schemas (CANDIDATE_TLS_PATH_REJECTED). The local
  reproduction had stubbed these network-only preflights.
- recovery attempt 3 (creation-review33-recovery-20261107-v3) selected review33 v4 (edge fixed) and failed at start: the
  display Agent runs Ark policy v3 (its model allowance is bound to v3), so it reports wearable-display and
  vehicle-catalog-film unavailable, and the API host refused to start on them. The user chose to restore service now and
  upgrade the Agent policy as a separate task; API 13e200a4 no longer gates host start on those two capabilities (each
  wearable / vehicle product submission still checks and refuses while unavailable).
- recovery attempt 4 (creation-review33-recovery-20261107-v4) started review33 v5, passed readiness and the live schema
  check, opened admission and failed Codex's post-open route check (UNIFIED_AUTHENTICATED_ROUTE_NOT_READY): the Agent host
  route families wearable / vehicle-product / display-vehicles were missing from isManagedAgentPath and fell through to the
  legacy AI traffic gate (503). API 17a8c19a routes them to the host; all 21 post-open checks pass locally.

This attempt: before = review33 v5 (selected, stopped), after = review33 v6 = v5 with the API image 17a8c19a. While
starting, the API container's output is kept in a root-only file of this operation so any further failure names its cause. It embeds the
exact sealed controller of the original switch (Codex v2 run.py) and reuses its derivation, Host, health, units, state
worker, schema verifier, retention and native checks. It never migrates, never restores a database, never starts
review32, review33 v1 or v2, and starts the service at most once.

Actions:
  preflight-review33-recovery   stage review33 v6 (new inert directory) if absent, compose the recovery Host and run every
                                read-only check. No unit, gate, state, database or service change.
  recover-review33-service      the same checks, then one intent: replace the failed attempt's disabled retention units,
                                select review33 v6, start once, verify the live 0148 ledger and schema, run all of Codex's
                                reopen checks, open admission, hand the daily retention over. On any failure: close gates,
                                stop, record recovery-required (no automatic retry, no rollback).
  prune-creation-review33       the daily retention job the recovery installs (Codex's maintain() on review33 v6).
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
HOTFIX_RECEIPT = None       # Host receipt of the API image for review33 v3, cross-checked against its printed digest.
HOTFIX_RECEIPT_SHA = None
HOTFIX_FOLDER = None
BEFORE_IMAGE = None         # {apiImage, sourceCommit} of review33 v5's API image (13e200a4, receipt 24b8e182...).
V1 = None                   # review33 v1 {manifest, template}: Codex's derivation; template equals the host state at failure 1.
V2 = None                   # review33 v2 {manifest, template}: attempt 1.
V3 = None                   # review33 v3 {manifest, template}: attempt 2.
V4 = None                   # review33 v4 {manifest, template}: attempt 3.
V5 = None                   # review33 v5 {manifest, template}: attempt 4, selected now (manifest b7f11e7e... on the host).
V6 = None                   # review33 v6 {manifest, template}.
FAILED_RUNNER_SHA = None    # sha256 of attempt 4's run.py, kept as its maintenance.py.
SOURCE_COMMIT = None

ID = '34bcd68236c945dcaa6c181b1d505867'
FAILED = 'creation-review33-recovery-20261107-v4'
FAILED_UNIT = 'ido-review33-recovery4-dba782c697ff.service'
FAILED_PHASE = 'verify-and-open'
FAILED_CODE = 'UNIFIED_AUTHENTICATED_ROUTE_NOT_READY'
FOLDER = 'creation-review33-recovery-20261107-v5'
V1_ROOT = '/srv/ido-mobile-candidate-v1/creation-review33-20261107-v1'
V2_ROOT = '/srv/ido-mobile-candidate-v1/creation-review33-20261107-v2'
V3_ROOT = '/srv/ido-mobile-candidate-v1/creation-review33-20261107-v3'
V4_ROOT = '/srv/ido-mobile-candidate-v1/creation-review33-20261107-v4'
V5_ROOT = '/srv/ido-mobile-candidate-v1/creation-review33-20261107-v5'
V6_ROOT = '/srv/ido-mobile-candidate-v1/creation-review33-20261107-v6'
EDGE = 'release/' + ID + '/remote-edge.mjs'
LAUNCHER = 'release/' + ID + '/api-start.mjs'
EDGE_OLD = rb'mobile-contract\/(?:manifest|schemas)'
EDGE_NEW = rb'mobile-contract\/(?:manifest|schemas|wearable-display|vehicle-catalog-film)'
LAUNCHER_OLD = rb'} catch { process.stdin.destroy(); process.stderr.write("AGENT_EXPERIENCE_API_START_FAILED\n"); process.exitCode = 64; }'
LAUNCHER_NEW = (rb'} catch (error) { process.stdin.destroy(); process.stderr.write("AGENT_EXPERIENCE_API_START_FAILED " + '
                rb'(/^[A-Z0-9_]{1,80}$/u.test(String(error?.code)) ? error.code : "UNCLASSIFIED") + "\n"); process.exitCode = 64; }')
API_CONTAINER = 'ido-mobile-candidate-v1-' + ID + '-api'
CONTRACT = 'release/' + ID + '/designer-deployment-contract.json'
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
  && typeof rewrite?.after === 'string' && rewrite.after.includes("then 'release_undelivered_v1' else route.undelivered_policy end;") && rewrite.before === 'NEW.undelivered_policy:=route.undelivered_policy;'
  && !readFileSync('/app/server/candidates/agent-app-resources.ts', 'utf8').includes('display.preflightWearableDisplay(),display.preflightVehicleProduct()')
  && readFileSync('/app/server/api/agent-app-routing.ts', 'utf8').includes('try-on|wearable|vehicle-product|display-vehicles)')
  && readFileSync('/app/server/bootstrap.mjs', 'utf8').includes('"/api/ai/wearable/source-media/content", "/api/ai/vehicle-product/source-media/content"]');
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


def derive_variant(U, files, D1, name, root, source_commit, image, ordered_contract, edge_and_launcher=False):
    """Codex's review33 derivation with its own CORE, another directory and API image, optionally writing the deployment
    contract in the key order the API compares byte for byte (designer-deployment-profile.mjs JSON.stringify(expected))."""
    source = replace_once(files['derive-unified.py'], ("AFTER='" + V1_ROOT + "'").encode(), ("AFTER='" + root + "'").encode())
    source = replace_once(source, ("IMAGE_SOURCE='" + D1.IMAGE_SOURCE + "'").encode(), ("IMAGE_SOURCE='" + source_commit + "'").encode())
    if ordered_contract:
        source = replace_once(source, b"files[prefix+'designer-deployment-contract.json']=canonical(contract)",
                              b"files[prefix+'designer-deployment-contract.json']=json.dumps(contract,separators=(',',':')).encode()")
    if edge_and_launcher:   # Before the launcher pins are recomputed, so the template and manifest pin the new bytes.
        anchor = b"files[prefix+'designer-bind-resources.mjs']=replace(files[prefix+'designer-bind-resources.mjs'],b'designer-orders-0138',b'display-products-0148')"
        source = replace_once(source, anchor, anchor + b"\n    files[prefix+'remote-edge.mjs']=replace(files[prefix+'remote-edge.mjs']," + repr(EDGE_OLD).encode() + b"," + repr(EDGE_NEW).encode() + b")"
                              + b"\n    files[prefix+'api-start.mjs']=replace(files[prefix+'api-start.mjs']," + repr(LAUNCHER_OLD).encode() + b"," + repr(LAUNCHER_NEW).encode() + b")")
    D = U.load('review33_' + name + '_derive', source, '/sealed-recovery/derive-review33-' + name + '.py')
    D.CORE = U.load('review33_' + name + '_core', files['core-derive.py'], '/sealed-recovery/core-derive-' + name + '.py')
    D.bind(dict(apiParentImage=D1.OLD_IMAGE, agentParentImage=D1.OLD_AGENT_IMAGE, sourceCommit=source_commit, apiImage=image, agentImage=D1.AGENT_IMAGE))
    require(D.AFTER == root and D.IMAGE == image and D.AGENT_IMAGE == D1.AGENT_IMAGE, 'REVIEW33_RECOVERY_DERIVATION_SCOPE')
    return D


def api_contract(parent_contract):
    """The exact bytes designerDeploymentEnabled() accepts for the 0148 profile."""
    p = json.loads(parent_contract)
    return json.dumps(dict(format='ido-designer-edge-contract-v1', sourceCommit=p['sourceCommit'], submissionScope=p['submissionScope'], schema=SCHEMA_HEAD,
        api=dict(host='0.0.0.0', port=8787, publishedPorts=[]), edge=dict(host='127.0.0.1', port=18443, admission='required')), separators=(',', ':')).encode()


def derived(Db, Da, read32, web):
    before, after = Db.derive(read32, web.__getitem__), Da.derive(read32, web.__getitem__)
    for files, pins in ((before, V5), (after, V6)):
        require(sha(files['ai-deployment-manifest.json']) == pins['manifest'] and sha(files['runtime/linux-runtime-template.json']) == pins['template'],
                'REVIEW33_RECOVERY_RUNTIME_PIN')
    contract = api_contract(read32(CONTRACT))
    env = json.loads(after['runtime/linux-runtime-template.json'])['compose']['services']['api']['environment']
    require(after[CONTRACT] == contract == before[CONTRACT] and env['DESIGNER_DEPLOYMENT_CONTRACT_SHA256'] == sha(contract), 'REVIEW33_RECOVERY_CONTRACT_ORDER')
    require(after[EDGE] == before[EDGE] and after[EDGE].count(EDGE_NEW) == 1 and after[LAUNCHER] == before[LAUNCHER]
            and after[LAUNCHER].count(LAUNCHER_NEW) == 1, 'REVIEW33_RECOVERY_EDGE_LAUNCHER')
    return before, after


def verify_hotfix(C, E, D1, Da):
    """The image receipt (root-owned, exact bytes) and the image itself: labels, layers, in-image proof and checks."""
    E.RECEIPT_FOLDER = HOTFIX_FOLDER
    receipt = E.read_image_receipt()
    require(receipt == HOTFIX_RECEIPT and sha((json.dumps(receipt, sort_keys=True) + '\n').encode()) == HOTFIX_RECEIPT_SHA, 'REVIEW33_RECOVERY_RECEIPT_CHANGED')
    require(receipt['status'] == 'api-hotfix-image-built-not-deployed' and receipt['apiImage'] == Da.IMAGE and receipt['failedApiImage'] == D1.IMAGE
            and receipt['parentImage'] == D1.OLD_IMAGE and receipt['sourceCommit'] == Da.IMAGE_SOURCE, 'REVIEW33_RECOVERY_RECEIPT_SCOPE')
    new, failed, parent = (C.inspect('image', i) for i in (Da.IMAGE, D1.IMAGE, D1.OLD_IMAGE))
    require(new['Id'] == Da.IMAGE and failed['Id'] == D1.IMAGE and parent['Id'] == D1.OLD_IMAGE, 'REVIEW33_RECOVERY_IMAGE_MISSING')
    labels = new['Config'].get('Labels') or {}
    require({k: labels.get(k) for k in receipt['labels']} == receipt['labels']
            and new['RootFS']['Layers'][:len(parent['RootFS']['Layers'])] == parent['RootFS']['Layers']
            and len(new['RootFS']['Layers']) == len(failed['RootFS']['Layers']) == receipt['layers'], 'REVIEW33_RECOVERY_IMAGE_SHAPE')
    run = ['run', '--rm', '--pull=never', '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
           '--user=1000:1000', '--memory=512m', '--pids-limit=128', '--label', 'io.ido.ai-maintenance-execution=' + ID, '--entrypoint=node', Da.IMAGE]
    proof = json.loads(C.transient([*run, '/app/verify-unified-image.mjs', receipt['sourceManifestSha256']], Da.IMAGE, timeout=180, limit=16384))
    require(D1.canonical(proof) == D1.canonical(receipt['apiProof']), 'REVIEW33_RECOVERY_IMAGE_PROOF_CHANGED')
    ledger = json.loads(C.transient([*run, '--input-type=module', '-e', LEDGER_CHECK], Da.IMAGE, timeout=60, limit=4096))
    require(ledger == receipt['ledger'] and ledger['bootstrapSelectsProfileLedger'] is True, 'REVIEW33_RECOVERY_IMAGE_CHECKS')
    return dict(apiImage=Da.IMAGE, receiptSha256=HOTFIX_RECEIPT_SHA, proofVerified=True, ledgerSelection=ledger['displayLedgerHead'])


def view(D1, Db, Da, expected_before, read32):
    """What Codex's host_class reads from its derivation, for this recovery: before = review33 v5, after = review33 v6."""
    return types.SimpleNamespace(ID=D1.ID, BEFORE=Db.AFTER, AFTER=Da.AFTER, PARENT=V5['manifest'], OLD_TEMPLATE=V5['template'],
        OLD_IMAGE=Db.IMAGE, IMAGE=Da.IMAGE, OLD_AGENT_IMAGE=D1.AGENT_IMAGE, AGENT_IMAGE=Da.AGENT_IMAGE, IMAGE_SOURCE=Da.IMAGE_SOURCE,
        SOURCE=D1.SOURCE, OLD_WEB=sha(expected_before['management-web/management-web-manifest.json']), AUTHORITY=D1.AUTHORITY,
        OLD_AUTHORITY=D1.OLD_AUTHORITY, sha=D1.sha, canonical=D1.canonical, derive=lambda read, web_read: Da.derive(read32, web_read))


def plan(R, expected_after):
    return dict(format='ido-review33-forward-recovery-v5', operation=FOLDER, failedOperation=FAILED, failedUnit=FAILED_UNIT,
        beforeRuntime=R.BEFORE, afterRuntime=R.AFTER, beforeManifest=R.PARENT, afterManifest=sha(expected_after['ai-deployment-manifest.json']),
        beforeImage=R.OLD_IMAGE, afterImage=R.IMAGE, agentImage=R.AGENT_IMAGE, imageSourceCommit=R.IMAGE_SOURCE, schema=SCHEMA_HEAD,
        contractKeyOrderFixed=True, edgeAgentPathsFixed=True, displayProductsGateStart=False, agentFamiliesManaged=True, migrationsExecuted=0, schemaChanges=0, startLimit=1, restoreOld=False, automaticDatabaseRestore=False,
        windowSeconds=3600, paidCalls=0, mobileBuilds=0)


def recovery_class(Host, S, C, D1, Db, Da, expected_before, expected_after, read32, web, files, check_images):
    R = S.RETENTION
    PLAN = plan(types.SimpleNamespace(BEFORE=Db.AFTER, AFTER=Da.AFTER, PARENT=V5['manifest'], OLD_IMAGE=Db.IMAGE, IMAGE=Da.IMAGE,
                                      AGENT_IMAGE=Da.AGENT_IMAGE, IMAGE_SOURCE=Da.IMAGE_SOURCE), expected_after)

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
            require(Db.derive(read32, web.__getitem__) == expected_before and Da.derive(read32, web.__getitem__) == expected_after,
                    'REVIEW33_RECOVERY_DERIVATION_CHANGED')
            for root, files_ in ((Db.AFTER, expected_before), (Da.AFTER, expected_after)):
                require(all(C.read(Path(root) / n, mode=0o444) == b for n, b in files_.items()), 'REVIEW33_RECOVERY_RUNTIME_CHANGED')
            require(all(C.inspect('image', i)['Id'] == i for i in (Da.IMAGE, Db.IMAGE, D1.AGENT_IMAGE)), 'REVIEW33_RECOVERY_IMAGE_MISSING')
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
            """Attempt 4 exactly as it ended: started v5 once, passed the schema check, failed while verifying/opening, stopped,
            recovery-required, never completed and never took the retention over."""
            folder = self.failed_folder
            C.directory(folder)
            value = lambda n: json.loads(C.read(folder / (n + '.json'), mode=0o400))
            require(sha(C.read(folder / 'maintenance.py', mode=0o400)) == FAILED_RUNNER_SHA, 'REVIEW33_RECOVERY_FAILED_RUNNER_CHANGED')
            intent = value('intent')
            require(intent['scope']['operation'] == FAILED and intent['scope']['afterManifest'] == V5['manifest'] and intent['scope']['beforeManifest'] == V4['manifest']
                    and intent['scope']['afterImage'] == Db.IMAGE and intent['progressSha256'] == sha(self.initial_raw), 'REVIEW33_RECOVERY_FAILED_INTENT')
            require(value('failure') == dict(phase=FAILED_PHASE, code=FAILED_CODE, automaticRetry=False), 'REVIEW33_RECOVERY_FAILURE_CHANGED')
            require(value('recovery-required') == dict(admissionOpen=False, automaticRetry=False, volumesRemoved=False, databasesRestored=False),
                    'REVIEW33_RECOVERY_REQUIRED_CHANGED')
            require(value('after-start-claim') == dict(unit='ido-mobile-candidate-v1.service', runtime='after'), 'REVIEW33_RECOVERY_START_CLAIM_CHANGED')
            require(value('new-selected')['state']['runtimeTemplateSha256'] == V5['template'], 'REVIEW33_RECOVERY_SELECTION_RECORD_CHANGED')
            require(value('schema-verified') == dict(schema=SCHEMA_HEAD, ledgerEntries=136, migrationsExecuted=0, readOnly=True), 'REVIEW33_RECOVERY_SCHEMA_RECORD_CHANGED')
            for name in ('complete', 'recovered-old', 'before-start-claim', 'retention-taken-over', 'retention-initial'):
                require(not (folder / (name + '.json')).exists() and not (folder / (name + '.json')).is_symlink(), 'REVIEW33_RECOVERY_FAILED_ATTEMPT_CHANGED')
            original = C.PRIVATE / 'creation-review33-switch-20261107-v2'
            require(json.loads(C.read(original / 'schema-installed.json', mode=0o400)) == dict(schema=SCHEMA_HEAD, migrations=9,
                    sqlSha256=sha(files['install.sql']), policyActivated=False, verified=True)
                    and not (original / 'complete.json').exists(), 'REVIEW33_RECOVERY_SCHEMA_RECORD_CHANGED')
            require(self.systemctl('show', FAILED_UNIT, '--property=ActiveState', '--value').strip() in (b'inactive', b'failed'), 'REVIEW33_RECOVERY_FAILED_JOB_ACTIVE')
            return True

        def precheck(self):
            """Read-only. Everything that can be checked while the service is stopped."""
            require(not self.folder.exists() and not self.folder.is_symlink(), 'REVIEW33_RECOVERY_ALREADY_CLAIMED')
            self.lease(); self.verify_delivery(); self.verify_failed_attempt()
            require(self.selected() == 'before', 'REVIEW33_RECOVERY_SELECTION_CHANGED')
            state = self.reader.read()
            require(state['runtimeTemplateSha256'] == V5['template'], 'REVIEW33_RECOVERY_STATE_CHANGED')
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
            return dict(status='review33-recovery-preflight-passed', failedAttemptVerified=True, selected='review33-v5', stopped=True,
                gatesClosed=True, runtimeV6Staged=True, runtimeV6ManifestSha256=V6['manifest'], agentFamiliesManaged=True, contractKeyOrderFixed=True, edgeAgentPathsFixed=True,
                displayProductsGateStart=False, hotfix=images,
                nativeHost=native, previousRetentionTimer=[x.decode() for x in previous], schema=SCHEMA_HEAD, servicesChanged=False,
                databaseWrites=0, mobileBuilds=0)

        def replace_retention(self):
            """The failed attempt's units (disabled, inactive, its runner can never prune review33 v6) are replaced by ours."""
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

        def start(self, key):
            """Codex's start, while the API container's output is kept in this operation's root-only api-start.log."""
            import subprocess, threading, time
            log = self.folder / 'api-start.log'
            def capture():
                # The supervisor creates the container before starting it; follow would end at once. Poll the tail
                # until the container has existed and is gone, keeping the latest snapshot.
                docker = ['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock']
                seen, deadline = False, time.monotonic() + 900
                try:
                    while time.monotonic() < deadline:
                        got = subprocess.run([*docker, 'logs', '--tail', '400', API_CONTAINER], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=15)
                        if got.returncode == 0:
                            seen = True
                            if got.stdout:
                                temporary = self.folder / '.api-start.log.partial'
                                fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
                                with os.fdopen(fd, 'wb') as out: out.write(got.stdout[-400000:])
                                os.replace(temporary, log)
                        elif seen: return
                        time.sleep(0.5)
                except Exception: pass
            watcher = threading.Thread(target=capture, daemon=True); watcher.start()
            try: return super().start(key)
            except BaseException:
                watcher.join(60)
                try:
                    raw = log.read_bytes()[-200000:].decode('utf-8', 'replace').splitlines()
                    keep = [line[:300] for line in raw if 'START_FAILED' in line or '"level":"error"' in line or '"level":"warn"' in line][-12:]
                    print(json.dumps(dict(status='review33-recovery-api-output', lines=keep, logBytes=log.stat().st_size), ensure_ascii=False), flush=True)
                except Exception: print(json.dumps(dict(status='review33-recovery-api-output', lines=[], captured=False)), flush=True)
                raise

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
                self.record('failed-attempt-verified', dict(attempt=FAILED, failure=FAILED_PHASE, hotfixReceiptSha256=HOTFIX_RECEIPT_SHA))
                self.replace_retention()
                for p in ('select-review33-v6', 'start-review33-v6', 'verify-live-schema', 'verify-and-open'):
                    phase = p
                    print(json.dumps(dict(status='review33-recovery-progress', phase=phase)), flush=True)
                    if p == 'select-review33-v6': self.close_gates(); self.select()
                    elif p == 'start-review33-v6': self.start('after')
                    elif p == 'verify-live-schema': self.verify_live_schema()
                    else: self.reopen('after')
                return dict(status='creation-review33-service-live', recovered=True, failedOperation=FAILED, image=Da.IMAGE, failedImage=Db.IMAGE,
                    agentImage=Da.AGENT_IMAGE, imageSourceCommit=Da.IMAGE_SOURCE, runtime=Da.AFTER, runtimeManifestSha256=sha(expected_after['ai-deployment-manifest.json']),
                    contractKeyOrderFixed=True, edgeAgentPathsFixed=True, displayProductsGateStart=False, agentFamiliesManaged=True, wearableAndVehicleAvailable=False,
                    schema=SCHEMA_HEAD, migrationsExecuted=0, admissionOpen=True, retentionTimer=R.NAME + '.timer',
                    preflight=pre['status'], automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)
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
    expected1 = D1.derive(read32, web.__getitem__)
    require(sha(expected1['ai-deployment-manifest.json']) == V1['manifest'] and sha(expected1['runtime/linux-runtime-template.json']) == V1['template'],
            'REVIEW33_RECOVERY_RUNTIME_PIN')
    Db = derive_variant(U, files, D1, 'v5', V5_ROOT, BEFORE_IMAGE['sourceCommit'], BEFORE_IMAGE['apiImage'], True, True)
    Da = derive_variant(U, files, D1, 'v6', V6_ROOT, HOTFIX_RECEIPT['sourceCommit'], HOTFIX_RECEIPT['apiImage'], True, True)
    expected_before, expected_after = derived(Db, Da, read32, web)
    E.verify_staged(C, types.SimpleNamespace(AFTER=V5_ROOT), expected_before)   # review33 v5 exactly as derived, gate closed.
    if action != 'prune-creation-review33':
        U.verify_images(C, D1, value, files)    # The original receipt and both original successor proofs, unchanged.
        verify_hotfix(C, E, D1, Da)
        initial = C.read(C.PRIVATE / 'progress.json', mode=0o600)
        lease = C.Progress(json.loads(initial)['manifestSha256'])
        try:
            require(C.read(C.PRIVATE / 'progress.json', mode=0o600) == initial, 'REVIEW33_RECOVERY_LEASE_CHANGED')
            E.stage(C, Da, expected_after)
        finally:
            lease.close()
    original = E.load

    def components(name, raw, path):
        m = original(name, raw, path)
        if name == 'mainline_switch':
            factory = m.host_class
            m.host_class = lambda *a, **k: recovery_class(factory(*a, **k), m, C, D1, Db, Da, expected_before, expected_after, read32, web, files,
                                                          lambda: verify_hotfix(C, E, D1, Da))
        return m
    E.load = components
    host = E.compose(C, view(D1, Db, Da, expected_before, read32), expected_after, web, value, files)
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
