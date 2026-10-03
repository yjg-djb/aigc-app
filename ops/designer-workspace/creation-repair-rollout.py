"""Reuse the exercised lifecycle for a fixed two-image, no-schema successor.

The maintenance transport accepts only check. Missing or changed schema refuses;
recovery requires the same verified schemas before reopening the old runtime.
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
SOURCE = '277bd84b02adfa2719cbadf9a448665c9f24b8bd'
OPERATION = 'creation-repair-switch-20261004-v1'
BEFORE = '/srv/ido-mobile-candidate-v1/restriction-20261003-v1'
AFTER = '/srv/ido-mobile-candidate-v1/creation-repair-20261004-v1'
PARENT = 'aebfffd38ce2cfc9aa8605f7d8691b99657fbabab1a2b3a855d3807ae591c8b9'
OLD_TEMPLATE = '9588a33bfd6431a49fffbd73c7ea584e5f6672ef985b7670859af76aa34094e0'
SCHEMA = 'ee446770b123dda08f7d7b470d7913ef17260ca417e24882dee847f43dc80d32'
WORKSPACE_SCHEMA = '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3'
GENERATION_SCHEMA = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'
SAVED_SCHEMA = '56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57'
OLD_IMAGES = {
    'api': 'sha256:bedddee8eaeebc29679637c8c10bba99d122f7976b1d94105531f336291b7085',
    'agent': 'sha256:5cfda3f9908f6cae1206e21b7af1fa556091fab51be692ef8957588cb09d5304',
}
IMAGES = {
    'api': 'sha256:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43',
    'agent': 'sha256:cd8589a5942f666f0bae55b1edc0fd29afa779503986d993126f1bd6456c4ab1',
}


def require(ok, code='CREATION_REPAIR_SWITCH_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def configure(workspace, maintenance, expected_sha256):
    global WORKSPACE, BASE_SCOPE, MAINTENANCE, MAINTENANCE_SHA
    require(WORKSPACE is None and workspace.FLOW is not None, 'CREATION_REPAIR_FLOW_BINDING')
    require(type(maintenance) is bytes and 0 < len(maintenance) <= 131072
            and type(expected_sha256) is str
            and re.fullmatch('[a-f0-9]{64}', expected_sha256) is not None
            and hashlib.sha256(maintenance).hexdigest() == expected_sha256,
            'CREATION_REPAIR_MAINTENANCE_SOURCE')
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
            and derive.OUTPUT_REVIEW_SCHEMA == SCHEMA and derive.SAVED_WORK_SCHEMA == SAVED_SCHEMA
            and derive.OLD_IMAGES == OLD_IMAGES and derive.IMAGES == IMAGES
            and derive.IMAGE_SOURCES == {'api': SOURCE, 'agent': SOURCE},
            'CREATION_REPAIR_DELIVERY_BINDING')


def scope(derive, manifest, template):
    require(callable(BASE_SCOPE), 'CREATION_REPAIR_FLOW_BINDING')
    delivery_binding(derive)
    require(all(type(v) is str and re.fullmatch('[a-f0-9]{64}', v) is not None
                for v in (manifest, template)), 'CREATION_REPAIR_RUNTIME_DIGEST')
    return {**BASE_SCOPE(derive, manifest, template), 'schema': 'output_review',
            'schemaChecksum': SCHEMA, 'workspaceSchemaChecksum': WORKSPACE_SCHEMA,
            'savedWorkSchemaChecksum': SAVED_SCHEMA, 'savedWorkRetentionEnabled': True,
            'beforeImages': OLD_IMAGES.copy(), 'beforeTemplate': OLD_TEMPLATE,
            'schemaActivation': 'none', 'schemaChanged': False, 'additiveSchema': False,
            'outputReviewEnabled': True,
            'maintenanceSha256': MAINTENANCE_SHA, 'updatedRoles': ['api', 'agent'],
            'retainSchemaOnRollback': True, 'automaticDatabaseRestore': False,
            'historicalMigrationsRewritten': False, 'historicalBackfill': False}


def host_class(base, derive, expected, operations, database, _unused_workspace_sql):
    require(WORKSPACE is not None, 'CREATION_REPAIR_FLOW_BINDING')
    delivery_binding(derive)
    require(database.DATABASE == 'ido_mobile_candidate_' + ID
            and database.SYSTEM == '7683155203019587622' and database.OID == '16384',
            'CREATION_REPAIR_DATABASE_BINDING')

    def status(host):
        require(database.status(host) is True, 'CREATION_REPAIR_WORKSPACE_REQUIRED')
        receipt = host.output_review_operation('check')
        require(receipt['status'] == 'output-review-schema-verified', 'CREATION_REPAIR_SCHEMA_REQUIRED')
        return True

    def recovery_status(host):
        return {'present': status(host), 'schemaChecksum': SCHEMA,
                'preservedSchemasVerified': True, 'automaticDatabaseRestore': False}

    def backup_only(host, _unused_sql):
        host.guard()
        require(all(g.verify() is False for g in host.gates.values()), 'CREATION_REPAIR_ADMISSION_OPEN')
        require(status(host) is True, 'CREATION_REPAIR_SCHEMA_REQUIRED')
        require(callable(database.BACKUP), 'BACKUP_MODULE_REQUIRED')
        database.BACKUP(host)
        host.live_database()
        require(all(g.verify() is False for g in host.gates.values()), 'CREATION_REPAIR_ADMISSION_OPEN')
        require(status(host) is True, 'CREATION_REPAIR_SCHEMA_REQUIRED')
        host.record('output-review-schema-verified', {'schemaChecksum': SCHEMA,
            'alreadyPresent': True, 'preservedSchemasVerified': True,
            'extensionRetainedOnRuntimeRollback': True, 'historicalMigrationsRewritten': False,
            'schemaChanged': False})

    preparation = types.SimpleNamespace(status=status, recovery_status=recovery_status,
                                        idle=database.idle, install=backup_only)
    parent = WORKSPACE.host_class(base, derive, expected, operations, preparation, b'')

    class Host(parent):
        def output_review_operation(self, mode):
            require(mode == 'check', 'CREATION_REPAIR_OPERATION_INVALID')
            self.lease()
            self.verify_delivery()
            if self.intent is not None:
                self.guard('finish')
            database.identity(self)
            state = copy.deepcopy(self.reader.read())
            bound = self.db.binding(state)
            raw = self.C.command(['/usr/bin/python3', '-I', '-B', '-c', MAINTENANCE, mode],
                                 timeout=150, limit=4096)
            proof = json.loads(raw)
            expected_proof = {'status': 'output-review-schema-verified', 'schemaChecksum': SCHEMA,
                'alreadyPresent': True, 'preservedSchemasVerified': True,
                'historicalMigrationsRewritten': False, 'runtimeSwitched': False,
                'paidCalls': 0, 'mobileBuilds': 0, 'maintenanceContainerRemoved': True}
            require(type(proof) is dict and proof == expected_proof
                    and all(type(proof.get(key)) is type(value) for key, value in expected_proof.items()),
                    'CREATION_REPAIR_MAINTENANCE_PROOF')
            require(self.reader.read() == state and self.db.binding(self.reader.read()) == bound,
                    'CREATION_REPAIR_RUNTIME_CHANGED')
            database.identity(self)
            self.lease()
            if self.intent is not None:
                self.guard('finish')
            return proof

        def check(self):
            result = super().check()
            result['status'] = 'creation-repair-preflight-passed'
            result['preservedSchemasVerified'] = True
            return result

        def apply(self, authorize):
            result = super().apply(authorize)
            require(result['status'] in ('workspace-live', 'workspace-restored-old'),
                    'CREATION_REPAIR_SWITCH_RESULT')
            live = result['status'] == 'workspace-live'
            return {**result, 'status': 'creation-repair-live' if live else 'creation-repair-restored-old',
                    'schemaChecksum': SCHEMA, 'outputReviewEnabled': True, 'schemaChanged': False,
                    'savedWorkRetentionEnabled': True, 'automaticDatabaseRestore': False}

    return Host
