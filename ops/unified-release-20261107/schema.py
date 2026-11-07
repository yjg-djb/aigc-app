"""Closed-service, exact-volume schema upgrade with encrypted restore rehearsal.
No automatic production restore. A committed/uncertain upgrade forbids a 0138 restart.
"""
import hashlib,json,re,time
ID='34bcd68236c945dcaa6c181b1d505867'
DATABASE='ido_mobile_candidate_'+ID
DB_IMAGE='sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b'
VOLUME='ido-mobile-candidate-v1-'+ID+'-app-db'
NAME='ido-unified-schema-'+ID
LABEL='io.ido.unified-schema-operation'
INSTALL=VERIFY=INPUTS=DB=None
IDENTITY_SQL="select json_build_object('database',current_database(),'systemIdentifier',(select system_identifier::text from pg_control_system()),'databaseOid',(select oid::text from pg_database where datname=current_database()));"
IDENTITY=dict(database=DATABASE,systemIdentifier='7683155203019587622',databaseOid='16384')

def require(ok,code='UNIFIED_SCHEMA_REFUSED'):
    if ok is not True:raise ValueError(code)
def sha(b):return hashlib.sha256(b).hexdigest()
def inputs():
    require(sha(INSTALL)==INPUTS['files']['install.sql']['sha256'] and sha(VERIFY)==INPUTS['files']['verify.sql']['sha256'],'UNIFIED_SCHEMA_SQL_CHANGED')
    require(INPUTS['sourceCommit']=='e6a90734c394ceb3b66236c9c619289207a2ab6d','UNIFIED_SCHEMA_SOURCE_CHANGED')
def decode(raw):
    lines=[line for line in raw.splitlines() if line.strip()]
    require(len(lines)==1,'UNIFIED_SCHEMA_RESULT_INVALID');return json.loads(lines[0])
def execute(C,container,raw,timeout=180):
    return C.docker(['exec','-i','--user','postgres',container,'psql','-X','--no-password','-h','/var/run/postgresql',
        '-U','postgres','-d',DATABASE,'-qAt','-v','ON_ERROR_STOP=1'],raw,timeout=timeout,limit=65536)
def ledger(C,container):
    raw=execute(C,container,b"select jsonb_agg(jsonb_build_object('id',id,'checksum',checksum) order by id) from public.app_schema_migrations;")
    return decode(raw)
def verify(C,container):
    require(decode(execute(C,container,VERIFY))==dict(status='unified-schema-verified',schema='0148_display_payload_erasure_candidate'),'UNIFIED_SCHEMA_VERIFY_FAILED')
    return True

def rehearsal(container,user,database,restored):
    inputs();require(user=='postgres' and database==DATABASE,'UNIFIED_REHEARSAL_SCOPE')
    class Transport:
        @staticmethod
        def docker(args,data=None,**kw):return DB.B.command(DB.B.DOCKER+args,data,**kw)
    require(ledger(Transport,container)==INPUTS['before'],'UNIFIED_REHEARSAL_BASELINE')
    result=decode(execute(Transport,container,INSTALL))
    require(result==dict(status='unified-schema-installed',schema='0148_display_payload_erasure_candidate',migrations=9,
        messageCenter=True,experiencePolicy=True,experienceRuntime=True,policyActivated=False),'UNIFIED_REHEARSAL_RESULT')
    verify(Transport,container)
    # Existing backup.restore() already checked all source data before this callback,
    # and backup() compares that fingerprint with the unchanged live database afterwards.
    return restored

def backup(host):
    inputs();DB.rehearse_upgrade=rehearsal
    proof=DB.backup(host,upgrade=True)
    host.record('unified-migration-rehearsal',dict(restoreRehearsed=True,migrationRehearsed=True,
        installSqlSha256=sha(INSTALL),schema='0148_display_payload_erasure_candidate',liveDatabaseWrites=0))
    return proof

def helper(C,readonly=False):
    value=C.inspect('container',NAME);h=value['HostConfig'];mounts=value['Mounts']
    command=['postgres','-c','listen_addresses=']+(['-c','default_transaction_read_only=on'] if readonly else [])
    require(value['Name']=='/'+NAME and value['Image']==DB_IMAGE and value['Config']['Labels'].get(LABEL)==ID
        and value['Config']['Entrypoint']==['/usr/local/bin/docker-entrypoint.sh'] and value['Config']['Cmd']==command
        and h['NetworkMode']=='none' and not h['PortBindings'] and not h['Privileged'] and not h.get('Binds')
        and h['RestartPolicy']['Name']=='no' and h['LogConfig']['Type']=='none'
        and h['Memory']==512*1024*1024 and h['PidsLimit']==128
        and h['SecurityOpt']==['no-new-privileges']
        and h['Tmpfs']=={'/var/run/postgresql':'rw,nosuid,nodev,size=16m','/tmp':'rw,nosuid,nodev,size=32m'}
        # Docker reports --tmpfs in HostConfig.Tmpfs, not in the Mounts array.
        and len(mounts)==1 and mounts[0]['Type']=='volume' and mounts[0]['Name']==VOLUME
        and mounts[0]['Destination']=='/var/lib/postgresql/data' and mounts[0]['RW'] is True,
        'UNIFIED_SCHEMA_HELPER_CHANGED')
    require(C.docker(['container','ls','-aq','--no-trunc','--filter','volume='+VOLUME]).decode().split()==[value['Id']],'UNIFIED_SCHEMA_VOLUME_BUSY')
    return value

