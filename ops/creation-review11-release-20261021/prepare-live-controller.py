"""Export only committed public R11 sources. No network, runtime or credential reads."""
import argparse
import ast
import base64
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys

HERE = 'ops/creation-review11-release-20261021/'
HISTORICAL = '3352139575385f649475a9d8ebe494bf39fb04c1'
SOURCE = '631f201c90eafcd9560931a756e0b5f4a7f4556c'
COMMON_SHA = '087c757c62e93992b041b44af16ebe4730d073e9900d6f4d0dd48fb1972c7e07'
OLD_ARCHIVE = 'deliverables/creation-review10-release-20261020-switch-v1/creation-review10-switch-20261020-v1.py.gz'
OLD_ARCHIVE_SHA = '94e29de2829493440329d0373b92860e596cf76922f83b3930d1873188a5cb80'
OLD_RAW_SHA = 'f7f11637eac493efae0b4ce069423479252d707a3f3df7fa07f263cae6deac4b'
OLD_SOURCE = '6823496e2f3b1ec1ee3ce0a7c8b4da8cba8c740f'
V4_PATH = 'deliverables/creation-review11-release-20261022-process-observation-v4/creation-review11-process-observation-v4.py'
V4_SHA = '043c289bb4695be198dff7bf26d0dfb99208cb51803cab84af8f6666b21ff1ba'
DERIVE_SHA = '8e866a1dae584fb7c26d6907823248fc984f88fc2243a5be615e3c891ac23d9b'
PRIVATE = '/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867'
FILENAME = 'creation-review11-live-controller-v1.json.gz'
LIBRARIES = (
    'management/switch-management-login-runtime.py', 'management/backup-rehearsal.py',
    'mobile-candidate/session-review-unit-switch.py', 'mobile-candidate/session-review-runtime-binding.py',
    'mobile-candidate/session-review-transition-worker.py', 'mobile-candidate/session-review-transition-channel.py',
    'mobile-candidate/session-review-host.py', 'mobile-candidate/session-review-health.py',
    'mobile-candidate/session-review-database.py', 'mobile-candidate/session-review-proof-window.py',
    'designer-orders/maintenance-state-transition.py', 'designer-workspace/rollout-switch.py',
)
MODULES = {
    'journal': 'posix_release_journal.py', 'actions': 'durable_action_log.py',
    'boundary': 'review11-database-containment.py', 'lifecycle': 'review11_database_lifecycle.py',
    'observation': 'maintenance-observation-transport.py', 'backup': 'maintenance-encrypted-backup.py',
    'runtime': 'runtime-retention-cutover.py', 'host': 'host-runtime-control.py',
    'controller': 'release-controller.py', 'preview': 'runtime-preview.py',
    'v4': 'process-observation-v4.py', 'live_binding': 'strict-live-database-binding.py',
}
FILE_LIMIT, RUN_LIMIT, PACKAGE_LIMIT = 2 * 1024 * 1024, 8 * 1024 * 1024, 16 * 1024 * 1024


class ExportRefused(Exception):
    def __init__(self):
        super().__init__('REVIEW11_CONTROLLER_EXPORT_REFUSED')


def require(value):
    if value is not True:
        raise ExportRefused()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pin(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def unique(pairs):
    value = {}
    for key, item in pairs:
        require(key not in value)
        value[key] = item
    return value


def gunzip(raw, limit):
    require(type(raw) is bytes and 0 < len(raw) <= limit)
    with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
        value = stream.read(limit + 1)
    require(0 < len(value) <= limit)
    return value


def literal(raw, name):
    found = []
    for node in ast.parse(raw).body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name for t in node.targets):
            require(len(node.targets) == 1)
            found.append(ast.literal_eval(node.value))
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.target.id == name:
            raise ExportRefused()
    require(len(found) == 1)
    return found[0]


def common_from_archive(raw):
    require(sha(raw) == OLD_ARCHIVE_SHA)
    entry = gunzip(raw, 4 * 1024 * 1024)
    require(sha(entry) == OLD_RAW_SHA and literal(entry, 'SOURCE_COMMIT') == OLD_SOURCE)
    bundle = gunzip(base64.b85decode(literal(entry, 'BUNDLE')), 4 * 1024 * 1024)
    require(sha(bundle) == literal(entry, 'BUNDLE_SHA'))
    payload = json.loads(bundle, object_pairs_hook=unique)
    require(type(payload) is dict and set(payload) ==
            {'files', 'pins', 'imageInputs', 'imageReceipt', 'runtimeManifestSha256'}
            and canonical(payload) == bundle and set(payload['files']) == set(payload['pins'])
            and len(payload['files']) == 23)
    for name, encoded in payload['files'].items():
        require(type(name) is str and type(encoded) is str)
        content = base64.b64decode(encoded, validate=True)
        require(len(content) <= FILE_LIMIT and sha(content) == payload['pins'][name])
    result = base64.b64decode(payload['files']['deployment-common.py'], validate=True)
    require(sha(result) == COMMON_SHA)
    return result


