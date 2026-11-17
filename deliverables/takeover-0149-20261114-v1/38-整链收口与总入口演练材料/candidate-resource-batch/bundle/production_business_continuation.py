"""Same-owner backup, one-shot 0149 migration and closed-ingress service checks.

No fixture imports, fixture credentials, database seeding or fallback approvals.
The enclosing sealed entry supplies live writer/recovery authorization and key
custody. These mandatory adapters are not implemented by success flags here.
Failure propagates to the original runner's stop-only recovery. This module
does not publish daily30, reopen ingress, restore workers or release the lease.
"""
import base64
import copy
import gzip
import json
from pathlib import Path
import types
import uuid

import maintenance_backup as B
import maintenance_migration as X


def require(ok, code): B.require(ok, 'BUSINESS_CONTINUATION_' + code)


def engine_from_sources(owner, sources, pins):
    """Instantiate the reviewed original engine with this owner's two DB specs.

    pins must come from the authenticated capsule, not the same input bytes.
    Source roles are still discovered from each actual exported snapshot.
    """
    require(set(sources) == set(pins) == {'daily-engine.py', 'backup-engine.py'}, 'ENGINE_SOURCES')
    for name, raw in sources.items():
        require(type(raw) is bytes and 0 < len(raw) <= 1048576 and B.sha(raw) == pins[name], 'ENGINE_PIN')
    owner.external_guard('run'); owner.inputs.recheck()
    daily = types.ModuleType('sealed_launch0149_daily_engine')
    daily.__file__ = str(Path(__file__).with_name('daily-engine.py'))
    exec(compile(sources['daily-engine.py'], daily.__file__, 'exec'), daily.__dict__)
    raw = sources['backup-engine.py']
    daily.BACKUP_MODULE = base64.b85encode(gzip.compress(raw, mtime=0))
    daily.BACKUP_MODULE_SHA = pins['backup-engine.py']
    engine = daily.backup_module()
    require(engine.SOURCE_ROLES == (), 'ENGINE_ROLES')
    engine.SOURCES = {}
    for name, role in B.ROLES:
        spec = owner.plan['compose']['services'][role]; env = spec['environment']
        engine.SOURCES[name] = (role, env['POSTGRES_USER'], env['POSTGRES_DB'], spec['image'])
    owner.external_guard('run'); owner.inputs.recheck()
    return engine


def migration_executor(owner, engine, source, pin):
    require(type(source) is bytes and B.sha(source) == pin, 'MIGRATION_SOURCE')
    # The DB-only plan intentionally has no API. Use the verified full runtime.
    full = owner.D.RUNTIME.render_template(owner.journal.id, owner.journal.pin)
    image = full['compose']['services']['api']['image']
    def command(argv, *args, **kwargs):
        require(argv[:3] == ['docker', '--host', 'unix:///var/run/docker.sock'], 'TRANSPORT')
        return engine.command(engine.DOCKER + argv[3:], *args, **kwargs)
    def execute(mode, identity, installation, plan):
        owner.inputs.recheck(); owner.external_guard('run')
        require(owner.D.RUNTIME.render_template(owner.journal.id, owner.journal.pin)
                ['compose']['services']['api']['image'] == image, 'API_IMAGE_CHANGED')
        return X.node_transport(owner, command, image, source, mode, identity, installation, plan)
    return execute