def install(host):
    inputs();host.guard();host.stopped()
    require(host.reader.read()['resources']['volume']['app-db']==VOLUME,'UNIFIED_DATABASE_VOLUME_CHANGED')
    volume=host.C.inspect('volume',VOLUME)
    require(volume['Name']==VOLUME and volume['Driver']=='local' and not volume.get('Options'),'UNIFIED_DATABASE_VOLUME_CHANGED')
    require(not host.C.docker(['container','ls','-aq','--filter','name=^/'+NAME+'$']).strip(),'UNIFIED_SCHEMA_HELPER_EXISTS')
    require(host.C.inspect('image',DB_IMAGE)['Id']==DB_IMAGE,'UNIFIED_DATABASE_IMAGE_CHANGED')
    host.record('schema-install-claim',dict(name=NAME,volume=VOLUME,image=DB_IMAGE,sqlSha256=sha(INSTALL),automaticRestore=False))
    claimed=False
    try:
        claimed=True
        host.C.docker(['create','--pull=never','--name',NAME,'--label',LABEL+'='+ID,'--network=none','--restart=no','--log-driver=none',
            '--memory=512m','--pids-limit=128','--security-opt=no-new-privileges',
            '--mount','type=volume,source='+VOLUME+',target=/var/lib/postgresql/data',
            '--tmpfs','/var/run/postgresql:rw,nosuid,nodev,size=16m','--tmpfs','/tmp:rw,nosuid,nodev,size=32m',
            '--entrypoint=/usr/local/bin/docker-entrypoint.sh',DB_IMAGE,'postgres','-c','listen_addresses='],limit=4096)
        helper(host.C);host.guard();host.C.docker(['start',NAME],limit=4096)
        deadline=time.monotonic()+45
        while True:
            value=helper(host.C);require(value['State']['Running'] is True and not value['State']['OOMKilled'],'UNIFIED_DATABASE_START_FAILED')
            try:
                actual=decode(execute(host.C,NAME,IDENTITY_SQL.encode(),timeout=8));break
            except host.C.DeployError:
                require(time.monotonic()<deadline,'UNIFIED_DATABASE_START_TIMEOUT');time.sleep(.5)
        require(actual==IDENTITY and ledger(host.C,NAME)==INPUTS['before'],'UNIFIED_DATABASE_IDENTITY_CHANGED')
        host.guard();helper(host.C)
        # From this point a missing acknowledgement may mean COMMIT succeeded.
        host.schema_committed=True
        try:
            result=decode(execute(host.C,NAME,INSTALL))
            require(result==dict(status='unified-schema-installed',schema='0148_display_payload_erasure_candidate',migrations=9,
                messageCenter=True,experiencePolicy=True,experienceRuntime=True,policyActivated=False),'UNIFIED_SCHEMA_INSTALL_UNCONFIRMED')
            verify(host.C,NAME)
        except BaseException:
            try:
                helper(host.C)
                if decode(execute(host.C,NAME,IDENTITY_SQL.encode()))==IDENTITY and ledger(host.C,NAME)==INPUTS['before']:
                    host.schema_committed=False
                    host.record('schema-transaction-rolled-back',dict(legacyLedgerVerified=True))
            except BaseException:
                # Unknown commit state is deliberately NOT permission to start the legacy host.
                host.schema_committed=True
            raise
        host.record('schema-installed',dict(schema='0148_display_payload_erasure_candidate',migrations=9,
            sqlSha256=sha(INSTALL),policyActivated=False,verified=True))
    finally:
        if claimed and host.C.docker(['container','ls','-aq','--filter','name=^/'+NAME+'$']).strip():
            value=helper(host.C)
            if value['State']['Running']:host.C.docker(['stop','--time','60',value['Id']],timeout=75,limit=4096)
            stopped=helper(host.C);require(stopped['Id']==value['Id'] and stopped['State']['Running'] is False,'UNIFIED_SCHEMA_STOP_UNCONFIRMED')
            host.C.docker(['rm',stopped['Id']],limit=4096)
        host.stopped()
    return True

def live(host):
    inputs();bound=host.db.binding(host.reader.read());verify(host.C,bound[0])
    require(host.db.binding(host.reader.read())==bound,'UNIFIED_DATABASE_CHANGED')
    return True