def seal(template, pack):
    require(literal(template, 'PACK') is None and literal(template, 'NAMES') == MODULES
            and literal(template, 'COMMON_SHA') == COMMON_SHA)
    pattern = re.compile(rb'^PACK = None(?=\r?$)', re.MULTILINE)
    require(len(pattern.findall(template)) == 1)
    result = pattern.sub(lambda _: b'PACK = ' + repr(pack).encode('ascii'), template)
    require(literal(result, 'PACK') == pack and len(result) <= RUN_LIMIT)
    compile(result, 'sealed-review11-controller', 'exec')
    return result


# This source has no automatic repair, cleanup, restart or retry. It is only
# executed after an independent bootstrap authenticates its exact bytes.
LAUNCHER = r'''"""Fixed-host, one-attempt dispatcher for the sealed R11 entry."""
import hashlib, json, os, resource, socket, stat, subprocess, sys
from pathlib import Path
SPEC = None
def need(ok):
    if ok is not True: raise RuntimeError('REVIEW11_LAUNCHER_REFUSED')
def digest(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode('ascii')
def signature(m): return (m.st_dev,m.st_ino,m.st_mode,m.st_uid,m.st_gid,m.st_nlink,m.st_size,m.st_mtime_ns,m.st_ctime_ns)
def secure_directory(path):
    for p in reversed((path,*path.parents)):
        m=p.lstat()
        need(stat.S_ISDIR(m.st_mode) and m.st_uid==0 and not m.st_mode & 0o022)
def read(path,limit,mode):
    secure_directory(path.parent)
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    with os.fdopen(fd,'rb') as stream:
        m=os.fstat(stream.fileno())
        need(stat.S_ISREG(m.st_mode) and m.st_uid==0 and m.st_gid==0 and m.st_nlink==1
             and stat.S_IMODE(m.st_mode)==mode and 0<=m.st_size<=limit)
        raw=stream.read(limit+1)
        need(len(raw)==m.st_size and signature(m)==signature(os.fstat(stream.fileno()))
             and signature(m)==signature(path.lstat()))
    return raw
def sync(path):
    fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC)
    try: os.fsync(fd)
    finally: os.close(fd)
def write(path,raw,mode):
    secure_directory(path.parent)
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:
        stream.write(raw);stream.flush();os.fsync(stream.fileno())
    sync(path.parent)
    need(read(path,len(raw),mode)==raw)
def command(args):
    result=subprocess.run(args,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=30)
    need(len(result.stdout)<=16384)
    return result.returncode,result.stdout
def unit_state(phase):
    fields='LoadState,ActiveState,SubState,Result,ExecMainStatus,MainPID,ControlPID'
    code,raw=command(['/usr/bin/systemctl','show',SPEC['units'][phase]+'.service','--no-pager','--property='+fields])
    pairs=[line.split('=',1) for line in raw.decode('ascii').splitlines()]
    need(all(len(row)==2 for row in pairs))
    value=dict(pairs)
    need(len(value)==len(pairs) and 'LoadState' in value and set(value)<=set(fields.split(',')))
    need(code in (0,4) and (value['LoadState']=='not-found' or set(value)==set(fields.split(','))))
    return code,value
def unit(phase,absent=False):
    code,value=unit_state(phase)
    if absent: need(code in (0,4) and value['LoadState']=='not-found')
    else:
        need(code==0 and value['LoadState']=='loaded' and value['ActiveState']=='active'
             and value['SubState']=='exited' and value['Result']=='success'
             and value['ExecMainStatus']=='0' and value['MainPID']==value['ControlPID']=='0')
    return value
def target():
    need(sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01')
    resource.setrlimit(resource.RLIMIT_CORE,(0,0));os.umask(0o077)
def claim_value(phase,launcher_sha):
    return {'phase':phase,'entrySha256':SPEC['run']['sha256'],'launcherSha256':launcher_sha,
            'toolCommit':SPEC['toolCommit'],'automaticRetry':False}
def verified_run(root):
    raw=read(root/'run.py',SPEC['run']['bytes'],0o400)
    need(len(raw)==SPEC['run']['bytes'] and digest(raw)==SPEC['run']['sha256'])
    return raw
def start(phase,run_raw,launcher_raw):
    target();need(phase in ('preflight','switch') and type(launcher_raw) is bytes)
    root=Path(SPEC['root']);secure_directory(root.parent)
    launcher_sha=digest(launcher_raw)
    if phase=='preflight':
        need(type(run_raw) is bytes and len(run_raw)==SPEC['run']['bytes'] and digest(run_raw)==SPEC['run']['sha256'])
        unit('preflight',True);unit('switch',True)
        os.mkdir(root,0o700);sync(root.parent)
        write(root/'run.py',run_raw,0o400);write(root/'launcher.py',launcher_raw,0o400)
    else:
        secure_directory(root)
        need(read(root/'launcher.py',len(launcher_raw),0o400)==launcher_raw)
        verified_run(root)
        expected={**claim_value('preflight',launcher_sha),'status':'controller-action-completed','returnCode':0}
        need(json.loads(read(root/'preflight-receipt.json',4096,0o400))==expected)
        unit('preflight');unit('switch',True)
    need(read(root/'launcher.py',len(launcher_raw),0o400)==launcher_raw)
    verified_run(root)
    write(root/(phase+'-claim.json'),canonical(claim_value(phase,launcher_sha)),0o400)
    write(root/(phase+'.log'),b'',0o600)
    args=['/usr/bin/systemd-run','--quiet','--no-block','--unit='+SPEC['units'][phase],
          '--property=Type=oneshot','--property=User=root','--property=UMask=0077',
          '--property=Restart=no','--property=RemainAfterExit=yes','--property=LimitCORE=0',
          '--property=KillMode=control-group','--property=TimeoutStartSec=90min',
          '--property=StandardOutput=append:'+str(root/(phase+'.log')),
          '--property=StandardError=append:'+str(root/(phase+'.log')),
          '/usr/bin/python3','-I','-B',str(root/'launcher.py'),'worker-'+phase,launcher_sha]
    code,_=command(args)
    need(code==0)
    return {'status':'controller-'+phase+'-launched','unit':SPEC['units'][phase]+'.service',
            'log':str(root/(phase+'.log')),'receipt':str(root/(phase+'-receipt.json')),
            'automaticRetry':False,'rolloutReady':False}
def status(launcher_raw):
    target();root=Path(SPEC['root']);secure_directory(root)
    need(read(root/'launcher.py',len(launcher_raw),0o400)==launcher_raw)
    result={'status':'controller-status-observed','automaticRetry':False,'rolloutReady':False,'actions':{}}
    for phase in ('preflight','switch'):
        _,state=unit_state(phase)
        item={'unit':SPEC['units'][phase]+'.service','state':state,'log':str(root/(phase+'.log'))}
        try: raw=read(root/(phase+'-receipt.json'),4096,0o400)
        except FileNotFoundError: raw=None
        if raw is not None:
            value=json.loads(raw)
            expected=claim_value(phase,digest(launcher_raw))
            need(set(value)==set(expected)|{'status','returnCode'}
                 and all(value[k]==v for k,v in expected.items())
                 and type(value['returnCode']) is int and value['returnCode'] in (0,1)
                 and value['status']==('controller-action-completed' if value['returnCode']==0 else 'controller-action-failed'))
            item['receipt']=value
        else: item['receipt']=None
        # Read only a bounded log tail. Print selected public status fields,
        # never arbitrary text/exception messages from an incomplete log line.
        try: log=read(root/(phase+'.log'),1024*1024,0o600)
        except FileNotFoundError: log=b''
        allowed={'creation-review11-controller-preflight-passed','creation-review11-controller-preflight-refused',
                 'creation-review11-runtime-switched-retention-enabled','refused-before-business-stop',
                 'recovery-required','candidate-release-failed-previous-runtime-restored',
                 'creation-review11-controller-stopped','controller-entry-refused','controller-launcher-refused'}
        phases={'initial','live-health','public-runtime','retention','tls','credentials','backup-dependencies',
                'live-process-scan','final-live-health','capture-identities','durable-intent','candidate-stage',
                'close-entry','stop-timer','stop-runtime','maintenance-takeover','fresh-scan',
                'encrypted-backup-and-restore','maintenance-release','candidate-select-start','retention-install',
                'open-candidate','runtime-ready-receipt','retention-enable','complete','recovery-fresh-scan',
                'recovery-select-start','recovery-open','recovery-close','recovery-stop',
                'recovery-containment-close','recovery-containment-stop'}
        recovery_statuses={'previous-runtime-restored','recovery-required','closed-stopped-recovery-required',
                           'containment-outcome-unknown'}
        def selected(value,allowed_status):
            result={'status':value['status']}
            if type(value.get('rolloutReady')) is bool:result['rolloutReady']=value['rolloutReady']
            for key in ('failedPhase','recoveryFailedPhase'):
                if value.get(key) in phases:result[key]=value[key]
            if value.get('code') in {'REVIEW11_CONTROLLER_REFUSED','REVIEW11_CONTROLLER_ENTRY_FAILED'}:
                result['code']=value['code']
            for key in ('writersCurrentlyStoppedVerified','oldRuntimeReopened','automaticRetry'):
                if key in value and (value[key] is None or type(value[key]) is bool):result[key]=value[key]
            return result
        tail=[]
        for line in log.splitlines()[-8:]:
            try: value=json.loads(line)
            except (ValueError,UnicodeError): continue
            if type(value) is dict and value.get('status') in allowed:
                summary=selected(value,allowed)
                recovery=value.get('recovery')
                if type(recovery) is dict and recovery.get('status') in recovery_statuses:
                    summary['recovery']=selected(recovery,recovery_statuses)
                    containment=recovery.get('containment')
                    if type(containment) is dict and containment.get('status') in recovery_statuses:
                        summary['recovery']['containment']=selected(containment,recovery_statuses)
                tail.append(summary)
        item['publicLogTail']=tail;result['actions'][phase]=item
    return result
def worker(phase,launcher_sha):
    target();need(phase in ('preflight','switch') and len(launcher_sha)==64)
    root=Path(SPEC['root'])
    need(digest(read(root/'launcher.py',256*1024,0o400))==launcher_sha)
    claim=claim_value(phase,launcher_sha)
    need(json.loads(read(root/(phase+'-claim.json'),4096,0o400))==claim)
    # Consume a second durable dispatch claim before loading any controller code.
    write(root/(phase+'-entry-claim.json'),canonical(claim),0o400)
    raw=verified_run(root)
    sys.argv=[str(root/'run.py'),phase+'-review11']
    result=1
    try:
        exec(compile(raw,str(root/'run.py'),'exec'),{'__name__':'__main__','__file__':str(root/'run.py')})
    except SystemExit as error:
        result=0 if type(error.code) is int and error.code==0 else 1
    except BaseException:
        print(json.dumps({'status':'controller-entry-refused','automaticRetry':False,'rolloutReady':False}))
    receipt={**claim,'status':'controller-action-completed' if result==0 else 'controller-action-failed','returnCode':result}
    write(root/(phase+'-receipt.json'),canonical(receipt),0o400)
    return result
if __name__=='__main__':
    try:
        need(len(sys.argv)==3 and sys.argv[1] in ('worker-preflight','worker-switch'))
        result=worker(sys.argv[1].removeprefix('worker-'),sys.argv[2])
    except BaseException:
        print(json.dumps({'status':'controller-launcher-refused','automaticRetry':False,'rolloutReady':False}));result=1
    raise SystemExit(result)
'''


