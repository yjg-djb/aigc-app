"""Bound live jobs: original encrypted backup drill, unchanged retention and certbot."""
import base64,datetime,gzip,hashlib,json,os,re,stat,time,uuid
from pathlib import Path

def require(ok,code):
    if ok is not True:raise ValueError('PERIODIC_ACTION_'+code)
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def sha(b):return hashlib.sha256(b).hexdigest()
DOCKER=['docker','--host','unix:///var/run/docker.sock']

def host_key_ready(path=Path('/var/lib/systemd/credential.secret')):
    for parent in reversed(path.parents):
        s=parent.lstat();require(stat.S_ISDIR(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'HOST_KEY_PARENT')
    s=path.lstat()
    require(stat.S_ISREG(s.st_mode) and s.st_uid==s.st_gid==0 and s.st_nlink==1 and stat.S_IMODE(s.st_mode) in (0o400,0o600),'HOST_KEY_REQUIRED')
    return True

def retain_backups(job,current):
    """Original seven daily/four weekly policy, only this operation's successes.

    Failed runs, the original backup directory and other operations are retained.
    A partial prune blocks the job through the durable intent; no retry path.
    """
    J=job.package.load('periodic_retention_files','periodic_job_entry.py');root=job.folder.parent
    rows=[(current['backup']['created'],job.folder)];entries=list(root.iterdir())
    require(len(entries)<=10000,'BACKUP_RETENTION_LIMIT')
    for path in entries:
        if path==job.folder or re.fullmatch('backup-[a-f0-9]{32}',path.name) is None:continue
        s=path.lstat();require(stat.S_ISDIR(s.st_mode) and s.st_uid==s.st_gid==0 and stat.S_IMODE(s.st_mode)==0o700,'BACKUP_RETENTION_DIRECTORY')
        if not (path/'complete.json').exists():continue
        result=json.loads(J.read(path/'complete.json'));intent=json.loads(J.read(path/'intent.json'))
        require(result['status']=='periodic-backup-complete' and intent['operationId']==job.cfg['operationId'] and intent['action']=='backup','BACKUP_RETENTION_SCOPE')
        require(J.read(path/'backup-binding.json')==canonical(result) and result['backupReceiptSha256']==sha(canonical(result['backup'])),'BACKUP_RETENTION_RECEIPT')
        rows.append((result['backup']['created'],path))
    rows.sort(key=lambda row:(row[0],row[1].name),reverse=True);keep={p for _,p in rows[:7]};weeks={}
    for stamp,path in rows:
        date=datetime.datetime.strptime(stamp,'%Y-%m-%dT%H:%M:%SZ');week=date.isocalendar()[:2];weeks.setdefault(week,path)
    keep.update(weeks[w] for w in sorted(weeks,reverse=True)[:4]);keep.add(job.folder);removed=[]
    for _,path in rows:
        if path in keep:continue
        job.guard();nodes=[];pending=[path]
        while pending:
            parent=pending.pop();nodes.append(parent)
            for node in parent.iterdir():
                s=node.lstat();require(s.st_uid==s.st_gid==0 and not s.st_mode&0o022,'BACKUP_RETENTION_OWNER')
                if stat.S_ISDIR(s.st_mode):pending.append(node)
                else:require(stat.S_ISREG(s.st_mode) and s.st_nlink==1,'BACKUP_RETENTION_TYPE');nodes.append(node)
                require(len(nodes)+len(pending)<=100010,'BACKUP_RETENTION_TREE_LIMIT')
        # Root-private directories cannot be changed by the application. Inspect
        # the entire tree before deleting any member; never follow symlinks.
        for node in sorted(nodes,key=lambda p:len(p.parts),reverse=True):
            if node.is_dir():node.rmdir()
            else:node.unlink()
        removed.append(path.name)
    return removed
PRUNE_SQL_TEMPLATE="""BEGIN;
SET LOCAL statement_timeout='45s';SET LOCAL lock_timeout='3s';SET LOCAL search_path=pg_catalog,public;
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' OR
 (SELECT system_identifier::text FROM pg_control_system())<>'{cluster_identifier}' OR
 (SELECT oid::text FROM pg_database WHERE datname=current_database())<>'16384'
 THEN RAISE EXCEPTION 'MAINLINE_RETENTION_DATABASE_MISMATCH'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('content-recommendations-prune-v1',0));
END$$;
WITH expired AS (DELETE FROM public.content_recommendation_sessions WHERE created_at<now()-interval '30 days' RETURNING 1),
viewed AS (DELETE FROM public.viewing_history WHERE viewed_at<now()-interval '90 days' RETURNING 1)
SELECT json_build_object('pruned',(SELECT count(*) FROM expired),'viewingHistoryPruned',(SELECT count(*) FROM viewed));
COMMIT;
""".encode()

def prune_sql(cluster_identifier):
    # The release publisher seals the host's fixed cluster identity in the task capsule.
    require(isinstance(cluster_identifier, str) and
            re.fullmatch(r'[1-9][0-9]{0,19}', cluster_identifier) is not None,
            'RETENTION_SYSTEM_IDENTIFIER')
    return PRUNE_SQL_TEMPLATE.replace(b'{cluster_identifier}', cluster_identifier.encode('ascii'))

def inspect_sources(job):
    for role,spec in job.cfg['databases'].items():
        v=json.loads(job.run_command(DOCKER+['container','inspect',job.cfg['containerIds'][role]],limit=131072))[0]
        require(v['Id']==job.cfg['containerIds'][role] and v['Image']==spec['image'] and v['State']['Running'] is True
            and v['State']['Health']['Status']=='healthy' and v['Config']['Labels'].get('io.ido.mobile-candidate-deployment')==job.cfg['executionId'],'DATABASE_CHANGED')
    return True

def journal(job):
    program=job.package.files['journal-control.mjs'].decode()+'\nconsole.log(JSON.stringify(await controlJournal("--check")));'
    value=json.loads(job.run_command(DOCKER+['container','exec','--user','1000:1000',job.cfg['containerIds']['api'],'node','--input-type=module','-e',program],limit=65536))
    require(value['status']=='deletion-journal-verified' and value['initialized'] is False and value['keyIncluded'] is False,'JOURNAL')
    result={k:value[k] for k in ('coverage','checkpoint')}
    require(result['coverage']==job.cfg['journalCoverage'],'COVERAGE_CHANGED');return result

def prune(job):
    inspect_sources(job);c=job.cfg;s=c['databases']['app-db']
    raw=job.run_command(DOCKER+['exec','-i',c['containerIds']['app-db'],'psql','-X','-qAt','--no-password','-v','ON_ERROR_STOP=1','-U',s['user'],'-d',s['database']],prune_sql(s['retentionSystemIdentifier']),timeout=60,limit=4096)
    result=json.loads(raw);require(set(result)=={'pruned','viewingHistoryPruned'} and all(type(v) is int and v>=0 for v in result.values()),'PRUNE_RESULT')
    return dict(status='periodic-retention-complete',**result)

def backup(job):
    J=job.package.load('periodic_file_helpers','periodic_job_entry.py')
    R=job.package.load('periodic_recipient','recovery_recipient.py')
    daily=job.package.load('periodic_daily','daily-engine.py');raw=job.package.files['backup-engine.py']
    daily.BACKUP_MODULE=base64.b85encode(gzip.compress(raw,mtime=0)).decode();daily.BACKUP_MODULE_SHA=sha(raw)
    daily.SOURCE_COMMIT=job.cfg['sourceCommit'];daily.ROOT=job.folder/'backup';daily.ROOT.mkdir(mode=0o700)
    engine=daily.backup_module();engine.SOURCES={n:(role,s['user'],s['database'],s['image']) for n,role in (('app','app-db'),('identity','identity-db')) for s in (job.cfg['databases'][role],)}
    before=journal(job);inspect_sources(job);public=json.loads(job.package.files['recipient-public.json']);R.public_key(public)
    binding=dict(deploymentId=job.cfg['executionId'],operationId=job.cfg['operationId'],purpose='backup-key',checkpointSha256=sha(canonical(before)),challenge=os.urandom(32).hex())
    created={};sealed_key=None;original_command=engine.command
    def command(argv,data=None,**kwargs):
        nonlocal sealed_key
        if argv[:2]==['/usr/bin/systemd-creds','encrypt']:
            require(type(data) is bytes and len(data)==32 and sealed_key is None,'BACKUP_KEY')
            host_key_ready()
            sealed_key=R.seal(public,data,binding);J.write(job.folder/'backup-key.envelope.json',sealed_key)
        # Only exact helper IDs verified after this job's create are eligible for
        # cleanup without a live admission grant. Original engine verifies the
        # helper's image, labels, mounts and network again before its rm call.
        if argv[:3]==DOCKER and argv[3:5]==['rm','-f']:
            require(len(argv)==6 and argv[5] in created,'CLEANUP_SCOPE')
            v=json.loads(original_command(DOCKER+['inspect',argv[5]],limit=131072))[0]
            require(v['Id']==created[argv[5]],'CLEANUP_REPLACED');return original_command(argv,data,**kwargs)
        if argv[:4]==DOCKER+['inspect'] and len(argv)==5 and argv[4] in created:
            value=original_command(argv,data,**kwargs);require(json.loads(value)[0]['Id']==created[argv[4]],'CLEANUP_REPLACED');return value
        job.guard();value=original_command(argv,data,**kwargs)
        if argv[:4]==DOCKER+['create']:
            name=argv[argv.index('--name')+1];require(re.fullmatch('ido-management-restore-[a-f0-9]{32}-(app|identity)',name) is not None,'HELPER_NAME')
            identifier=value.decode().strip();require(re.fullmatch('[a-f0-9]{64}',identifier) is not None,'HELPER_ID');created[name]=identifier
            # Let the original restore set created=True before another grant
            # check can fail; its finally must retain exact helper cleanup.
            return value
        job.guard();return value
    engine.command=command
    def source_container(_,role):
        inspect_sources(job);name,user,database,_image=engine.SOURCES[role]
        return job.cfg['containerIds'][name],user,database
    daily.source_container=source_container
    daily.progress=lambda:dict(operationId=job.cfg['operationId'],runtimePins=job.cfg['runtimePins'],grantSha256=sha(job.grant))
    receipt=daily.backup_once(engine)
    require(sealed_key is not None and receipt['restoreContainersRemoved'] is True,'BACKUP_RESULT')
    # Preserve the authenticated current deletion history alongside the dumps.
    # If history changes during the bounded copy, retain the failed attempt and
    # require review; never certify a mixed checkpoint.
    checkpoint=journal(job);root=Path(job.cfg['journalDirectory']);names=sorted(os.listdir(root))
    require(0<len(names)<=100000 and all(re.fullmatch(r'baseline\.coverage|[a-f0-9-]{36}\.(intent|completed)',n) for n in names),'JOURNAL_MEMBERS')
    target=job.folder/'journal';target.mkdir(mode=0o700);pins={};total=0
    for name in names:
        body=J.read(root/name,limit=1024*1024,uid=1000);total+=len(body);require(total<=128*1024*1024,'JOURNAL_LIMIT')
        J.write(target/name,body);pins[name]=sha(body)
    require(sorted(os.listdir(root))==names and journal(job)==checkpoint,'JOURNAL_SNAPSHOT_CHANGED')
    for name,digest in pins.items():require(sha(J.read(root/name,limit=1024*1024,uid=1000))==digest,'JOURNAL_FILE_CHANGED')
    key=J.read(job.cfg['journalKeyPath'],limit=44,uid=1000)
    require(len(base64.b64decode(key,validate=True))==32,'JOURNAL_KEY')
    material=canonical(dict(format='ido-launch0149-periodic-journal-material-v1',key=base64.b64encode(key).decode(),journal=checkpoint,files=pins,backupReceiptSha256=sha(canonical(receipt))))
    jb=dict(binding,purpose='journal-key',checkpointSha256=sha(canonical(checkpoint)),challenge=os.urandom(32).hex())
    J.write(job.folder/'journal-key.envelope.json',R.seal(public,material,jb));key=material=None
    result=dict(status='periodic-backup-complete',backupReceiptSha256=sha(canonical(receipt)),backup=receipt,
        journalBefore=before,journalAfter=checkpoint,journalFiles=pins,recipientId=public['recipientId'],
        independentCustodyVerified=False,crossDatabaseAtomic=False)
    # Preserve the existing space policy after a complete verified new snapshot.
    # The per-run result is immutable; cleanup has its own durable evidence.
    J.write(job.folder/'backup-binding.json',canonical(result))
    J.write(job.folder/'backup-retention.json',canonical(dict(removed=retain_backups(job,result),keepDaily=7,keepWeekly=4)))
    return result

def run(job):
    if job.action=='backup':return backup(job)
    if job.action=='prune':return prune(job)
    require(job.action=='certbot','ACTION')
    job.run_command(['/usr/bin/certbot','-q','renew','--no-random-sleep-on-renew'],timeout=1500,limit=65536)
    return dict(status='periodic-certbot-complete',renewalCommandSucceeded=True,certificateChangedNotAsserted=True)
