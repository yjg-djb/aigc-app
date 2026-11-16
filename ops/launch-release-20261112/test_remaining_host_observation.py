"""Focused observation tests; real Linux metadata and a real local systemd read."""
import copy,hashlib,importlib.util,json,os,subprocess,sys,tempfile,time,unittest,uuid
from pathlib import Path
HERE=Path(__file__).absolute().parent
spec=importlib.util.spec_from_file_location('observer',HERE/'remaining_host_observation.py');O=importlib.util.module_from_spec(spec);spec.loader.exec_module(O)
SECRET='SYNTHETIC_DO_NOT_PRINT_81f40d'
class Model:
 def __init__(self):
  self.name='ido-alipay-signer.service';self.path='/srv/ido-signer/current/start.mjs';self.files={};self.states={};self.exec={};self.calls=[]
  for n in sorted(O.EXPECTED):
   self.states[n]=dict(Id=n,LoadState='loaded',ActiveState='active' if n==self.name else 'inactive',SubState='running' if n==self.name else 'dead',UnitFileState='disabled',FragmentPath='/etc/systemd/system/'+n,DropInPaths='',NeedDaemonReload='no',Job='',MainPID='0',ControlPID='0',ControlGroup='',InvocationID='',Type='simple',User='root',Group='',Restart='no',KillMode='control-group')
   self.files[self.states[n]['FragmentPath']]=b'[Service]\nEnvironment=SECRET='+SECRET.encode()+b'\nExecStart=/usr/bin/true\n'
   self.exec[n]={f:[] for f in O.EXEC}
  self.exec[self.name]['ExecStart']=[['/usr/bin/node',['/usr/bin/node',self.path,'--secret',SECRET],False,0,0,0,0,0,0,0]]
  self.files[self.path]=b'// '+SECRET.encode()+b'\n'
  self.files[O.HOOK]=b'reviewed hook fixture\n';self.hook=O.sha(self.files[O.HOOK])
 def add_history(self,indices=range(1,32)):
  added=[]
  for i in indices:
   for suffix in ('.service','.timer'):
    n='ido-creation-review'+str(i)+'-retention-'+O.ID+suffix
    if n in self.states:continue
    self.states[n]=dict(self.states[self.name],Id=n,ActiveState='inactive',SubState='dead',FragmentPath='/etc/systemd/system/'+n)
    self.files[self.states[n]['FragmentPath']]=b'[Service]\nExecStart=/usr/bin/python3 -I -B /srv/ido-old/maintenance.py prune\n'
    self.exec[n]={f:[] for f in O.EXEC};added.append(n)
  return added
 def read(self,path):
  raw=self.files[str(path)];return raw,dict(uid=0,gid=0,mode='0644',**O.pin(raw))
 def run(self,argv):
  self.calls.append(argv)
  if 'list-units' in argv or 'list-unit-files' in argv:return ('\n'.join(n+' disabled' for n in sorted(self.states))+'\n').encode()
  if 'show' in argv:
   n=argv[argv.index('show')+1];return ('\n'.join(k+'='+v for k,v in self.states[n].items())+'\n').encode()
  if 'LoadUnit' in argv:return O.canonical(dict(type='o',data=['/org/freedesktop/systemd1/unit/'+argv[-1].encode().hex()]))
  if 'get-property' in argv:
   n=bytes.fromhex(argv[5].split('/')[-1]).decode();return O.canonical(dict(type='a(sasbttttuii)',data=self.exec[n][argv[-1]]))
  raise AssertionError(argv)