BOOTSTRAP = r'''import base64,gzip,hashlib,io,json,os,stat
def need(ok):
    if ok is not True: raise SystemExit('REVIEW11_UPLOAD_REFUSED')
def sig(m):return (m.st_dev,m.st_ino,m.st_mode,m.st_uid,m.st_gid,m.st_nlink,m.st_size,m.st_mtime_ns,m.st_ctime_ns)
def read(path,pin,root=False):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    with os.fdopen(fd,'rb') as f:
        m=os.fstat(f.fileno())
        need(stat.S_ISREG(m.st_mode) and m.st_nlink==1 and m.st_size==pin['bytes'])
        if root:need(m.st_uid==m.st_gid==0 and stat.S_IMODE(m.st_mode)==0o400)
        raw=f.read(pin['bytes']+1)
        need(sig(m)==sig(os.fstat(f.fileno())) and sig(m)==sig(os.stat(path,follow_symlinks=False)))
    need(len(raw)==pin['bytes'] and hashlib.sha256(raw).hexdigest()==pin['sha256'])
    return raw
'''


def shell_command(body, label):
    wrapped = ('import json,sys\ndef execute():\n' + ''.join('    ' + line + '\n' for line in body.splitlines())
        + "try:\n    execute()\nexcept BaseException:\n"
        + "    print(json.dumps({'status':'controller-launch-command-refused','code':'REVIEW11_LAUNCH_COMMAND_FAILED',"
        + "'automaticRetry':False,'rolloutReady':False}))\n    raise SystemExit(1)\n")
    compile(wrapped, 'review11-bootstrap', 'exec')
    return ("sudo -n /usr/bin/python3 -I -B - <<'" + label + "'\n" + wrapped + label + '\n').encode('ascii')


