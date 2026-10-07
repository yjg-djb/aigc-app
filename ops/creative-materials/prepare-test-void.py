"""Export the current user-authorized single test void and resume handoff from Git."""
import base64,gzip,hashlib,json,re,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]

def export(commit,destination):
    if not re.fullmatch('[a-f0-9]{40}',commit):raise ValueError('FULL_COMMIT_REQUIRED')
    files={name:subprocess.check_output(['git','show',commit+':ops/creative-materials/'+name],cwd=ROOT) for name in ('diagnose.py','cancel-test-payment.py')}
    content=json.dumps({n:base64.b64encode(b).decode() for n,b in files.items()},sort_keys=True,separators=(',',':')).encode()
    encoded=base64.b85encode(gzip.compress(content,mtime=0)).decode()
    digest=hashlib.sha256(content).hexdigest()
    unit='ido-materials-resume-'+commit[:12]
    folder='/var/tmp/'+unit
    program="""import base64,gzip,hashlib,json,os,re,socket,subprocess,types
from pathlib import Path
BUNDLE=__BUNDLE__
DIGEST=__DIGEST__
UNIT=__UNIT__
FOLDER=__FOLDER__
def require(value,code):
    if value is not True:raise ValueError(code)
def run():
    require(os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','TEST_VOID_WRONG_HOST')
    os.umask(0o077)
    folder=Path(FOLDER)
    require(not folder.exists() and not folder.is_symlink(),'RESUME_ALREADY_CREATED_INSPECT_ONLY')
    raw=gzip.decompress(base64.b85decode(BUNDLE))
    require(hashlib.sha256(raw).hexdigest()==DIGEST,'TEST_VOID_BUNDLE_CHANGED')
    files=json.loads(raw);require(set(files)=={'diagnose.py','cancel-test-payment.py'},'TEST_VOID_BUNDLE_INVALID')
    modules={}
    for name,value in files.items():
        m=types.ModuleType('sealed_'+name.replace('.','_'));m.__file__='/sealed-materials/'+name
        exec(compile(base64.b64decode(value),m.__file__,'exec'),m.__dict__);modules[name]=m
    D=modules['diagnose.py'];T=modules['cancel-test-payment.py']
    state=subprocess.run(['/usr/bin/systemctl','show',D.JOB,'--property=ActiveState','--value'],capture_output=True,text=True,timeout=15,check=True)
    require(state.stdout.strip() in ('failed','inactive'),'ORIGINAL_SWITCH_STILL_ACTIVE')
    def action(host,S,M):
        precheck=D.inspect_payments(host,S,M)
        print(json.dumps(precheck,sort_keys=True),flush=True)
        if precheck['status']!='materials-pending-payment-readonly':return precheck
        return T.run(host,S,M)
    result=D.main(action)
    require(result.get('status')=='user-confirmed-test-payment-voided','TEST_VOID_NOT_CONFIRMED_NO_RESUME')
    # The original immutable controller repeats its full binding, backup and migration checks.
    D.read_controller()
    folder.mkdir(mode=0o700)
    log=folder/'progress.log'
    fd=os.open(log,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o600);os.close(fd)
    launched=subprocess.run(['/usr/bin/systemd-run','--unit='+UNIT,'--property=Type=exec','--property=Restart=no',
        '--property=StandardInput=null','--property=StandardOutput=append:'+str(log),'--property=StandardError=append:'+str(log),
        '/usr/bin/python3','-I','-B','-u',str(D.SCRIPT),'switch-materials-service'],capture_output=True,text=True,timeout=20)
    require(launched.returncode==0,'RESUME_LAUNCH_UNCONFIRMED_INSPECT_ONLY')
    print(json.dumps(dict(status='materials-resume-background-launched',unit=UNIT,log=str(log),mobileBuilds=0)),flush=True)
try:run()
except Exception as error:
    value=str(error);code=value if re.fullmatch('[A-Z0-9_]{1,100}',value) else type(error).__name__
    print(json.dumps(dict(status='test-void-or-resume-stopped',code=code,automaticRetry=False)),flush=True)
    raise SystemExit(1) from None
"""
    for key,value in [('BUNDLE',encoded),('DIGEST',digest),('UNIT',unit),('FOLDER',folder)]:program=program.replace('__'+key+'__',repr(value))
    compile(program,'test-void-resume.py','exec')
    command='# 无需上传新文件。在 ido-staging-app-01 整段复制执行一次。\n# 按你已确认的范围关闭唯一残留测试支付并保存审计；成功后继续原素材服务启用。\n# 只接受已取消、未付款、已到期且无渠道事件/退款/活动查单的记录；不发起支付、不构建 APP。\n'
    command+="sudo -n python3 -I -B - <<'IDO_TEST_VOID_RESUME'\n"+program+'IDO_TEST_VOID_RESUME\n'
    destination.mkdir(parents=True,exist_ok=True)
    name='06处理测试支付并继续启用.txt';(destination/name).write_text(command,encoding='utf-8',newline='\n')
    observe='sudo -n systemctl show '+unit+'.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
    observe+='sudo -n tail -n 20 '+folder+'/progress.log\n'
    (destination/'07查看继续启用结果.txt').write_text(observe,encoding='utf-8',newline='\n')
    receipt=dict(sourceCommit=commit,controllerSha256='05af753d71d5df5167148eef8d630c35b35e82c591e39cea723c9e75bb94ebe1',
        unit=unit,files={name:hashlib.sha256(command.encode()).hexdigest(),'07查看继续启用结果.txt':hashlib.sha256(observe.encode()).hexdigest()},
        sourceFiles={n:hashlib.sha256(b).hexdigest() for n,b in files.items()},paymentProviderCalls=0,mobileBuilds=0)
    (destination/'test-payment-handoff.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8',newline='\n')
    print(json.dumps(receipt))
if __name__=='__main__':export(sys.argv[1],Path(sys.argv[2]))