class ObservationTests(unittest.TestCase):
 def setUp(self):self.m=Model();self.old=O.HOOK_SHA;O.HOOK_SHA=self.m.hook
 def tearDown(self):O.HOOK_SHA=self.old
 def collect(self):return O.collect(command=self.m.run,read=self.m.read)
 def test_01_complete_bounded_observation(self):
  value=self.collect();self.assertEqual(value['status'],'observed');self.assertTrue(value['snapshotStable']);self.assertEqual(len(value['units']),17);self.assertFalse(value['sourceAuthenticated']);self.assertFalse(value['deploymentReady'])
 def test_02_secrets_never_exported(self):
  value=self.collect();raw=O.canonical(value);self.assertNotIn(SECRET.encode(),raw);self.assertNotIn(b'--secret',raw);self.assertIn(b'"redacted":true',raw)
 def test_03_no_environment_or_mutation_command(self):
  self.collect();flat=[a for cmd in self.m.calls for a in cmd];self.assertTrue(all(a not in flat for a in ('start','stop','restart','reload','daemon-reload','Environment','EnvironmentFiles','GetAll')))
 def test_04_hook_mismatch(self):
  self.m.files[O.HOOK]+=b'changed';self.assertIn(dict(scope='api-renewal-hook',code='HOOK_SOURCE_MISMATCH'),self.collect()['blockers'])
 def test_05_not_found_not_authenticated(self):
  n=next(n for n in self.m.states if n.endswith('.timer'));self.m.states[n]['LoadState']='not-found';value=self.collect()['units'][n];self.assertFalse(value['sourceAuthenticated']);self.assertNotIn('unitFiles',value)
 def test_06_unknown_unit_path_refused(self):
  self.m.states[self.m.name]['FragmentPath']='/tmp/secret';v=self.collect();self.assertEqual(v['units'][self.m.name]['code'],'UNIT_FILE_PATH')
 def test_07_dropin_observed_without_values(self):
  path='/etc/systemd/system/'+self.m.name+'.d/90-local.conf';self.m.states[self.m.name]['DropInPaths']=path;self.m.files[path]=b'Environment='+SECRET.encode();self.assertIn(path,self.collect()['units'][self.m.name]['unitFiles'])
 def test_08_source_changed(self):
  read=self.m.read;calls={}
  def changed(p):
   raw,meta=read(p);calls[p]=calls.get(p,0)+1;return (raw+b'late',meta) if p==self.m.path and calls[p]>1 else (raw,meta)
  v=O.collect(command=self.m.run,read=changed);self.assertFalse(v['snapshotStable']);self.assertIn(dict(scope='source-recheck',code='SOURCE_CHANGED'),v['blockers'])
 def test_09_state_changed(self):
  run=self.m.run;calls=0
  def changed(args):
   nonlocal calls
   if 'show' in args and self.m.name in args:
    calls+=1
    if calls>1:self.m.states[self.m.name]['MainPID']='3'
   return run(args)
  v=O.collect(command=changed,read=self.m.read);self.assertFalse(v['snapshotStable'])
 def test_10_command_changed(self):
  run=self.m.run;calls=0
  def changed(args):
   nonlocal calls
   if 'LoadUnit' in args and args[-1]==self.m.name:
    calls+=1
    if calls>1:self.m.exec[self.m.name]['ExecStart'][0][1][-1]='changed-secret'
   return run(args)
  v=O.collect(command=changed,read=self.m.read);self.assertIn(dict(scope=self.m.name,code='UNIT_COMMAND_CHANGED'),v['blockers'])
 def test_11_inventory_changed(self):
  run=self.m.run;calls=0
  def changed(args):
   nonlocal calls
   raw=run(args)
   if 'list-unit-files' in args:
    calls+=1
    if calls>1:raw+=('ido-other-retention-'+O.ID+'.timer enabled\n').encode()
   return raw
  self.assertFalse(O.collect(command=changed,read=self.m.read)['snapshotStable'])
 def test_12_source_exception_redacted(self):
  read=self.m.read
  def fail(p):
   if p==self.m.path:raise OSError(SECRET)
   return read(p)
  value=O.collect(command=self.m.run,read=fail);self.assertNotIn(SECRET.encode(),O.canonical(value));self.assertEqual(value['units'][self.m.name]['commandSources'][self.m.path]['code'],'READ_REFUSED')
 def test_13_executable_inline_script_redacted(self):
  row=self.m.exec[self.m.name]['ExecStart'][0];row[0]='/usr/bin/python3';row[1]=['/usr/bin/python3','-c','print('+SECRET+')'];self.assertNotIn(SECRET.encode(),O.canonical(self.collect()))
 def test_14_source_paths_bounded(self):
  self.assertTrue(O.source_path('/srv/ido-signer/server/alipay-signing-server.ts'))
  for p in ('/srv/ido-a/../secret.py','/etc/secret.py','/srv/ido-a/key.pem','/proc/1/environ','/var/lib/ido-a/.env'):
   self.assertFalse(O.source_path(p))
 def test_15_extra_retention_discovered(self):
  self.assertTrue(O.relevant('ido-new-retention-'+O.ID+'.service'));self.assertFalse(O.relevant('unrelated.service'));self.assertTrue(O.relevant('snap.certbot.renew.service'))
 def test_16_duplicate_inventory_refused(self):
  with self.assertRaises(O.Refusal):O.inventory(lambda args:(self.m.name+' x\n'+self.m.name+' x\n').encode())
 def test_17_bus_shape_refused(self):
  run=self.m.run
  def bad(a):return O.canonical(dict(type='s',data=SECRET)) if 'get-property' in a else run(a)
  with self.assertRaises(O.Refusal):O.commands(self.m.name,bad)
 def test_18_command_budget(self):
  old=O.DEADLINE;O.DEADLINE=time.monotonic()-1
  try:
   with self.assertRaises(O.Refusal):O.run(['/usr/bin/true'])
  finally:O.DEADLINE=old
 def test_26_inventory_over_48_preserves_all_names(self):
  added=self.m.add_history();v=self.collect();self.assertEqual(v['discoveredUniqueUnits'],77);self.assertEqual(len(v['units']),17);self.assertEqual(set(v['additionalUnits']),set(added));self.assertEqual(v['additionalUnitCount'],60);self.assertTrue(v['snapshotStable']);self.assertLessEqual(len(O.canonical(v)),O.REPORT_LIMIT)
 def test_27_expected_union_over_48_does_not_abort(self):
  added=self.m.add_history(range(100,120));run=self.m.run
  def reduced(args):
   if 'list-unit-files' in args or 'list-units' in args:return ('\n'.join(n+' disabled' for n in added)+'\n').encode()
   return run(args)
  v=O.collect(command=reduced,read=self.m.read);self.assertEqual(v['discoveredUniqueUnits'],40);self.assertEqual(v['additionalUnitCount'],40);self.assertEqual(v['detailedUnitCount'],17)
 def test_28_additional_units_no_command_queries_or_false_authority(self):
  added=set(self.m.add_history());v=self.collect()
  self.assertFalse(any('LoadUnit' in c and c[-1] in added for c in self.m.calls))
  self.assertLessEqual(len(self.m.calls),700)
  self.assertTrue(all(r['commandsCollected'] is False and r['commandSourceAuthentication'] is False and r['sourceAuthenticated'] is False for r in v['additionalUnits'].values()))
  self.assertIn(dict(scope='additional-units',code='ADDITIONAL_UNITS_REQUIRE_REVIEW',count=60),v['blockers']);self.assertFalse(v['completeHostWriterClosure'])
 def test_29_discovery_100_limit_retained(self):
  names=['ido-history'+str(i)+'-retention-'+O.ID+'.service' for i in range(101)]
  with self.assertRaisesRegex(O.Refusal,'INVENTORY_LIMIT'):O.inventory(lambda args:('\n'.join(n+' disabled' for n in names)+'\n').encode())
 def test_30_additional_state_drift(self):
  n=self.m.add_history(range(100,101))[0];run=self.m.run;count=0
  def change(args):
   nonlocal count
   if 'show' in args and n in args:
    count+=1
    if count>1:self.m.states[n]['ActiveState']='active'
   return run(args)
  v=O.collect(command=change,read=self.m.read);self.assertFalse(v['snapshotStable']);self.assertFalse(v['additionalUnits'][n]['snapshotRechecked'])
 def test_31_additional_file_hashes_and_drift(self):
  n=self.m.add_history(range(100,101))[0];path=self.m.states[n]['FragmentPath'];read=self.m.read;count=0
  def change(p):
   nonlocal count
   raw,meta=read(p)
   if p==path:
    count+=1
    if count>1:raw+=b'changed'
   return raw,meta
  v=O.collect(command=self.m.run,read=change);self.assertIn(path,v['additionalUnits'][n]['unitFiles']);self.assertFalse(v['snapshotStable'])
 def test_32_oversized_report_retains_inventory_and_refuses_completeness(self):
  self.m.add_history();v=self.collect();v['units'][self.m.name]['largeFixture']='x'*O.REPORT_LIMIT
  raw=O.bounded_report(v);value=json.loads(raw);self.assertLessEqual(len(raw),O.REPORT_LIMIT);self.assertTrue(value['reportCompacted']);self.assertEqual(value['inventory'],v['inventory']);self.assertEqual(value['additionalUnitCount'],60);self.assertFalse(value['deploymentReady']);self.assertIn(dict(scope='report',code='OUTPUT_DETAILS_OMITTED'),value['blockers'])
 def test_33_normal_report_keeps_original_details(self):
  v=self.collect();self.assertEqual(O.bounded_report(v),O.canonical(v)+b'\n');self.assertNotIn('reportCompacted',json.loads(O.bounded_report(v)))
 def test_34_discovery_name_length_bounded(self):
  n='ido-'+'a'*256+'-retention-'+O.ID+'.service'
  with self.assertRaisesRegex(O.Refusal,'INVENTORY_UNIT_NAME'):O.inventory(lambda args:(n+' disabled\n').encode())

