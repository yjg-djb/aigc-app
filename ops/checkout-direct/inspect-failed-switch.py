"""Read this checkout attempt's public supervisor reports; never executes a rollout."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess

ID = '34bcd68236c945dcaa6c181b1d505867'
UNIT = 'ido-mobile-candidate-v1.service'
JOB = 'ido-checkout-switch-7fe0f3335192.service'
OPERATION = Path('/var/lib/ido-ai-deployment-' + ID) / 'checkout-direct-switch-20261007-v1'
ENV = {'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C','LC_ALL':'C'}
PHASES = {'lock','recovery','notification','runtime-input','tls-input','public-release','startup','health',
          'stopping-notification','session-cleanup','material-cleanup','lock-close'}
ROLES = {'edge','identity','app-db','identity-db','api','agent'}


def read(path):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        first=os.fstat(fd)
        if not stat.S_ISREG(first.st_mode) or not 0<first.st_size<=262144:raise ValueError('DIAGNOSTIC_FILE_INVALID')
        with os.fdopen(fd,'rb',closefd=False) as stream:raw=stream.read(262145)
        signature=lambda v:(v.st_dev,v.st_ino,v.st_size,v.st_mtime_ns,v.st_ctime_ns)
        if len(raw)!=first.st_size or signature(first)!=signature(os.fstat(fd)) or signature(first)!=signature(path.lstat()):raise ValueError('DIAGNOSTIC_FILE_CHANGED')
        return raw
    finally:os.close(fd)


def run(args,limit=8388608):
    r=subprocess.run(args,capture_output=True,env=ENV,timeout=25)
    if r.returncode or len(r.stdout)>limit:raise ValueError('DIAGNOSTIC_COMMAND_FAILED')
    return r.stdout


def public_report(value):
    if type(value) is not dict or value.get('status') not in ('stopped','runner-failed'):return None
    out={k:v for k,v in value.items() if k in ('readyWasAnnounced','stopRequested','stopConfirmed','automaticInProcessRetry') and type(v) is bool}
    out['status']=value['status']
    out['errors']=[s for s in value.get('errors',[]) if type(s) is str and s in PHASES]
    if value.get('code')=='RUNNER_INVOCATION_FAILED':out['code']=value['code']
    supervisor=value.get('supervisorPublicReport')
    if type(supervisor) is dict:
        out['events']=[]
        for item in supervisor.get('events',[]):
            if type(item) is not dict:continue
            event={}
            if type(item.get('event')) is str and re.fullmatch('[a-z][a-z-]{0,50}',item['event']):event['event']=item['event']
            if item.get('role') in ROLES:event['role']=item['role']
            if type(item.get('code')) is str and re.fullmatch('(DOCKER|START|HEALTH|SUPERVISOR)_[A-Z_]{1,80}',item['code']):event['code']=item['code']
            for key in ('confirmed','volumeDeletionExecuted'):
                if type(item.get(key)) is bool:event[key]=item[key]
            for key in ('exitCode',):
                if type(item.get(key)) is int:event[key]=item[key]
            if event:out['events'].append(event)
        out['events']=out['events'][-35:]
    return out


def main():
    if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise ValueError('DIAGNOSTIC_WRONG_HOST')
    intent=json.loads(read(OPERATION/'intent.json'))
    if intent.get('scope',{}).get('operation')!='checkout-direct-switch-20261007-v1':raise ValueError('DIAGNOSTIC_ATTEMPT_MISMATCH')
    start=intent['started']['wall']
    if type(start) not in (int,float) or not 0<start<4102444800:raise ValueError('DIAGNOSTIC_TIME_INVALID')
    print(json.dumps(dict(section='scope',readOnly=True,sinceUtc=datetime.datetime.fromtimestamp(start,datetime.timezone.utc).isoformat())),flush=True)
    raw=run(['/usr/bin/journalctl','--unit='+UNIT,'--since=@'+str(int(start)-5),'--no-pager','--output=json','--lines=500'])
    reports=[]
    for line in raw.splitlines():
        try:
            row=json.loads(line)
            value=json.loads(row.get('MESSAGE',''))
        except (ValueError,TypeError):continue
        value=public_report(value)
        if value is not None:
            stamp=row.get('__REALTIME_TIMESTAMP')
            if type(stamp) is str and re.fullmatch('[0-9]{1,20}',stamp):value['timestampMicros']=stamp
            reports.append(value)
    print(json.dumps(dict(section='startupReports',reports=reports[-6:],reportsFound=len(reports))),flush=True)
    raw=run(['/usr/bin/systemctl','show',UNIT,'ido-mobile-candidate-v1-recovery.service',JOB,'--no-pager',
        '--property=Id,ActiveState,SubState,Result,ExecMainStatus,MainPID'],65536)
    print(json.dumps(dict(section='services',output=raw.decode('utf-8'))),flush=True)
    state_raw=read(Path('/var/lib/ido-mobile-candidate-v1/state.json'));state=json.loads(state_raw)
    print(json.dumps(dict(section='owner',stateSha256=hashlib.sha256(state_raw).hexdigest(),
        state={k:state.get(k) for k in ('status','revision','runtimeTemplateSha256')},
        pendingPresent=state.get('pending') is not None,
        resources={k:len(state.get('resources',{}).get(k,{})) for k in ('container','network','volume')})),flush=True)
    proof={}
    for name in ('stop-claim','new-selected','after-start-claim','failure','old-selected','before-start-claim','recovered-old','complete','recovery-required'):
        try:proof[name]=hashlib.sha256(read(OPERATION/(name+'.json'))).hexdigest()
        except FileNotFoundError:proof[name]='missing'
    print(json.dumps(dict(section='attemptRecords',sha256=proof)),flush=True)


if __name__=='__main__':
    try:main()
    except Exception as error:
        code=str(error)
        if not re.fullmatch('DIAGNOSTIC_[A-Z_]{1,80}',code):code='DIAGNOSTIC_READ_FAILED'
        print(json.dumps(dict(status='diagnostic-failed',code=code,readOnly=True)))
        raise SystemExit(1)
