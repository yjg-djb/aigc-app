"""A new bounded, service-only switch; legacy maintenance windows are not reused.

Verified loader supplies all modules. Database repair runs only after a healthy
reopening and has its own immutable field backup. No provider calls or migrations.
"""
import copy
import hashlib
import json
from pathlib import Path

IMAGE = 'sha256:d2f60407a1b786122a247ca1a86f9ec1d9c72812de7c11bb584aa48a1c4e2c0c'
MANIFEST = '073911a4499a1eff7c58d39978cbad90ffabc119f2bcf1dd6cae8900fdc29ce6'
TEMPLATE = 'afcfeabc8468c48de0519e0555f6a3cc6f2b29f8dc6a56facec8261be6408b12'
OLD_TEMPLATE = '3be4417fb01440a5ff120688b22369f10055dba5a1a3c1525259b7027f8074d8'
PREVIOUS = 'display-stability-switch-20260923-v1'
FOLDER = 'display-stability-switch-20260924-v2'
THEME_VERSION = '20260922-phone-v2'
SCOPE = dict(operation=FOLDER, afterManifest=MANIFEST, agentImage=IMAGE, windowSeconds=1800,
    newStarts=1, recoveryStarts=1, paidCalls=0, mobileBuilds=0, migrations=0,
    catalogProducts=5, conditionalCatalogRollback=True, databaseRestore=False,
    reopenAfterHealth=True, failureCleanup=True, themeVersion=THEME_VERSION,
    recoveredOperation=PREVIOUS)
OPERATIONS_SQL = """SELECT json_build_object(
 'schema',(SELECT json_agg(v ORDER BY version) FROM ai_operations.schema_version v),
 'mediaSchema',(SELECT json_agg(v ORDER BY version) FROM company_asset_lifecycle.schema_version v),
 'settings',(SELECT row_to_json(s) FROM ai_operations.settings s WHERE singleton=true),
 'bindings',(SELECT json_agg(b ORDER BY capability) FROM ai_operations.bindings b),
 'reviewAccepted',(SELECT count(*)=1 FROM ai_operations.bindings b JOIN ai_agent_safety_reviews r
 ON r.data_id=b.acceptance_data_id WHERE b.capability='review' AND r.scope_hash=b.scope
 AND r.state='completed' AND r.decision='allow' AND r.purpose='probe'));
"""


def require(ok):
    if ok is not True:
        raise ValueError('DISPLAY_SWITCH_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def error_code(error):
    value = str(error)
    if not value or len(value) > 100 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for c in value):
        return type(error).__name__
    return value


def operations_fingerprint(value):
    require(value['schema'] == [dict(version=1, checksum='b1eb145cdd63498011037939e4575bd53883d24496e5f11b1dc64b858e0d4f9e')])
    require(value['mediaSchema'] == [dict(version=1, checksum='6da571d76e2b9d5153e5bab011c5006c48519614a3cede626c289fd91f152725')])
    require(value['settings']['enabled'] is True and value['reviewAccepted'] is True)
    require({r['capability'] for r in value['bindings']} == {'dialogue', 'image', 'vision', 'review'}
            and len(value['bindings']) == 4)
    return dict(sha256=sha(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()))