class FileTests(unittest.TestCase):
 def setUp(self):
  self.root=Path(tempfile.mkdtemp(prefix='ido-observation-',dir='/run'));self.root.chmod(0o700);self.path=self.root/'source.py';self.path.write_bytes(b'checked\n');self.path.chmod(0o600)
 def tearDown(self):
  for p in self.root.iterdir():
   if p.is_dir() and not p.is_symlink():
    for child in p.iterdir():child.unlink()
    p.rmdir()
   else:p.unlink()
  self.root.rmdir()
 def test_19_real_root_read(self):self.assertEqual(O.read_file(self.path)[0],b'checked\n')
 def test_20_writable_file_refused(self):
  self.path.chmod(0o620)
  with self.assertRaises(O.Refusal):O.read_file(self.path)
 def test_21_symlink_refused(self):
  p=self.root/'link.py';p.symlink_to(self.path)
  with self.assertRaises(OSError):O.read_file(p)
 def test_22_hardlink_refused(self):
  os.link(self.path,self.root/'hard.py')
  with self.assertRaises(O.Refusal):O.read_file(self.path)
 def test_23_writable_parent_refused(self):
  self.root.chmod(0o720)
  with self.assertRaises(O.Refusal):O.read_file(self.path)
 def test_24_symlink_parent_refused(self):
  p=self.root/'alias';p.symlink_to(self.root,target_is_directory=True)
  with self.assertRaises(OSError):O.read_file(p/'source.py')
 def test_25_oversize_refused(self):
  with self.path.open('wb') as f:f.truncate(O.LIMIT+1)
  with self.assertRaises(O.Refusal):O.read_file(self.path)

