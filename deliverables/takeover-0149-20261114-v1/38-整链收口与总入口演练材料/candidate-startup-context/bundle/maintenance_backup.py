"""Coverage-bound dumps of the two databases held by the formal maintenance owner.

The authenticated controller supplies the existing backup engine, live journal
reader and key sealer. This function never starts/stops a source, kills sessions,
migrates, changes admission or claims off-host custody. It reuses the original
Snapshot/encryption/isolated-restore algorithms; restore fixtures have no source
volume mounts. Only a fresh private output directory is accepted.
"""
import copy
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import uuid

FORMAT='ido-launch0149-maintenance-backup-v1'
ROLES=(('app','app-db'),('identity','identity-db'))


def require(value, code):
    if value is not True:raise ValueError(code)


def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode('ascii')
def sha(raw):return hashlib.sha256(raw).hexdigest()


def stamp(value):
    require(type(value) is str and re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z',value) is not None,
        'MAINTENANCE_BACKUP_TIME')
    try:return datetime.fromisoformat(value.replace('Z','+00:00'))
    except ValueError:raise ValueError('MAINTENANCE_BACKUP_TIME') from None


def coverage(value, scope):
    require(type(value) is dict and set(value)=={'coverage','checkpoint'},'MAINTENANCE_BACKUP_JOURNAL_SCHEMA')
    c,p=value['coverage'],value['checkpoint']
    require(type(c) is dict and set(c)=={'format','id','scope','establishedAt'}
        and c['format']=='ido-deletion-coverage-v1' and c['scope']==scope
        and type(c['id']) is str and re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}',c['id']) is not None,
        'MAINTENANCE_BACKUP_COVERAGE')
    stamp(c['establishedAt'])
    require(type(p) is dict and set(p)=={'coverageId','scope','intents','completed','sha256'}
        and p['coverageId']==c['id'] and p['scope']==scope
        and type(p['sha256']) is str and re.fullmatch('[a-f0-9]{64}',p['sha256']) is not None
        and type(p['intents']) is int and type(p['completed']) is int
        and 0<=p['completed']<=p['intents']<=200000,'MAINTENANCE_BACKUP_CHECKPOINT')
    return copy.deepcopy(value)


class Directory:
    def __init__(self,path, *, fresh=True):
        self.path=Path(path)
        require(self.path.is_absolute() and self.path.resolve(strict=True)==self.path,'MAINTENANCE_BACKUP_DIRECTORY')
        self.fd=os.open(self.path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC)
        self.identity=None
        try:
            s=os.fstat(self.fd)
            require(stat.S_ISDIR(s.st_mode) and s.st_uid==os.geteuid() and stat.S_IMODE(s.st_mode)==0o700,
                'MAINTENANCE_BACKUP_DIRECTORY')
            self.identity=(s.st_dev,s.st_ino,s.st_uid,s.st_mode)
            require(type(fresh) is bool,'MAINTENANCE_BACKUP_DIRECTORY')
            if fresh:require(not os.listdir(self.fd),'MAINTENANCE_BACKUP_FRESH_DIRECTORY_REQUIRED')
        except BaseException:self.close();raise

    def check(self):
        s=os.stat(self.path,follow_symlinks=False)
        require((s.st_dev,s.st_ino,s.st_uid,s.st_mode)==self.identity,'MAINTENANCE_BACKUP_DIRECTORY_CHANGED')

    def write(self,name,raw):
        self.check()
        require(type(raw) is bytes and '/' not in name and '\\' not in name,'MAINTENANCE_BACKUP_FILE')
        fd=os.open(name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o400,dir_fd=self.fd)
        with os.fdopen(fd,'wb') as stream:stream.write(raw);stream.flush();os.fsync(stream.fileno())
        os.fsync(self.fd);self.check()

    def read(self,name,limit):
        self.check()
        fd=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC,dir_fd=self.fd)
        try:
            s=os.fstat(fd)
            require(stat.S_ISREG(s.st_mode) and s.st_uid==os.geteuid() and s.st_nlink==1
                and stat.S_IMODE(s.st_mode)==0o400 and 0<s.st_size<=limit,'MAINTENANCE_BACKUP_FILE')
            with os.fdopen(fd,'rb',closefd=False) as stream:raw=stream.read(limit+1)
            after=os.fstat(fd)
            require(len(raw)==s.st_size and (s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns)==
                (after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns),'MAINTENANCE_BACKUP_FILE_CHANGED')
            return raw
        finally:os.close(fd)

    def close(self):
        if self.fd is not None:os.close(self.fd);self.fd=None


