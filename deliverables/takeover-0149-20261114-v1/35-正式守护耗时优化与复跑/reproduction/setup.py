import json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
def git(*a):return subprocess.check_output(['git','-C',str(R),*a])
assert git('rev-parse','HEAD').decode().strip()=='5cdf75d526aae3fe92600e9df80a30863da81e2a'
assert not git('diff','--cached','--name-only')
prior=(P.parent/'0149-formal-owner-20261116-v1/original-status.bin').read_bytes()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(prior.split(b'\0'))
git('branch','codex/0149-guardian-timing-20261117-v1','HEAD')
H=P/'before';H.mkdir()
C=P.parent/'0149-bounded-inspection-20261117-v1/candidate/bundle'
subprocess.run([sys.executable,'-X','utf8','-B',str(O/'build_formal_activation_rehearsal.py'),'--artifacts',str(H),'--bundle',str(C),'--manifest-sha256','965f075e834d05341e21a5450023bae182ffe9419b7382bc5bc3e5f7b32b3ceb'],check=True)
f=H/'modules/formal_activation_fixture.py';s=f.read_text()
s=s.replace('import json,os,signal,types,uuid','import json,os,signal,time,types,uuid')
a="    c.verify=timings.wrap('context.verify',c.verify)"
b="""    c.verify=timings.wrap('context.verify',c.verify)
    c.install.verify=timings.wrap('context.install.verify',c.install.verify)
    c.newer.recheck=timings.wrap('runtime.recheck',c.newer.recheck)
    transition.verify=timings.wrap('transition.verify',transition.verify)
    c.journal.snapshot=timings.wrap('journal.snapshot',c.journal.snapshot)"""
assert s.count(a)==1;s=s.replace(a,b)
a="        config=guardian.configure()"
b="""        original_maintenance_poll=guardian.poll_maintenance
        next_snapshot=0.0;sequence=0
        def timed_poll():
            nonlocal next_snapshot,sequence
            try:return original_maintenance_poll()
            finally:
                now=time.monotonic()
                if now>=next_snapshot:
                    next_snapshot=now+60;sequence+=1
                    F.write(c.exchange_path/('formal-timings-%04d.json'%sequence),B.canonical(dict(scope='local-test-only',monotonic=now,timings=timings.snapshot(),argumentsRecorded=False)))
        guardian.poll_maintenance=timed_poll
        config=guardian.configure()"""
assert s.count(a)==1;s=s.replace(a,b);compile(s,str(f),'exec');f.write_text(s,encoding='utf8',newline='\n')
sys.path.insert(0,str(C));import execution_bundle as B
_,files=B.verify_bundle(C,'965f075e834d05341e21a5450023bae182ffe9419b7382bc5bc3e5f7b32b3ceb')
assert all((H/'modules'/n).read_bytes()==raw for n,raw in files.items())
manifest=json.loads((H/'activation-harness-sources.json').read_bytes())
manifest['helpers']['formal_activation_fixture.py']=B.pin(f.read_bytes());manifest['periodicTimingSnapshots']=True
(H/'activation-harness-sources.json').write_bytes(B.canonical(manifest))
print('Prepared periodic test-only timing; 80 production files unchanged.')
