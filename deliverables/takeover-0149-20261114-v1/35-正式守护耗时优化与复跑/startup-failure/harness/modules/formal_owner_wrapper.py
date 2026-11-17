"""Explicit fixture boundary around unchanged formal owner entry.

Seeds synthetic catalog before maintenance; maps Docker transport; supplies local
provider contracts. Stops the test after root business acceptance, never claims
formal activation, worker restoration, runtime handoff or complete rehearsal.
"""
import importlib.util,json,os,re,sys,time,traceback
from pathlib import Path

def load(name,path):
 s=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m

entry=Path(sys.argv[2]).parent
E=load('formal_entry',entry/'staged_service_entry.py');original_load=E.load
def selected(name,path):
 m=original_load(name,path)
 if name=='selected_maintenance':
  original=m.prepare
  def prepare(package,client,inputs,plan):
   n=original(package,client,inputs,plan)
   helper=entry.parent/'fixture-inputs';config=json.loads((helper/'config.json').read_bytes())
   R=load('formal_fixture_real_services',helper/'test_real_services.py')
   helpers={};engines=[]
   engine_from=n.C.engine_from_sources
   def engine(owner,sources,pins):
    v=engine_from(owner,sources,pins);v.DOCKER=config['dockerTransport'];engines.append(v);return v
   n.C.engine_from_sources=engine
   def boundary(continuation,owner,engine,result):
    # This is a deliberately finite business-chain test, not fake activation.
    assert owner.phase.value['phase']=='services-ready'
    assert result['daily30Published'] is False and result['admissionOpened'] is False
   release=config['fixtureRelease']
   n.F.endpoint=lambda operation: Path(release['endpoint'])
   n.F.A.MAIN=release['ownerUnit'];n.F.A.SERVICE_USER=release['user']
   class Wrapped:
    def __call__(self,owner):
     seedengine=engine(owner,{s:package.sources[s] for s in ('daily-engine.py','backup-engine.py')},
       {s:package.sources and E.sha(package.sources[s]) for s in ('daily-engine.py','backup-engine.py')})
     # Same explicit data/role fixture as the established real-backup test.
     # The identity database is otherwise empty before first Keycloak startup.
     for role in ('app-db','identity-db'):
      env=owner.plan['compose']['services'][role]['environment']
      setup="CREATE ROLE fixture_backup_reader NOLOGIN; CREATE TABLE public.fixture_rows(id int primary key, value text); INSERT INTO public.fixture_rows VALUES(1,'one'),(2,'two'); CREATE SCHEMA fixture_extra; CREATE TABLE fixture_extra.audit(id int); INSERT INTO fixture_extra.audit VALUES(3); GRANT SELECT ON public.fixture_rows TO fixture_backup_reader;"
      owner.D.bounded_command(['container','exec',owner.report()['databaseIds'][role],'psql','-X','-v','ON_ERROR_STOP=1','-U',env['POSTGRES_USER'],'-d',env['POSTGRES_DB'],'-c',setup])
     R.seed(owner,seedengine,config,helpers)
     actor=release['actor'];assert str(__import__('uuid').UUID(actor))==actor
     env=owner.plan['compose']['services']['app-db']['environment']
     sql=("INSERT INTO profiles(id,identity_issuer,identity_subject,display_name,account_domain) VALUES ('"+actor+"','https://synthetic.invalid','"+actor+"','Formal activation fixture','platform');"
       "INSERT INTO management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) VALUES ('"+actor+"','platform','https://synthetic.invalid','"+actor+"','Formal activation fixture');"
       "INSERT INTO platform_admin_role_assignments(user_id,role,status,assigned_by,reason) VALUES ('"+actor+"','super_admin','active','"+actor+"','Isolated activation fixture');")
     owner.D.bounded_command(['container','exec',owner.report()['databaseIds']['app-db'],'psql','-X','-v','ON_ERROR_STOP=1','-U',env['POSTGRES_USER'],'-d',env['POSTGRES_DB'],'-c',sql])
     start=owner._start_service
     def service(role,*args):
      start(role,*args)
      if role=='edge':
       name='ido-staged-test-'+config['executionId']+'-provider';helpers[name]=(R.LABEL,config['executionId'])
       owner.D.bounded_command(['run','-d','--pull=never','--name',name,'--label',R.LABEL+'='+config['executionId'],
        '--network','container:'+owner.phase.value['containers']['edge']['id'],'--read-only','--user','1000:1000',
        '--cap-drop','ALL','--cap-add','NET_BIND_SERVICE','--security-opt','no-new-privileges','--memory','192m','--pids-limit','64',
        '--mount','type=bind,src='+config['external']['paths']['external']+',dst=/external','--entrypoint','node',R.API,'/external/provider.mjs'])
       for _ in range(50):
        if b'ISOLATED_PROVIDER_READY' in owner.D.bounded_command(['logs',name]):break
        time.sleep(.1)
       else:raise ValueError('FIXTURE_PROVIDER_NOT_READY')
     owner._start_service=service
     try:n(owner)
     except Exception as error:
      value=dict(errorType=type(error).__name__,code=str(error) if re.fullmatch('[A-Z0-9_]{1,160}',str(error)) else type(error).__name__,
       frames=[dict(file=Path(x.filename).name,line=x.lineno) for x in traceback.extract_tb(error.__traceback__)])
      raw=E.canonical(value);p=Path(config['stateDirectory'])/'formal-fixture-error.json'
      fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o400)
      with os.fdopen(fd,'wb') as stream:stream.write(raw)
      raise
    def runtime_guard(self,state):return n.runtime_guard(state)
    def close(self):
     n.close()
     if engines:
      v=engines[0]
      for name,(label,value) in helpers.items():
       ids=v.command(v.DOCKER+['container','ls','-aq','--filter','name=^/'+name+'$'],timeout=15).strip()
       if ids:
        row=json.loads(v.command(v.DOCKER+['inspect',ids.decode()],timeout=15))[0]
        assert row['Name']=='/'+name and row['Config']['Labels'][label]==value
        v.command(v.DOCKER+['rm','-f',row['Id']],timeout=30)
   return Wrapped()
  m.prepare=prepare
 return m
E.load=selected
try:raise SystemExit(E.main())
except Exception as error:
 import traceback
 print(json.dumps(dict(status='formal-owner-fixture-failed',errorType=type(error).__name__,code=str(error)[:200],
  frames=[dict(file=Path(x.filename).name,line=x.lineno) for x in traceback.extract_tb(error.__traceback__)])),flush=True)
 raise SystemExit(1)