IDENTITY_SQL="""SELECT json_build_object('database',current_database(),
'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),
'systemIdentifier',(pg_control_system()).system_identifier::text,
'snapshotStartedAt',to_char(transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
'otherClients',(SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend'),
'preparedTransactions',(SELECT count(*) FROM pg_prepared_xacts WHERE database=current_database()));"""


def backup_databases(owner, engine, directory, *, read_journal, seal_key, unseal_key):
    """Trusted in-process adapters, not operator JSON booleans, supply authority.

    Source writes remain zero. The controller must keep all writer controls and
    the deployment lease throughout and later verify independent journal/key
    custody. A returned backup is not by itself migration authorization.
    """
    require(all(callable(x) for x in (read_journal,seal_key,unseal_key)), 'MAINTENANCE_BACKUP_ADAPTERS_REQUIRED')
    require(owner.phase.value['phase']=='db-ready','MAINTENANCE_BACKUP_OWNER_PHASE')
    before=owner.observe_database_quiescence()
    full=owner.D.RUNTIME.render_template(owner.journal.id,owner.journal.pin)
    scope=full['compose']['services']['api']['environment']['ACCOUNT_DELETION_JOURNAL_SCOPE']
    require(type(scope) is str and re.fullmatch('[a-f0-9]{64}',scope) is not None,'MAINTENANCE_BACKUP_SCOPE')
    journal=coverage(read_journal(),scope)
    require(engine.SOURCE_ROLES==() and set(engine.SOURCES)=={'app','identity'},'MAINTENANCE_BACKUP_ENGINE')
    for name,role in ROLES:
        spec=owner.plan['compose']['services'][role];env=spec['environment']
        require(tuple(engine.SOURCES[name])==(role,env['POSTGRES_USER'],env['POSTGRES_DB'],spec['image']),
            'MAINTENANCE_BACKUP_SOURCE_BINDING')
    output=Directory(directory);run=uuid.uuid4().hex;key=None;databases={}
    original_command=engine.command
    def guard():
        output.check();owner.external_guard('run');current=owner.check()
        require(current['databaseIds']=={r:v['containerId'] for r,v in before['databases'].items()}
            and current['runtimeStateSha256']==before['runtimeStateSha256'],'MAINTENANCE_BACKUP_OWNER_CHANGED')
        require(coverage(read_journal(),scope)==journal,'MAINTENANCE_BACKUP_JOURNAL_CHANGED')
    def guarded_command(*args,**kwargs):
        guard();value=original_command(*args,**kwargs);guard();return value
    try:
        guard()
        output.write('intent.json',canonical(dict(format=FORMAT,operationId=owner.phase.operation,run=run,
            runtimeStateSha256=before['runtimeStateSha256'],databases=before['databases'],journal=journal)))
        key=os.urandom(32)
        wrapped=seal_key(key)
        require(type(wrapped) is bytes and 0<len(wrapped)<=16384,'MAINTENANCE_BACKUP_SEALED_KEY')
        output.write('key.credential',wrapped)
        recovered=unseal_key(output.read('key.credential',16384))
        require(type(recovered) is bytes and recovered==key,'MAINTENANCE_BACKUP_KEY_RECOVERY')
        engine.command=guarded_command
        for name,role in ROLES:
            guard();identity=before['databases'][role];identifier=identity['containerId']
            _,user,database,_=engine.SOURCES[name]
            with engine.Snapshot(identifier,user,database) as snapshot:
                measured=json.loads(snapshot.query(IDENTITY_SQL))
                require(type(measured) is dict and set(measured)=={'database','databaseOid','systemIdentifier',
                    'snapshotStartedAt','otherClients','preparedTransactions'},'MAINTENANCE_BACKUP_SNAPSHOT_SCHEMA')
                require(all(measured[k]==identity[k] for k in ('database','databaseOid','systemIdentifier')),
                    'MAINTENANCE_BACKUP_DATABASE_CHANGED')
                require(type(measured['otherClients']) is int and measured['otherClients']==0
                    and type(measured['preparedTransactions']) is int and measured['preparedTransactions']==0,
                    'MAINTENANCE_BACKUP_OTHER_WRITER')
                require(stamp(measured['snapshotStartedAt'])>=stamp(journal['coverage']['establishedAt']),
                    'MAINTENANCE_BACKUP_BEFORE_COVERAGE')
                size=int(snapshot.query('SELECT pg_database_size(current_database());'))
                disk=os.statvfs(output.path)
                require(0<size<=engine.LIMIT and disk.f_bavail*disk.f_frsize>=2*size+1024**3,'MAINTENANCE_BACKUP_SPACE')
                roles=json.loads(snapshot.query("SELECT coalesce(json_agg(rolname ORDER BY rolname),'[]') FROM pg_roles WHERE rolname !~ '^pg_' AND rolname<>current_user;"))
                require(type(roles) is list and len(roles)<=50 and len(set(roles))==len(roles)
                    and all(type(v) is str and re.fullmatch('[a-z_][a-z0-9_]{0,62}',v) is not None for v in roles),
                    'MAINTENANCE_BACKUP_ROLES')
                exported=snapshot.query('SELECT pg_export_snapshot();')
                require(type(exported) is str and re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+',exported) is not None,
                    'MAINTENANCE_BACKUP_SNAPSHOT_ID')
                guard();fingerprint=engine.fingerprint(snapshot);guard()
                dump=engine.command(engine.DOCKER+['exec',identifier,'pg_dump','--no-password','-U',user,'-d',database,
                    '--format=custom','--snapshot='+exported])
                dump_sha=sha(dump)
            aad=canonical(dict(format=FORMAT,operationId=owner.phase.operation,run=run,role=role,
                containerId=identifier,systemIdentifier=identity['systemIdentifier'],databaseOid=identity['databaseOid'],
                journal=journal,snapshot=measured,exportedSnapshot=exported,plainDumpSha256=dump_sha))
            sealed=engine.encrypt(dump,key,aad);del dump
            output.write(name+'.dump.aesgcm',sealed);output.write(name+'.binding.json',aad)
            stored=output.read(name+'.dump.aesgcm',engine.LIMIT+28)
            require(stored==sealed and output.read(name+'.binding.json',65536)==aad,'MAINTENANCE_BACKUP_READBACK')
            recovered=unseal_key(output.read('key.credential',16384))
            require(type(recovered) is bytes and recovered==key,'MAINTENANCE_BACKUP_KEY_RECOVERY')
            engine.SOURCE_ROLES=tuple(roles)
            try:restored=engine.restore(stored,recovered,aad,name,run,output.path)
            finally:engine.SOURCE_ROLES=()
            require(restored==fingerprint,'MAINTENANCE_BACKUP_RESTORE_MISMATCH')
            require(not engine.command(engine.DOCKER+['container','ls','-aq','--filter',
                'name=^/ido-management-restore-'+run+'-'+name+'$'],limit=4096).strip(),'MAINTENANCE_BACKUP_RESTORE_CLEANUP')
            guard()
            databases[name]=dict(containerId=identifier,systemIdentifier=identity['systemIdentifier'],databaseOid=identity['databaseOid'],
                snapshotStartedAt=measured['snapshotStartedAt'],exportedSnapshot=exported,roles=roles,
                dumpFile=name+'.dump.aesgcm',sealedBytes=len(stored),sealedSha256=sha(stored),plainDumpSha256=dump_sha,
                bindingSha256=sha(aad),fingerprint=fingerprint,restoreVerified=True)
            output.write(name+'-verified.json',canonical(databases[name]))
        after=owner.observe_database_quiescence();guard()
        for role in before['databases']:
            require(all(after['databases'][role][key]==before['databases'][role][key] for key in
                ('containerId','database','databaseOid','systemIdentifier','postmasterStartedAt')),'MAINTENANCE_BACKUP_DATABASE_CHANGED')
        receipt=dict(format=FORMAT,status='dual-backup-restored',operationId=owner.phase.operation,run=run,journal=journal,
            databases=databases,runtimeStateSha256=before['runtimeStateSha256'],
            backupBinding=dict(coverageId=journal['coverage']['id'],scope=scope,
                snapshotStartedAt=min(row['snapshotStartedAt'] for row in databases.values()),
                appSha256=databases['app']['plainDumpSha256'],identitySha256=databases['identity']['plainDumpSha256']),
            encryptedFilesReadBack=True,keyReadBackVerified=True,sourceDatabaseIdsRetained=True,
            snapshotCoverageBound=True,crossDatabaseAtomic=False,independentRecoveryCustodyVerified=False,
            writerQuiescenceVerified=False,databaseWrites=0,migrationAuthorized=False,deploymentReady=False)
        output.write('receipt.json',canonical(receipt))
        require(output.read('receipt.json',65536)==canonical(receipt),'MAINTENANCE_BACKUP_RECEIPT_READBACK')
        return receipt
    finally:
        engine.command=original_command;engine.SOURCE_ROLES=();key=None;output.close()