def commands(package, run, launcher, spec, unpacked_bytes):
    first = BOOTSTRAP + 'packed=read(' + repr('/home/ecs-user/' + FILENAME) + ',' + repr(pin(package)) + ')\n'
    first += (f'with gzip.GzipFile(fileobj=io.BytesIO(packed)) as f:raw=f.read({unpacked_bytes + 1})\n'
        f'need(len(raw)=={unpacked_bytes})\n'
        "p=json.loads(raw);need(type(p) is dict and set(p)=={'format','run.py','launcher.py'} and p['format']=='ido-review11-upload-v1')\n"
        "parts={name:base64.b64decode(p[name],validate=True) for name in ('run.py','launcher.py')}\n")
    for name, raw in (('run.py', run), ('launcher.py', launcher)):
        first += f"need(len(parts[{name!r}])=={len(raw)} and hashlib.sha256(parts[{name!r}]).hexdigest()=={sha(raw)!r})\n"
    first += ("ns={'__name__':'verified_review11_launcher'}\nexec(compile(parts['launcher.py'],'verified-launcher','exec'),ns)\n"
        "print(json.dumps(ns['start']('preflight',parts['run.py'],parts['launcher.py']),sort_keys=True))\n")
    second = BOOTSTRAP + 'raw=read(' + repr(spec['root'] + '/launcher.py') + ',' + repr(pin(launcher)) + ',True)\n'
    second += ("ns={'__name__':'verified_review11_launcher'}\nexec(compile(raw,'verified-launcher','exec'),ns)\n"
        "print(json.dumps(ns['start']('switch',None,raw),sort_keys=True))\n")
    status = BOOTSTRAP + 'raw=read(' + repr(spec['root'] + '/launcher.py') + ',' + repr(pin(launcher)) + ',True)\n'
    status += ("ns={'__name__':'verified_review11_launcher'}\nexec(compile(raw,'verified-launcher','exec'),ns)\n"
        "print(json.dumps(ns['status'](raw),sort_keys=True))\n")
    return {'01-preflight.txt': shell_command(first, 'IDO_REVIEW11_PREFLIGHT'),
            '02-switch.txt': shell_command(second, 'IDO_REVIEW11_SWITCH'),
            '03-status.txt': shell_command(status, 'IDO_REVIEW11_STATUS')}