def promote_services(owner, migration):
    """Bind the real migration record to every dispatch; inspect real TLS health."""
    require(owner.phase.value['phase'] == 'db-ready' and type(migration) is dict
            and migration.get('status') == 'migration-applied-and-readback-verified'
            and migration.get('operationId') == owner.phase.operation, 'MIGRATION_REQUIRED')
    root = Path('/proc/self/fd/' + str(owner.phase.directory)).resolve(strict=True)
    record = B.Directory(root / ('launch0149-migration-' + str(uuid.UUID(owner.phase.operation))), fresh=False)
    try:
        raw = record.read('verified.json', 65536)
        require(raw == B.canonical(migration), 'MIGRATION_RECEIPT_CHANGED')
        ids = copy.deepcopy(migration['databaseIds'])
        require(set(ids) == {'app-db', 'identity-db'} and owner.report()['databaseIds'] == ids, 'DATABASES_CHANGED')
        directory_path, directory_identity = record.path, record.identity
        def authenticate(value):
            # DbOnlyOwner.external_guard invokes this callback after its live
            # root guard. Calling external_guard here would recurse.
            # The owner retains this callback AFTER this function returns.
            # Open a short-lived descriptor and require the originally held
            # directory identity; never capture an already-closed descriptor.
            owner.inputs.recheck()
            current = B.Directory(directory_path, fresh=False)
            try:
                require(current.identity == directory_identity
                        and current.read('verified.json', 65536) == raw
                        and {role:value['containers'][role]['id'] for role in ids} == ids, 'PROMOTION_BINDING')
            finally: current.close()
            return True
        report = owner.promote(B.sha(raw), authenticate=authenticate)
        require(owner.phase.value['phase'] == 'services-ready' and report['databaseIds'] == ids, 'PROMOTION_UNCONFIRMED')
        owner.check(); owner._check_services()
        requests = []
        readiness = None
        for probe in ('edge', 'identity', 'agent', 'health', 'readiness'):
            owner.external_guard('run')
            status, headers, body = owner.health.request(probe)
            require(status == (404 if probe == 'edge' else 200), 'HEALTH')
            requests.append(dict(path=owner.health.paths[probe], status=status, bodySha256=B.sha(body)))
            if probe == 'readiness': readiness = json.loads(body)
        require(readiness.get('schemaCompatible') is True
                and readiness.get('databaseSchemaVersion') == '0149_ai_experience_admission', 'SCHEMA_READINESS')
        path = '/mobile-candidate/app-api/api/crowdfunding?filter=live&limit=1'
        # EdgeHealth validates TLS and uses its fixed origin. Only the probe path
        # is temporary; restore its previous mapping even if the request fails.
        paths = owner.health.paths; existed = 'closed-gate' in paths; prior = paths.get('closed-gate')
        paths['closed-gate'] = path
        try: status, _, _ = owner.health.request('closed-gate')
        finally:
            if existed: paths['closed-gate'] = prior
            else: paths.pop('closed-gate', None)
        require(status == 503, 'INGRESS_NOT_CLOSED')
        requests.append(dict(path=path, status=status))
        owner.external_guard('run'); owner.check()
        require(owner.report()['databaseIds'] == ids, 'DATABASES_CHANGED')
        return dict(status='real-six-services-ready-after-backup-and-migration', databaseIdsUnchanged=True,
            authenticatedMigrationReceiptBound=True, realTlsAndHealth=True, realIdentity=True,
            http=requests, images={role:spec['image'] for role,spec in owner.plan['compose']['services'].items()},
            admissionOpened=False, daily30Published=False, wholeReleaseRehearsal=False)
    finally: record.close()


class BusinessContinuation:
    """Single invocation; a failure never grants replay or opens admission.

    verify_recovery must perform/validate independent recovery of this backup,
    including its journal checkpoint. authenticate_preconditions must recheck
    live root ownership, all controlled writers and that same recovery binding.
    Neither has a permissive default. The result deliberately makes no custody
    claim: the controller must retain the actual signed recovery evidence.
    """
    def __init__(self, owner, engine, directory, *, read_journal, seal_key, unseal_key,
                 verify_recovery, authenticate_preconditions, execute, installation,
                 promotion=promote_services):
        require(all(callable(x) for x in (read_journal, seal_key, unseal_key, verify_recovery,
                authenticate_preconditions, execute, promotion)), 'LIVE_ADAPTERS_REQUIRED')
        require(installation in ('require-installed', 'install-missing'), 'INSTALLATION_EXPLICIT')
        self.owner, self.engine, self.directory = owner, engine, directory
        self.read_journal, self.seal_key, self.unseal_key = read_journal, seal_key, unseal_key
        self.verify_recovery, self.authenticate = verify_recovery, authenticate_preconditions
        self.execute, self.installation, self.promotion = execute, installation, promotion
        self.used = False; self.backup = None; self.migration = None; self.services = None

    def run(self):
        require(not self.used, 'ALREADY_ATTEMPTED_NO_REPLAY')
        self.used = True
        owner = self.owner
        require(owner.phase.value['phase'] == 'db-ready', 'DATABASE_PHASE_REQUIRED')
        owner.inputs.recheck(); owner.external_guard('run')
        self.backup = B.backup_databases(owner, self.engine, self.directory,
            read_journal=self.read_journal, seal_key=self.seal_key, unseal_key=self.unseal_key)
        require(self.verify_recovery(copy.deepcopy(self.backup)) is True, 'RECOVERY_UNVERIFIED')
        owner.inputs.recheck(); owner.external_guard('run')
        self.migration = X.migrate(owner, self.directory, read_journal=self.read_journal,
            authenticate_preconditions=self.authenticate, execute=self.execute, installation=self.installation)
        self.services = self.promotion(owner, copy.deepcopy(self.migration))
        require(owner.phase.value['phase'] == 'services-ready'
                and type(self.services) is dict
                and self.services.get('status') == 'real-six-services-ready-after-backup-and-migration'
                and self.services.get('admissionOpened') is False, 'SERVICES_UNCONFIRMED')
        return dict(backup=copy.deepcopy(self.backup), migration=copy.deepcopy(self.migration),
            services=copy.deepcopy(self.services), sameOwner=True, automaticReplay=False,
            admissionOpened=False, daily30Published=False, deploymentReady=False)


if __name__ == '__main__': raise SystemExit('LAUNCH0149_COMPLETE_SEALED_CONTROLLER_REQUIRED')
