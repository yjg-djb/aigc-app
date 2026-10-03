"""Bind the dual-image restriction release to the exercised workspace lifecycle.

No CLI or credentials: a sealed controller supplies the pinned maintenance bytes.
The additive output-review schema is installed after backup, before service stop.
"""
import copy
import hashlib
import json
import re
import types

WORKSPACE = None
BASE_SCOPE = None
MAINTENANCE = None
MAINTENANCE_SHA = None
ID = '34bcd68236c945dcaa6c181b1d505867'
SOURCE = '5ca861241885e376ac192a7c23bd1f51d44963b3'
OPERATION = 'restriction-switch-20261003-v1'
BEFORE = '/srv/ido-mobile-candidate-v1/saved-work-20261002-v1'
AFTER = '/srv/ido-mobile-candidate-v1/restriction-20261003-v1'
PARENT = '0d0bf7067bbddd5f0e5bc25aeecdcf2d3f09e2221bcc3931afa7b28baf769d39'
OLD_TEMPLATE = 'df88d5b5b658180cb475ba868d020676df0b15bfd0ba45ab7ffbd98aadc18f65'
SCHEMA = 'ee446770b123dda08f7d7b470d7913ef17260ca417e24882dee847f43dc80d32'
WORKSPACE_SCHEMA = '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3'
GENERATION_SCHEMA = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'
SAVED_SCHEMA = '56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57'
OLD_IMAGES = {
    'api': 'sha256:85bb7786d2f0ceef91a26af85efee1a121f097099a88a7f584ac9976b35beb12',
    'agent': 'sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c',
}
IMAGES = {
    'api': 'sha256:bedddee8eaeebc29679637c8c10bba99d122f7976b1d94105531f336291b7085',
    'agent': 'sha256:5cfda3f9908f6cae1206e21b7af1fa556091fab51be692ef8957588cb09d5304',
}