def assemble(tool, reader):
    require(type(tool) is str and re.fullmatch('[a-f0-9]{40}', tool) is not None)
    template = reader(tool, HERE + 'run-controller-template.py')
    require(literal(template, 'NAMES') == MODULES)
    files = {}
    def add(name, commit, path, raw=None, suffix=''):
        value = reader(commit, path) if raw is None else raw
        require(type(value) is bytes and 0 < len(value) <= FILE_LIMIT and name not in files)
        compile(value, 'public-source-' + name, 'exec')
        files[name] = {**pin(value), 'data': base64.b64encode(value).decode('ascii'), 'source': commit + ':' + path + suffix}
        return value
    for name in MODULES.values():
        value = add(name, tool, V4_PATH if name == 'process-observation-v4.py' else HERE + name)
        if name == 'process-observation-v4.py': require(len(value) == 378913 and sha(value) == V4_SHA)
    require(sha(add('derive-runtime.py', tool, HERE + 'derive-runtime.py')) == DERIVE_SHA)
    common = common_from_archive(reader(tool, OLD_ARCHIVE))
    add('deployment-common.py', tool, OLD_ARCHIVE, common, '#BUNDLE/deployment-common.py')
    for name in LIBRARIES:
        add('library/' + name, HISTORICAL, 'ops/' + name)
    pack = {'format': 'ido-review11-live-controller-v1', 'toolCommit': tool, 'files': files,
            'libraryNames': sorted('library/' + n for n in LIBRARIES)}
    run = seal(template, pack)
    spec = {'toolCommit': tool, 'run': pin(run),
            'root': PRIVATE + '/creation-review11-controller-20261022-' + tool[:12],
            'units': {phase: 'ido-review11-' + phase + '-' + tool[:12] for phase in ('preflight', 'switch')}}
    launcher = LAUNCHER.replace('SPEC = None\n', 'SPEC = ' + repr(spec) + '\n', 1).encode('ascii')
    require(literal(launcher, 'SPEC') == spec)
    compile(launcher, 'review11-authenticated-launcher', 'exec')
    archive = canonical({'format': 'ido-review11-upload-v1', 'run.py': base64.b64encode(run).decode('ascii'),
                         'launcher.py': base64.b64encode(launcher).decode('ascii')})
    require(len(archive) <= PACKAGE_LIMIT)
    compressed = bytearray(gzip.compress(archive, mtime=0)); compressed[9] = 255; package = bytes(compressed)
    output = {FILENAME: package, **commands(package, run, launcher, spec, len(archive))}
    manifest = {'format': 'ido-review11-live-controller-delivery-v1', 'toolCommit': tool,
                'sourceCommit': SOURCE, 'historicalLibraryCommit': HISTORICAL,
                'entry': pin(run), 'launcher': pin(launcher), 'launcherRoot': spec['root'],
                'units': spec['units'], 'uncompressedPackageBytes': len(archive),
                'template': {'source': tool + ':' + HERE + 'run-controller-template.py', **pin(template)},
                'sources': {k: {field: row[field] for field in ('bytes','sha256','source')} for k,row in files.items()},
                'outputs': {name: pin(raw) for name,raw in output.items()},
                'serverExecuted': False, 'rolloutReady': False, 'automaticRetry': False}
    output['manifest.json'] = canonical(manifest) + b'\n'
    output['README.md'] = (
        '# 第11轮：一次检查、一次切换\n\n'
        '只上传本目录唯一的 .gz 文件到 /home/ecs-user。完整复制 01-preflight.txt 到服务器 Bash。'
        '它先核对上传文件，封存执行程序，再启动后台检查。输出 launched 只表示任务已启动。\n\n'
        '完整复制 03-status.txt 可反复查看进度，它只读取状态、回执和筛选后的日志末尾。'
        '检查任务结束并通过后，完整复制 02-switch.txt。'
        '切换会重新检查，然后暂停写入、备份并试恢复、切换服务和接手日常清理。'
        '这两个动作各只能启动一次；遇到失败或连接中断先查看记录，不要改名或删除记录重跑。\n\n'
        '切换和日常维护使用 root 封存的代码，不依赖再次上传。日常维护入口是同一 run.py 的逐字副本。'
        '本地生成包不代表服务器已经执行，也不代表产品验收完成。\n'
    ).encode('utf-8')
    output['.gitattributes'] = b'* -text\n'
    return output, manifest, pack


