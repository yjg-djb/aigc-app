"""Reuse the installed runtime lifecycle; add a backed-up, additive DB extension."""
import copy
import json
from pathlib import Path

FOLDER = 'designer-flow-switch-20260924-v1'


def require(ok, code='DESIGNER_FLOW_SWITCH_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def error_code(error):
    value = str(error)
    return value if value and len(value) <= 100 and all(c in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for c in value) else type(error).__name__


def scope(derive, manifest, template):
    return {'operation': FOLDER, 'beforeManifest': derive.PARENT, 'afterManifest': manifest,
        'afterTemplate': template, 'images': derive.IMAGES, 'sourceCommit': derive.SOURCE,
        'schemaChecksum': derive.SCHEMA, 'databaseBackup': True, 'additiveSchema': True,
        'retainSchemaOnRollback': True, 'automaticDatabaseRestore': False, 'paidCalls': 0,
        'mobileBuilds': 0, 'newStarts': 1, 'recoveryStarts': 1, 'windowSeconds': 1800}


def host_class(base, derive, expected, operations, database, sql):
    manifest = derive.sha(expected['ai-deployment-manifest.json'])
    template = derive.sha(expected['runtime/linux-runtime-template.json'])
    plan = scope(derive, manifest, template)
    for key, value in {'BEFORE': derive.BEFORE, 'AFTER': derive.AFTER, 'OLD_MANIFEST': derive.PARENT,
        'NEW_MANIFEST': manifest, 'OLD_TEMPLATE': derive.OLD_TEMPLATE, 'NEW_TEMPLATE': template,
        'OPERATION_FOLDER': FOLDER, 'THEME_VERSION': '20260922-phone-v2'}.items():
        setattr(base, key, value)

    class Host(base.Switch):
        def verify_delivery(self):
            require(self.verifier.verify(self.installed_sha) == self.sources)
            require(derive.sha(self.C.read(Path(derive.BEFORE) / 'ai-deployment-manifest.json')) == derive.PARENT)
            require(all(self.C.read(Path(derive.AFTER) / name, mode=0o444) == raw for name, raw in expected.items()))
            for image in derive.IMAGES.values():
                require(self.C.inspect('image', image)['Id'] == image)
            return True

        def live_review(self):
            self.db.allowed[operations.OPERATIONS_SQL] = 'json'
            return operations.operations_fingerprint(self.db.database(operations.OPERATIONS_SQL))

        def check(self):
            self.lease()
            self.verify_delivery()
            self.verify_release_inputs()
            require(self.selected() == 'before' and self.health.verify_ready('before', True) is True)
            require(self.gates['after'].verify() is False)
            self.live_database()
            self.live_review()
            self.binding.baseline_units()
            require(self.theme_health() is True)
            present = database.status(self)
            require(not self.folder.exists() and not self.folder.is_symlink(), 'FLOW_OPERATION_ALREADY_EXISTS')
            return {'status': 'designer-flow-preflight-passed', 'scope': plan, 'schemaPresent': present,
                        'databaseWrites': 0, 'paidCalls': 0}

        def boundary(self):
            self.lease()
            require(callable(self.authorize) and self.authorize(copy.deepcopy(plan)) is True)
            require(self.intent is not None and self.intent['scope'] == plan
                and json.loads(self.C.read(self.folder / 'intent.json', mode=0o400)) == self.intent)

        def guard(self, action='select'):
            self.boundary()
            if getattr(self, 'cleanup_mode', False):
                require(action != 'start')
                return True
            duration = self.window.elapsed(self.intent['started'], self.window.clock())
            require(duration < (1140 if action == 'start' else 1800), 'FLOW_OPERATION_WINDOW_ELAPSED')
            return True

        def reopen(self, key):
            self.guard('finish')
            require(self.selected() == key and self.health.verify_ready(key, False) is True)
            require(self.web_health(key) is True and self.theme_health() is True)
            schema = database.recovery_status(self)
            if key == 'after':
                require(schema['present'] is True)
            gate = self.gates[key]
            self.C.write_new(gate.DIRECTORY / 'open.json', gate.RECORD, 0o444)
            require(self.health.verify_ready(key, True) is True)
            self.record('complete' if key == 'after' else 'recovered-old', {'runtime': key,
                'manifestSha256': manifest if key == 'after' else derive.PARENT,
                'servicesHealthy': True, 'admissionOpen': True, 'schema': schema, 'paidCalls': 0,
                'mobileBuilds': 0, 'deviceAccepted': False})

        def safe_stop(self):
            self.cleanup_mode = True
            self.boundary()
            self.close_gates()
            self.systemctl('stop', *self.units.UNITS, timeout=630)
            self.stopped()
            if not (self.folder / 'cleanup-complete.json').exists():
                self.record('cleanup-complete', {'admissionOpen': False, 'automaticRetry': False,
                    'volumesRemoved': False, 'automaticDatabaseRestore': False})

        def restore_old(self):
            self.guard('start')
            self.close_gates()
            self.systemctl('stop', *self.units.UNITS, timeout=630)
            self.stopped()
            self.select(reverse=True)
            self.start('before')
            self.reopen('before')

        def apply(self, authorize):
            require(callable(authorize) and authorize(copy.deepcopy(plan)) is True)
            self.authorize = authorize
            self.check()
            review = self.live_review()
            self.intent = {'scope': plan, 'started': self.window.clock(), 'review': review,
                'progressSha256': derive.sha(self.initial_raw), 'state': self.reader.read(),
                'units': {k: {n: v.decode() for n, v in row.items()} for k, row in self.binding.baseline_units().items()},
                'dropins': {k: v.decode() for k, v in self.units.dropins(derive.BEFORE).items()}}
            self.folder.mkdir(mode=0o700)
            self.C.fsync_directory(self.folder.parent)
            self.record('intent', self.intent)
            stop_claimed = False
            phase = 'close-and-check-idle'
            try:
                print(json.dumps({'status': 'designer-flow-progress', 'phase': phase}), flush=True)
                self.guard()
                self.close_gates()
                require(self.health.verify_ready('before', False) is True)
                self.live_database()
                require(self.live_review() == review)
                phase = 'backup-and-schema'
                print(json.dumps({'status': 'designer-flow-progress', 'phase': phase}), flush=True)
                database.install(self, sql)
                self.live_database()
                phase = 'stop-and-switch'
                print(json.dumps({'status': 'designer-flow-progress', 'phase': phase}), flush=True)
                self.record('stop-claim', {'units': list(self.units.UNITS)})
                stop_claimed = True
                self.systemctl('stop', *self.units.UNITS, timeout=630)
                self.stopped()
                self.select()
                phase = 'start-new'
                print(json.dumps({'status': 'designer-flow-progress', 'phase': phase}), flush=True)
                self.start('after')
                phase = 'health-and-reopen'
                print(json.dumps({'status': 'designer-flow-progress', 'phase': phase}), flush=True)
                self.reopen('after')
            except BaseException as error:  # noqa: BLE001 - interruption must also restore or stop safely
                self.close_gates()
                failure = {'phase': phase, 'code': error_code(error), 'automaticRetry': False}
                print(json.dumps({'status': 'designer-flow-recovering', 'failure': failure}), flush=True)
                self.record('failure', failure)
                try:
                    if stop_claimed:
                        self.restore_old()
                    else:
                        # No stop was dispatched; retain the healthy old service.
                        require(self.health.verify_ready('before', False) is True)
                        self.reopen('before')
                except BaseException:
                    self.safe_stop()
                    raise
                return {'status': 'designer-flow-restored-old', 'admissionOpen': True,
                            'failure': failure, 'schemaRetained': True, 'automaticDatabaseRestore': False}
            return {'status': 'designer-flow-live', 'admissionOpen': True, 'images': derive.IMAGES,
                'schemaChecksum': derive.SCHEMA, 'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False}

        def cleanup(self, authorize):
            require(callable(authorize) and authorize(copy.deepcopy(plan)) is True)
            self.authorize = authorize
            self.intent = json.loads(self.C.read(self.folder / 'intent.json', mode=0o400))
            self.safe_stop()
            return {'status': 'designer-flow-stopped', 'admissionOpen': False}

    return Host