def require(ok, code='RESTRICTION_SWITCH_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def configure(workspace, maintenance, expected_sha256):
    global WORKSPACE, BASE_SCOPE, MAINTENANCE, MAINTENANCE_SHA
    require(WORKSPACE is None and workspace.FLOW is not None, 'RESTRICTION_FLOW_BINDING')
    require(type(maintenance) is bytes and 0 < len(maintenance) <= 131072
            and type(expected_sha256) is str
            and re.fullmatch('[a-f0-9]{64}', expected_sha256) is not None
            and hashlib.sha256(maintenance).hexdigest() == expected_sha256,
            'RESTRICTION_MAINTENANCE_SOURCE')
    MAINTENANCE, MAINTENANCE_SHA = maintenance.decode('utf-8'), expected_sha256
    WORKSPACE, BASE_SCOPE = workspace, workspace.FLOW.scope
    workspace.FLOW.FOLDER = OPERATION
    workspace.FLOW.scope = scope


def delivery_binding(derive):
    require(derive.ID == ID and derive.SOURCE == SOURCE
            and derive.BEFORE == BEFORE and derive.AFTER == AFTER
            and derive.PARENT == PARENT and derive.OLD_TEMPLATE == OLD_TEMPLATE
            and derive.SCHEMA == WORKSPACE_SCHEMA
            and derive.GENERATION_SCHEMA == GENERATION_SCHEMA
            and derive.OUTPUT_REVIEW_SCHEMA == SCHEMA
            and derive.OLD_IMAGES == OLD_IMAGES and derive.IMAGES == IMAGES
            and derive.IMAGE_SOURCES == {'api': SOURCE, 'agent': SOURCE},
            'RESTRICTION_DELIVERY_BINDING')


def scope(derive, manifest, template):
    require(callable(BASE_SCOPE), 'RESTRICTION_FLOW_BINDING')
    delivery_binding(derive)
    require(all(type(v) is str and re.fullmatch('[a-f0-9]{64}', v) is not None
                for v in (manifest, template)), 'RESTRICTION_RUNTIME_DIGEST')
    return {**BASE_SCOPE(derive, manifest, template), 'schema': 'output_review',
            'schemaChecksum': SCHEMA, 'workspaceSchemaChecksum': WORKSPACE_SCHEMA,
            'savedWorkSchemaChecksum': SAVED_SCHEMA, 'savedWorkRetentionEnabled': True,
            'beforeImages': OLD_IMAGES.copy(), 'beforeTemplate': OLD_TEMPLATE,
            'schemaActivation': 'after-closed-idle-backup-before-service-stop',
            'maintenanceSha256': MAINTENANCE_SHA, 'updatedRoles': ['api', 'agent'],
            'retainSchemaOnRollback': True, 'automaticDatabaseRestore': False,
            'historicalMigrationsRewritten': False, 'historicalBackfill': False}


def host_class(base, derive, expected, operations, database, _unused_workspace_sql):
    require(WORKSPACE is not None, 'RESTRICTION_FLOW_BINDING')
    delivery_binding(derive)
    require(database.DATABASE == 'ido_mobile_candidate_' + ID
            and database.SYSTEM == '7683155203019587622' and database.OID == '16384',
            'RESTRICTION_DATABASE_BINDING')

    def status(host):
        require(database.status(host) is True, 'RESTRICTION_WORKSPACE_REQUIRED')
        receipt = host.output_review_operation('check')
        return receipt['status'] == 'output-review-schema-verified'

    def recovery_status(host):
        return {'present': status(host), 'schemaChecksum': SCHEMA,
                'preservedSchemasVerified': True, 'automaticDatabaseRestore': False}

    def install(host, _unused_sql):
        host.guard()
        already = status(host)
        require(callable(database.BACKUP), 'BACKUP_MODULE_REQUIRED')
        database.BACKUP(host)
        # Task/intent state is checked again after the dump, immediately before DDL.
        host.live_database()
        require(status(host) is already, 'RESTRICTION_SCHEMA_CHANGED')
        require(all(g.verify() is False for g in host.gates.values()), 'RESTRICTION_ADMISSION_OPEN')
        if not already:
            host.record('output-review-install-claim', {'schemaChecksum': SCHEMA,
                'sourceCommit': SOURCE, 'automaticRetry': False})
            host._restriction_backup_complete = True
            proof = host.output_review_operation('install')
            require(proof['alreadyPresent'] is False, 'RESTRICTION_SCHEMA_CHANGED')
        require(status(host) is True, 'RESTRICTION_SCHEMA_UNCONFIRMED')
        host.record('output-review-schema-verified', {'schemaChecksum': SCHEMA,
            'alreadyPresent': already, 'preservedSchemasVerified': True,
            'extensionRetainedOnRuntimeRollback': True, 'historicalMigrationsRewritten': False})

    preparation = types.SimpleNamespace(status=status, recovery_status=recovery_status,
                                        idle=database.idle, install=install)
    parent = WORKSPACE.host_class(base, derive, expected, operations, preparation, b'')

    class Host(parent):
        def output_review_operation(self, mode):
            require(mode in ('check', 'install'), 'RESTRICTION_OPERATION_INVALID')
            self.lease()
            self.verify_delivery()
            if self.intent is not None:
                self.guard('finish')
            database.identity(self)
            state = copy.deepcopy(self.reader.read())
            bound = self.db.binding(state)
            if mode == 'install':
                require(self.intent is not None and self.selected() == 'before'
                        and self.health.verify_ready('before', False) is True
                        and getattr(self, '_restriction_backup_complete', False) is True,
                        'RESTRICTION_INSTALL_BOUNDARY')
                require(all(g.verify() is False for g in self.gates.values()), 'RESTRICTION_ADMISSION_OPEN')
                require(json.loads(self.C.read(self.folder / 'output-review-install-claim.json', mode=0o400))
                        == {'schemaChecksum': SCHEMA, 'sourceCommit': SOURCE, 'automaticRetry': False},
                        'RESTRICTION_INSTALL_CLAIM_REQUIRED')
                require(not (self.folder / 'stop-claim.json').exists(), 'RESTRICTION_PRESTOP_REQUIRED')
            raw = self.C.command(['/usr/bin/python3', '-I', '-B', '-c', MAINTENANCE, mode],
                                 timeout=150, limit=4096)
            proof = json.loads(raw)
            permitted = ('output-review-schema-installed',) if mode == 'install' else (
                'output-review-schema-not-installed', 'output-review-schema-verified')
            require(type(proof) is dict and proof.get('status') in permitted
                and type(proof.get('alreadyPresent')) is bool
                and proof.get('preservedSchemasVerified') is True
                and proof.get('historicalMigrationsRewritten') is False
                and proof.get('runtimeSwitched') is False
                and proof.get('maintenanceContainerRemoved') is True
                and type(proof.get('paidCalls')) is int and proof['paidCalls'] == 0
                and type(proof.get('mobileBuilds')) is int and proof['mobileBuilds'] == 0
                and proof == {'status': proof['status'], 'schemaChecksum': SCHEMA,
                    'alreadyPresent': proof['alreadyPresent'], 'preservedSchemasVerified': True,
                    'historicalMigrationsRewritten': False, 'runtimeSwitched': False,
                    'paidCalls': 0, 'mobileBuilds': 0, 'maintenanceContainerRemoved': True},
                'RESTRICTION_MAINTENANCE_PROOF')
            if mode == 'check':
                require(proof['alreadyPresent'] is (proof['status'] == 'output-review-schema-verified'),
                        'RESTRICTION_MAINTENANCE_PROOF')
            require(self.reader.read() == state and self.db.binding(self.reader.read()) == bound,
                    'RESTRICTION_RUNTIME_CHANGED')
            database.identity(self)
            self.lease()
            if self.intent is not None:
                self.guard('finish')
            return proof

        def check(self):
            result = super().check()
            result['status'] = 'restriction-preflight-passed'
            result['preservedSchemasVerified'] = True
            return result

        def apply(self, authorize):
            result = super().apply(authorize)
            require(result['status'] in ('workspace-live', 'workspace-restored-old'),
                    'RESTRICTION_SWITCH_RESULT')
            live = result['status'] == 'workspace-live'
            return {**result, 'status': 'restriction-live' if live else 'restriction-restored-old',
                    'schemaChecksum': SCHEMA, 'outputReviewEnabled': live,
                    'savedWorkRetentionEnabled': True, 'automaticDatabaseRestore': False}

    return Host