def git_reader(repo):
    def read(commit, path):
        require(re.fullmatch('[a-f0-9]{40}', commit) is not None and type(path) is str
                and not path.startswith('/') and '..' not in path.split('/') and '\\' not in path)
        result = subprocess.run(['git', 'show', commit + ':' + path], cwd=repo,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
        require(result.returncode == 0 and 0 < len(result.stdout) <= FILE_LIMIT)
        return result.stdout
    return read


def export(repo, tool, output):
    reader = git_reader(repo)
    require(reader(tool, HERE + Path(__file__).name) == Path(__file__).read_bytes())
    files, manifest, _ = assemble(tool, reader)
    output = Path(output).absolute()
    require(all(not p.is_symlink() for p in (output, *output.parents)) and not output.exists())
    output.mkdir(parents=True)
    for name, raw in files.items():
        with (output / name).open('xb') as stream:
            stream.write(raw); stream.flush(); os.fsync(stream.fileno())
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument('--commit', required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    try:
        result = export(args.repo, args.commit, args.output)
    except BaseException:
        print(json.dumps({'status':'controller-export-refused','rolloutReady':False}), file=sys.stderr)
        return 1
    print(json.dumps({'status':'controller-exported','toolCommit':result['toolCommit'],
                      'archive':result['outputs'][FILENAME],'serverExecuted':False,'rolloutReady':False}))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