def real_manager_read():
 """One temporary stopped unit; never start/stop an existing service."""
 name='ido-observation-fixture-'+uuid.uuid4().hex+'.service';path=Path('/run/systemd/system')/name
 raw=b'[Unit]\nDescription=Read-only observation test\n[Service]\nType=oneshot\nEnvironment=SECRET='+SECRET.encode()+b'\nExecStart=/usr/bin/true\nExecStopPost=/usr/bin/false\n'
 assert not path.exists();path.write_bytes(raw);path.chmod(0o644);O.DEADLINE=time.monotonic()+90;O.COMMANDS=0
 try:
  O.run(['/usr/bin/systemctl','daemon-reload'])
  state=O.unit_state(name);cmd,sources=O.commands(name)
  assert state['LoadState']=='loaded' and state['ActiveState']=='inactive' and state['MainPID']=='0'
  assert cmd['ExecStart'][0]['ignoreFailure'] is False and cmd['ExecStopPost'] and not sources
  assert SECRET.encode() not in O.canonical(dict(state=state,commands=cmd))
  inv=O.inventory();assert name not in set().union(*map(set,inv.values()))
  return dict(passed=True,realSystemd=True,serviceStarted=False,environmentValuesExported=False)
 finally:
  assert path.read_bytes()==raw;path.unlink();O.run(['/usr/bin/systemctl','daemon-reload'])
  assert O.unit_state(name)['LoadState']=='not-found'

if __name__=='__main__':
 assert sys.platform=='linux' and os.geteuid()==0
 result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__]))
 if not result.wasSuccessful():raise SystemExit(1)
 manager=real_manager_read()
 print(json.dumps(dict(status='passed',unitTests=result.testsRun,skipped=len(result.skipped),manager=manager,productionHostActions=0)))
