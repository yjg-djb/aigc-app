"""Verify both stopped PostgreSQL clusters on independent disposable copies."""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import time
import types

HANDOFF_SHA = '25afb09ad9b227fb4fc238530d17a04ffbbe49537823ccc878415afc3e532fdb'
SOURCE_FILE = '/home/ecs-user/0149-package/handback-0148-0934fc6d.py'
ROLES = ('app-db', 'identity-db')
DOCKER = ['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock']
ENV = {'PATH':'/usr/bin:/bin', 'LC_ALL':'C'}
PG = '/var/lib/postgresql/data'
REPORT = 'closed-0148-cold-databases-v1.json'


def require(ok, code):
    if not ok:
        raise ValueError(code)


def command(args, code, seconds=40):
    result = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, env=ENV, timeout=seconds)
    require(result.returncode == 0, code)
    return result.stdout


def docker(*args, seconds=40):
    return command(DOCKER + list(args), 'DOCKER_' + args[0].upper(), seconds).decode().strip()


def handoff():
    # Read the previously delivered file as the uploader, then verify the exact
    # bytes before loading its fixed paths, lock functions and bundle verifier.
    raw = command(['/usr/bin/setpriv', '--reuid=1000', '--regid=1000', '--clear-groups',
                   '/usr/bin/head', '-c', '32769', '--', SOURCE_FILE], 'HANDOFF_READ')
    require(hashlib.sha256(raw).hexdigest() == HANDOFF_SHA, 'HANDOFF_DIGEST')
    module = types.ModuleType('closed_0148')
    exec(compile(raw, 'closed-0148-reviewed', 'exec'), module.__dict__)
    return module


def file_mark(s):
    return (s.st_dev, s.st_ino, s.st_mode, s.st_nlink, s.st_uid, s.st_gid,
            s.st_size, s.st_mtime_ns, s.st_ctime_ns)


def tree(path):
    """Metadata only. Refuse links, special files and submounts before copying."""
    root = path.lstat()
    require(path == path.resolve(strict=True) and stat.S_ISDIR(root.st_mode), 'PGDATA_PATH')
    for line in Path('/proc/self/mountinfo').read_bytes().splitlines():
        mount = os.fsdecode(line.split()[4]).replace(r'\040', ' ').replace(r'\134', '\\')
        require(not mount.startswith(str(path) + '/'), 'PGDATA_SUBMOUNT')
    digest = hashlib.sha256()
    size = 0
    def onerror(exc):
        raise exc
    for folder, dirs, files in os.walk(path, onerror=onerror, followlinks=False):
        dirs.sort()
        for name in sorted(dirs + files):
            entry = Path(folder) / name
            s = entry.lstat()
            require(s.st_dev == root.st_dev and
                    (stat.S_ISDIR(s.st_mode) or (stat.S_ISREG(s.st_mode) and s.st_nlink == 1)), 'PGDATA_LAYOUT')
            digest.update(os.fsencode(entry.relative_to(path)) + b'\0' + repr(file_mark(s)).encode() + b'\0')
            if stat.S_ISREG(s.st_mode):
                size += s.st_size
    require((path/'PG_VERSION').read_bytes().strip() == b'16' and
            not any(os.path.lexists(path/n) for n in ('postmaster.pid', 'standby.signal', 'recovery.signal')), 'PGDATA_NOT_COLD_16')
    control = (path/'global/pg_control').read_bytes()
    require(len(control) == 8192, 'PG_CONTROL')
    return (file_mark(root), digest.digest(), hashlib.sha256(control).digest(), size)