def host_class(base, derive, stage_files, catalog, repair):
    for key, value in dict(BEFORE=derive.BEFORE, AFTER=derive.AFTER, OLD_MANIFEST=derive.PARENT,
            NEW_MANIFEST=MANIFEST, OLD_TEMPLATE=OLD_TEMPLATE, NEW_TEMPLATE=TEMPLATE,
            OPERATION_FOLDER=FOLDER, THEME_VERSION=THEME_VERSION).items():
        setattr(base, key, value)

    class Host(base.Switch):
        def verify_delivery(self):
            require(self.verifier.verify(self.installed_sha) == self.sources)
            source = json.loads(stage_files['display-repair-source.json'])
            expected = derive.derive(lambda name: self.C.read(Path(derive.BEFORE) / name),
                IMAGE, source['sourceCommit'], source['patches'])
            require(sha(expected['ai-deployment-manifest.json']) == MANIFEST)
            require(all(self.C.read(Path(derive.AFTER) / name, mode=0o444) == raw for name, raw in expected.items()))
            require(self.C.inspect('image', IMAGE)['Id'] == IMAGE)
            return True

        def live_review(self):
            # Current continuous-operations settings, not an expired one-off allowance.
            self.db.allowed[OPERATIONS_SQL] = 'json'
            return operations_fingerprint(self.db.database(OPERATIONS_SQL))

        def check(self):
            self.lease(); self.verify_delivery(); self.verify_release_inputs()
            require(self.selected() == 'before' and self.health.verify_ready('before', True) is True)
            self.live_database(); self.live_review(); self.binding.baseline_units()
            # The old/new themes are byte-identical and already hash-verified.
            # Check the actual login page BEFORE closing admission or stopping.
            require(self.theme_health() is True)
            previous = self.folder.parent / PREVIOUS
            old_intent = json.loads(self.C.read(previous / 'intent.json', mode=0o400))
            recovered = json.loads(self.C.read(previous / 'recovered-old.json', mode=0o400))
            require(old_intent['scope']['operation'] == PREVIOUS
                    and old_intent['scope']['afterManifest'] == MANIFEST
                    and recovered['runtime'] == 'before'
                    and recovered['manifestSha256'] == derive.PARENT
                    and recovered['servicesHealthy'] is True and recovered['admissionOpen'] is True)
            require(not (previous / 'catalog-before.json').exists())
            require(not self.folder.exists() and not self.folder.is_symlink())
            return dict(status='display-switch-preflight-passed', scope=SCOPE)

        def start(self, key):
            self.phase = 'start-' + key
            return super().start(key)

        def reopen(self, key):
            self.phase = 'reopen-' + key
            return super().reopen(key)

        def boundary(self):
            self.lease()
            require(callable(self.authorize) and self.authorize(copy.deepcopy(SCOPE)) is True)
            require(self.intent is not None and self.intent['scope'] == SCOPE
                    and json.loads(self.C.read(self.folder / 'intent.json', mode=0o400)) == self.intent)
            return True

        def guard(self, action='select'):
            self.boundary()
            if getattr(self, 'cleanup_mode', False):
                require(action != 'start')
                return True
            duration = self.window.elapsed(self.intent['started'], self.window.clock())
            require(duration < (1140 if action == 'start' else 1800))
            return True

        def safe_stop(self):
            self.cleanup_mode = True
            self.boundary(); self.close_gates()
            self.systemctl('stop', *self.units.UNITS, timeout=630)
            self.stopped()
            if not (self.folder / 'cleanup-complete.json').exists():
                self.record('cleanup-complete', dict(admissionOpen=False, automaticRetry=False, volumesRemoved=False))

        def restore_old(self):
            self.guard('start')
            self.close_gates()
            self.systemctl('stop', *self.units.UNITS, timeout=630)
            self.stopped(); self.select(reverse=True); self.start('before'); self.reopen('before')

        def apply(self, authorize):
            require(callable(authorize) and authorize(copy.deepcopy(SCOPE)) is True)
            self.authorize = authorize
            self.check()
            review = self.live_review()
            self.intent = dict(scope=SCOPE, started=self.window.clock(), review=review,
                progressSha256=sha(self.initial_raw), state=self.reader.read(),
                units={k: {n: v.decode() for n, v in row.items()} for k, row in self.binding.baseline_units().items()},
                dropins={k: v.decode() for k, v in self.units.dropins(derive.BEFORE).items()})
            self.folder.mkdir(mode=0o700); self.C.fsync_directory(self.folder.parent)
            self.record('intent', self.intent)
            try:
                self.phase = 'close-and-check-idle'
                self.guard(); self.close_gates()
                require(self.health.verify_ready('before', False) is True)
                self.live_database()
                require(self.live_review() == review)
                self.record('stop-claim', dict(units=list(self.units.UNITS)))
                self.phase = 'stop-and-select'
                self.systemctl('stop', *self.units.UNITS, timeout=630)
                self.stopped(); self.select(); self.start('after'); self.reopen('after')
            except BaseException as error:
                failure = dict(phase=self.phase, code=error_code(error), automaticRetry=False, databaseWrites=0)
                self.close_gates()
                self.record('failure', failure)
                try:
                    self.restore_old()
                except BaseException:
                    self.safe_stop()
                    raise
                return dict(status='display-repair-restored-old', admissionOpen=True, catalogApplied=False,
                            failure=failure)
            # Catalog repair is independent of image/runtime rollback and only starts
            # after all service checks pass. Ambiguous SQL results are never retried.
            try:
                result = catalog.apply(self, repair)
            except Exception:
                self.record('catalog-unconfirmed', dict(servicesHealthy=True, automaticRetry=False))
                return dict(status='display-service-live-catalog-unconfirmed', admissionOpen=True,
                            automaticRetry=False, paidCalls=0)
            return dict(status='display-repair-live', admissionOpen=True, catalog=result,
                        agentImage=IMAGE, paidCalls=0, deviceAccepted=False)

        def cleanup(self, authorize):
            require(callable(authorize) and authorize(copy.deepcopy(SCOPE)) is True)
            self.authorize = authorize
            self.intent = json.loads(self.C.read(self.folder / 'intent.json', mode=0o400))
            self.safe_stop()
            return dict(status='display-repair-stopped', admissionOpen=False)

        def rollback_catalog(self, authorize):
            require(callable(authorize) and authorize(copy.deepcopy(SCOPE)) is True)
            self.authorize = authorize
            self.intent = json.loads(self.C.read(self.folder / 'intent.json', mode=0o400))
            self.guard('finish')
            require(self.health.verify_ready('after', True) is True)
            before = json.loads(self.C.read(self.folder / 'catalog-before.json', mode=0o400))
            after = json.loads(self.C.read(self.folder / 'catalog-after.json', mode=0o400))
            catalog.check_after(repair, before, after)
            require(not (self.folder / 'catalog-rollback-dispatch.json').exists())
            self.record('catalog-rollback-dispatch', dict(products=5, conditional=True))
            bound = self.db.binding(self.reader.read())
            raw = self.C.docker(['exec', '-i', '--user', 'postgres', bound[0], 'psql', '-X', '--no-password',
                '-h', '/var/run/postgresql', '-U', 'postgres', '-d', repair.DATABASE,
                '-qAt', '-v', 'ON_ERROR_STOP=1'], catalog.transaction(repair, after, before).encode(), timeout=30, limit=65536)
            require(json.loads(raw) == before and self.db.binding(self.reader.read()) == bound)
            self.record('catalog-rollback-complete', dict(products=5))
            return dict(status='display-catalog-restored', products=5)

    return Host
