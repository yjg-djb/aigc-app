"""Fixed database identity and additive workspace schema; backup supplied by sealed legacy module."""
ID = '34bcd68236c945dcaa6c181b1d505867'
DATABASE = 'ido_mobile_candidate_' + ID
SYSTEM = '7683155203019587622'
OID = '16384'
CHECKSUM = '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3'
GENERATION = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'
BACKUP = None
IDENTITY = """SELECT json_build_object('database',current_database(),
 'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
 'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),
 'schemaHead',(SELECT max(id) FROM public.app_schema_migrations),
 'generationSchema',(SELECT json_agg(v ORDER BY version) FROM designer_generation.schema_version v));"""
PENDING = "SELECT json_build_object('pendingIntents',(SELECT count(*) FROM designer_generation.intents WHERE state='pending'));"
PRESENT = "SELECT json_build_object('present',to_regnamespace('designer_workspace') IS NOT NULL);"
VERSION = "SELECT json_build_object('versions',json_agg(v ORDER BY version)) FROM designer_workspace.schema_version v;"
STRUCTURE = """SELECT json_build_object(
 'drafts',to_regclass('designer_workspace.drafts') IS NOT NULL,
 'rls',(SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('designer_workspace.drafts')),
 'ownerPolicy',(SELECT count(*)=1 FROM pg_policies WHERE schemaname='designer_workspace' AND tablename='drafts' AND policyname='designer_workspace_owner'),
 'ownerIndex',to_regclass('designer_workspace.designer_workspace_owner') IS NOT NULL);"""


def require(ok, code='WORKSPACE_DATABASE_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def query(host, sql):
    host.db.allowed[sql] = 'json'
    return host.db.database(sql)


def identity(host):
    require(query(host, IDENTITY) == {'database': DATABASE, 'systemIdentifier': SYSTEM,
        'databaseOid': OID, 'schemaHead': '0138_designer_order_intents',
        'generationSchema': [{'version': 1, 'checksum': GENERATION}]}, 'WORKSPACE_DATABASE_IDENTITY_CHANGED')


def idle(host):
    identity(host)
    value = query(host, PENDING)
    require(set(value) == {'pendingIntents'} and type(value['pendingIntents']) is int
            and value['pendingIntents'] == 0, 'PENDING_GENERATION_INTENTS')


def status(host):
    identity(host)
    present = query(host, PRESENT)
    require(set(present) == {'present'} and type(present['present']) is bool)
    if present['present']:
        require(query(host, VERSION) == {'versions': [{'version': 1, 'checksum': CHECKSUM}]},
                'WORKSPACE_SCHEMA_CHECKSUM_MISMATCH')
        require(query(host, STRUCTURE) == {'drafts': True, 'rls': True, 'ownerPolicy': True, 'ownerIndex': True},
                'WORKSPACE_SCHEMA_STRUCTURE_MISMATCH')
    return present['present']


def install(host, sql):
    host.guard()
    already = status(host)
    require(callable(BACKUP), 'BACKUP_MODULE_REQUIRED')
    BACKUP(host)
    # Recheck the application tasks after the dump, immediately before DDL.
    host.live_database()
    if not already:
        bound = host.db.binding(host.reader.read())
        host.record('schema-install-claim', {'checksum': CHECKSUM, 'retry': False})
        result = host.C.docker(['exec', '-i', '--user', 'postgres', bound[0],
            'psql', '-X', '--no-password', '-h', '/var/run/postgresql', '-U', 'postgres',
            '-d', DATABASE, '-qAt', '-v', 'ON_ERROR_STOP=1'], sql, timeout=45, limit=8192)
        require(result.strip() == b'designer-workspace-installed', 'SCHEMA_INSTALL_RESULT_UNCONFIRMED')
        require(host.db.binding(host.reader.read()) == bound, 'DATABASE_BINDING_CHANGED')
    require(status(host) is True)
    host.record('schema-verified', {'checksum': CHECKSUM, 'alreadyPresent': already,
        'extensionRetainedOnRuntimeRollback': True, 'historicalMigrationsRewritten': False})


def recovery_status(host):
    return {'present': status(host), 'automaticDatabaseRestore': False}