def query(instance, user, db, sql):
    return docker('exec', instance, 'psql', '-X', '-qAt', '-h', '/tmp', '-U', user, '-d', db,
                  '-v', 'ON_ERROR_STOP=1', '-c', "BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + sql + "; COMMIT")


def database_result(instance, service, role, ledger):
    user, db = (service['environment'][key] for key in ('POSTGRES_USER','POSTGRES_DB'))
    for key in (user, db):
        require(re.fullmatch(r'[A-Za-z_][A-Za-z_0-9-]{0,62}', key), 'DB_IDENTIFIER')
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        status = subprocess.run(DOCKER + ['exec', instance, 'pg_isready', '-h', '/tmp', '-U', user, '-d', db],
                                capture_output=True, timeout=10, env=ENV)
        if status.returncode == 0:
            break
        require(docker('inspect','--format','{{.State.Running}}',instance) == 'true', 'COPY_DB_EXITED')
        time.sleep(1)
    else:
        raise ValueError('COPY_DB_TIMEOUT')
    require(query(instance,user,db,"SELECT current_setting('transaction_read_only')") == 'on'
            and query(instance,user,db,'SELECT current_database()') == db, 'READONLY_DATABASE')
    if role == 'app-db':
        rows = json.loads(query(instance,user,db,
            'SELECT json_agg(t ORDER BY id) FROM (SELECT id,checksum FROM public.app_schema_migrations) t'))
        require(rows == ledger, 'APP_LEDGER')
        return dict(ledgerRows=len(rows), ledgerHead=rows[-1]['id'], allChecksumsMatched=True)
    require(query(instance,user,db,
        'SELECT EXISTS (SELECT 1 FROM public.realm) AND EXISTS (SELECT 1 FROM public.databasechangelog)') == 't',
        'IDENTITY_CATALOG')
    return dict(realmAndChangelogReadable=True)


def volume_source(volume):
    row, = json.loads(docker('volume','inspect',volume))
    path = Path('/var/lib/docker/volumes') / volume / '_data'
    require(row['Name']==volume and row['Scope']=='local' and row['Driver']=='local' and
            not row['Options'] and row['Mountpoint']==str(path), 'VOLUME_LOCATION')
    return path


def stamp(tree_record):
    root, entries, control, size = tree_record
    return hashlib.sha256(json.dumps([root,entries.hex(),control.hex(),size],separators=(',',':')).encode()).hexdigest()


def check_copy(tool, volume, service, role, ledger, guard):
    path = volume_source(volume)
    original = tree(path)
    free = shutil.disk_usage(tool.WORK).free
    require(free >= original[-1] + max(original[-1]//4, 1024**3), 'PRIVATE_COPY_SPACE')
    image = service['image']
    require(re.fullmatch(r'sha256:[a-f0-9]{64}',image) and
            docker('image','inspect','--format','{{.Id}}',image)==image, 'DB_IMAGE')
    uid, gid = path.stat().st_uid, path.stat().st_gid
    require(uid > 0 and gid > 0, 'DB_OWNER')
    # The root-private parent and random job directory are never mounted.
    folder = Path(tempfile.mkdtemp(prefix='closed-db-copy-', dir=tool.WORK))
    token = folder.name.removeprefix('closed-db-copy-')
    name = 'ido-0148-cold-' + tool.OP.replace('-','') + '-' + token
    label = 'io.ido.cold-copy=' + token
    data = folder/'pgdata'
    hba = folder/'hba.conf'
    attempted = False
    try:
        command(['/usr/bin/cp','--archive','--sparse=always','--reflink=auto','--one-file-system',
                 '--',str(path),str(data)],'COLD_COPY',900)
        require(tree(path)==original and not path.samefile(data) and
                not (path/'global/pg_control').samefile(data/'global/pg_control') and
                hashlib.sha256((data/'global/pg_control').read_bytes()).digest()==original[2], 'COPY_SOURCE_CHANGED')
        guard()
        hba.write_bytes(b'local all all trust\n')
        hba.chmod(0o444)
        require(not docker('ps','-aq','--no-trunc','--filter','name=^/'+name+'$'), 'COPY_NAME_EXISTS')
        attempted = True
        instance = docker('create','--name',name,'--label',label,'--pull=never','--network=none',
            '--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--restart=no','--pids-limit=128',
            '--log-driver=none','--user',f'{uid}:{gid}','--tmpfs','/tmp:rw,nosuid,nodev,noexec,mode=1777',
            '--mount',f'type=bind,source={data},target={PG}','--mount',f'type=bind,source={hba},target=/ido-hba.conf,readonly',
            '--entrypoint','/usr/lib/postgresql/16/bin/postgres',image,'-D',PG,'-c','listen_addresses=',
            '-c','unix_socket_directories=/tmp','-c','hba_file=/ido-hba.conf','-c','default_transaction_read_only=on',
            '-c','archive_mode=off','-c','autovacuum=off','-c','ssl=off','-c','logging_collector=off')
        require(re.fullmatch(r'[a-f0-9]{64}',instance), 'COPY_CREATE_UNCONFIRMED')
        inspect, = json.loads(docker('inspect','--type','container',instance))
        mounts = {(m['Destination'],m['Source'],m['RW']) for m in inspect['Mounts'] if m['Type']=='bind'}
        require(inspect['Image']==image and inspect['Name']=='/'+name and inspect['HostConfig']['NetworkMode']=='none'
                and inspect['Config']['Labels'].get('io.ido.cold-copy')==token and
                mounts=={(PG,str(data),True),('/ido-hba.conf',str(hba),False)} and
                all(m['Type']=='bind' or (m['Type']=='tmpfs' and m['Destination']=='/tmp') for m in inspect['Mounts']), 'COPY_ISOLATION')
        docker('start',instance)
        result = database_result(instance, service, role, ledger)
    finally:
        if attempted:
            # Discover our own immutable ID if a create reply was lost. Leave
            # the protected directory in place if Docker cannot confirm removal.
            found = docker('ps','-aq','--no-trunc','--filter','name=^/'+name+'$')
            if found:
                require(re.fullmatch(r'[a-f0-9]{64}', found), 'COPY_ID')
                spec, = json.loads(docker('inspect','--type','container',found))
                require(spec['Name']=='/'+name and spec['Config']['Labels'].get('io.ido.cold-copy')==token
                        and spec['Image']==image,'CLEANUP_IDENTITY')
                if spec['State']['Running']:
                    docker('stop','--time','30',found,seconds=55)
                docker('rm',found)
            require(not docker('ps','-aq','--no-trunc','--filter','name=^/'+name+'$'), 'CLEANUP_PENDING')
        require(folder.parent==tool.WORK and folder.resolve()==folder and
                folder.stat().st_uid==0 and stat.S_IMODE(folder.stat().st_mode)==0o700 and
                shutil.rmtree.avoids_symlink_attacks, 'SCRATCH_SCOPE')
        shutil.rmtree(folder)
    require(tree(path)==original,'ORIGINAL_VOLUME_CHANGED')
    guard()
    return dict(result,sourceTreeSha256=stamp(original))


def execute():
    require(socket.gethostname().split('.')[0]=='ido-staging-app-01' and os.getuid()==os.geteuid()==0
            and sys.flags.isolated and sys.dont_write_bytecode, 'FIXED_HOST')
    tool = handoff()
    require(os.path.lexists(tool.DONE) and os.path.lexists(tool.INTENT), 'HANDOFF_REQUIRED')
    tool.load_bundle()
    import production_release_context as X, root_runtime_control as R, cooperative_unit_control as U, host_unit_control as H
    result_path = tool.WORK/REPORT
    with contextlib.ExitStack() as stack:
        scope = tool.js(tool.WORK/tool.SCOPE_FILE)
        require(scope['operationId']==tool.OP and scope['bootId']==Path('/proc/sys/kernel/random/boot_id').read_text().strip()
                and scope['capsuleSha256']==tool.CAPSULE_PIN==tool.sha(tool.file_bytes(tool.WORK/'capsule.json')), 'SCOPE')
        owner,locks = tool.scoped_locks(stack, scope)
        record = tool.js(tool.DONE)
        intent = tool.js(tool.INTENT)
        require(intent['operationId']==record['operationId']==tool.OP and intent['oldTemplate']==tool.OLD_PIN and
            intent['sourceBundle']==tool.BUNDLE and record['status']=='0148-template-restored-stopped' and
            record['stateRevision']==intent['targetRevision']==tool.REV+1 and record['admissionClosed'] is True and
            record['ownerUnitsHeld'] is True and record['priorActiveTimers']==tool.EXPECTED_ACTIVE,'HANDOFF_BINDING')
        plan = tool.js(tool.MAINT/'plan.json')
        old = X.O.RuntimeInputs(X.K.ROOT,plan['fromManifestSha256'],tool.OLD_PIN)
        new = X.O.RuntimeInputs(X.D.AFTER,plan['toManifestSha256'],plan['toTemplateSha256'])
        names = {r:'ido-mobile-candidate-v1-'+tool.DEP+'-'+r for r in ROLES}
        baseline = tool.js(tool.WORK/tool.PREFIX_FILE)['maintenance']['resourceBaseline']
        require(plan['operationId']==tool.OP and baseline['volumeMetadataSha256']==intent['volumeMetadataSha256'], 'SOURCE_BINDING')
        from retained_0148 import Handoff, InheritedFences
        predecessor = Handoff(tool.file_bytes(tool.SOURCE/'retained-0148-binding.json'))
        claim = dict(bundleSha256=tool.BUNDLE,operationId=tool.OP,stateDirectory=str(tool.WORK))
        def verify_fences():
            tool.inspect_fences()
            inherited = InheritedFences(predecessor,tool.OP)
            for timer in tool.TIMERS:
                require(U.drained(U.observe(timer)), 'TIMER_RUNNING')
                inherited.checked_configuration(H.configuration,timer)

        def guard():
            locks()
            raw = R.read_at(owner,'state.json',1000,0o600)
            state = json.loads(raw)
            require(tool.sha(raw)==intent['targetStateSha256'] and state['status']=='stopped' and
                state['executionId']==tool.DEP and state['revision']==tool.REV+1 and state['pending'] is None and
                state['resources']==dict(container={},network={},volume=names),'OWNER_STATE')
            require(tool.freeze_files()==intent['journalMetadata'] and tool.js(tool.DONE)==record and tool.js(tool.INTENT)==intent
                and tool.js(tool.FENCES/'active')['operationId']==tool.OP,'CHECKPOINT_CHANGED')
            for unit in (tool.MAIN,tool.REC,tool.GUARDIAN):
                require(U.drained(U.observe(unit)),'OWNER_RUNNING')
                if unit!=tool.GUARDIAN:
                    cfg=H.configuration(unit)
                    require(cfg['RefuseManualStart'] and ['ConditionPathExists',False,True,str(tool.INTENT)] in cfg['Conditions'],'HOLD')
            require(all(rt.modules['linux-admission'].verify() is False for rt in (old,new)),'ADMISSION_OPEN')
            require(predecessor.verify(tool.OP)==intent['journalMetadata'] and tool.js(predecessor.claim)==claim,
                    'PREDECESSOR_BINDING')
            phase = R.read_at(owner,tool.ARCHIVED,1000,0o600)
            require(not os.path.lexists(tool.OWNER/tool.PHASE) and tool.sha(phase)==intent['phaseFileSha256'],
                    'ARCHIVED_PHASE_CHANGED')
            tool.absent_binding(tool.historical_container(json.loads(phase)))
            tool.storage(names,baseline)
        guard()
        verify_fences()
        require(not list(tool.WORK.glob('closed-db-copy-*')), 'PREVIOUS_COPY_REQUIRES_REVIEW')
        handoff_digest = tool.sha(tool.file_bytes(tool.DONE))
        ledger = json.loads(new.files['operations/launch0149-ledger.json'])['ledger']
        old_rows = [row for row in ledger if row['id']<'0149']
        require(len(old_rows)==136 and old_rows[-1]['id']=='0148_display_payload_erasure_candidate' and
                len({row['id'] for row in old_rows})==136,'LEDGER_REFERENCE')
        if os.path.lexists(result_path):
            prior=tool.js(result_path)
            require(prior['status']=='0148-cold-databases-verified' and prior['handoffReceiptSha256']==handoff_digest
                    and prior['operationId']==tool.OP and prior['stateRevision']==tool.REV+1,'EXISTING_RECEIPT')
            for role in ROLES:
                require(stamp(tree(volume_source(names[role])))==prior['databases'][role]['sourceTreeSha256'],
                        'PREVIOUS_VOLUME_CHANGED')
            guard()
            return dict(prior,previouslyRecorded=True)
        services = json.loads(old.files['runtime/linux-runtime-template.json'])['compose']['services']
        results = {}
        for role in ROLES:
            print('checking '+role+' copy',flush=True)
            results[role] = check_copy(tool,names[role],services[role],role,old_rows,guard)
        verify_fences()
        guard()
        result = dict(status='0148-cold-databases-verified',operationId=tool.OP,stateRevision=tool.REV+1,
                      handoffReceiptSha256=handoff_digest,databases=results,admissionClosed=True,
                      originalVolumeAttachments=0,writeQueries=0,temporaryCopiesRemoved=True,deploymentReady=False)
        tool.publish(result_path,tool.canonical(result)+b'\n',0o400)
        return result


if __name__=='__main__':
    try:
        def terminate(signum,frame):
            raise KeyboardInterrupt
        signal.signal(signal.SIGTERM,terminate)
        print(json.dumps(execute(),separators=(',',':')),flush=True)
    except (Exception,KeyboardInterrupt) as exc:
        code=str(exc) if isinstance(exc,ValueError) and re.fullmatch('[A-Z0-9_]{1,100}',str(exc)) else type(exc).__name__
        print(json.dumps(dict(status='cold-check-incomplete',reason=code,deploymentReady=False)),flush=True)
        sys.exit(2)
