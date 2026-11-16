import copy,itertools,json,unittest,types
from unittest.mock import patch
import signer_boundary_observation as S

def inspect_fixture():
 return [dict(Name='/ido-signer-fixture',Id='1'*64,Image='sha256:'+'2'*64,Config=dict(Env=['SECRET_KEY=DO_NOT_RETURN_VALUE'],Cmd=['node','/app/start.js','DO_NOT_RETURN_ARGUMENT'],Entrypoint=[],User='runtime-user',Labels={'secret':'DO_NOT_RETURN_LABEL'}),HostConfig=dict(Privileged=False,ReadonlyRootfs=True,NetworkMode='none',PidMode='',IpcMode='private',CapAdd=[],CapDrop=['ALL'],SecurityOpt=['no-new-privileges'],RestartPolicy={'Name':'no','MaximumRetryCount':0},AutoRemove=False,DeviceRequests=[],Devices=[]),State={'Running':True,'Status':'running','Pid':123},RestartCount=0,Mounts=[dict(Type='bind',Source='/etc/ido-signer/key.pem',Destination='/key.pem',RW=False,Propagation='rprivate')])]

class Tests(unittest.TestCase):
 def test_ast_literals_redacted(self):
  text='import os\nTOKEN="DO_NOT_RETURN_LITERAL"\nKEY=b"DO_NOT_RETURN_BYTES"\nPIN=98765432109876543210987654321\n'
  result=S.source_structure(text.encode());out=json.dumps(result)
  for value in ('DO_NOT_RETURN_LITERAL','DO_NOT_RETURN_BYTES','98765432109876543210987654321'):self.assertNotIn(value,out)
  self.assertFalse(result['sourceExecuted']);self.assertIn('Import',result['redactedAst'])
 def test_source_body_never_executed(self):
  value=S.source_structure(b'raise RuntimeError("MUST_NOT_RUN")\n');self.assertFalse(value['sourceExecuted'])
 def test_large_source_rejected(self):
  with self.assertRaisesRegex(ValueError,'PRESTART_SIZE'):S.source_structure(b'#'*65537)
 def test_inspection_redacts_values(self):
  v=S.container_projection(inspect_fixture(),'ido-signer-fixture');text=json.dumps(v)
  for s in ('DO_NOT_RETURN_VALUE','DO_NOT_RETURN_ARGUMENT','DO_NOT_RETURN_LABEL'):self.assertNotIn(s,text)
  self.assertEqual(v['environmentNames'],['SECRET_KEY']);self.assertFalse(v['contentsAuthenticated'])
 def test_container_name_changed(self):
  with self.assertRaisesRegex(ValueError,'CONTAINER_ID'):S.container_projection(inspect_fixture(),'wrong')
 def test_private_key_not_opened(self):
  with patch('builtins.open',side_effect=AssertionError('NO_OPEN')):v=S.container_projection(inspect_fixture(),'ido-signer-fixture')
  self.assertEqual(v['mounts'][0]['Destination'],'/key.pem')
 def test_privileged_not_hidden(self):
  v=inspect_fixture();v[0]['HostConfig']['Privileged']=True
  self.assertTrue(S.container_projection(v,'ido-signer-fixture')['isolation']['Privileged'])
 def test_writable_mount_not_hidden(self):
  v=inspect_fixture();v[0]['Mounts'][0]['RW']=True
  self.assertTrue(S.container_projection(v,'ido-signer-fixture')['mounts'][0]['RW'])
 def test_security_option_redacted(self):
  v=inspect_fixture();v[0]['HostConfig']['SecurityOpt']=['DO_NOT_RETURN_SECURITY']
  self.assertNotIn('DO_NOT_RETURN_SECURITY',json.dumps(S.container_projection(v,'ido-signer-fixture')))
 def test_bad_path_refused(self):
  v=inspect_fixture();v[0]['Mounts'][0]['Source']='/etc/../secret'
  with self.assertRaisesRegex(ValueError,'MOUNT_PATH'):S.container_projection(v,'ido-signer-fixture')
 def test_changed_unit_refused(self):
  with self.assertRaisesRegex(ValueError,'UNIT_CHANGED'):S.unit_commands(b'x'*725)
 def synthetic_unit(self,change=None):
  text='[Service]\nExecStart=/usr/bin/docker start -a ido-signer-fixture\nExecStartPre=/usr/bin/python3 -I -B /etc/ido-signer/prestart.py\nExecStop=/usr/bin/docker stop -t 15 ido-signer-fixture\n'
  if change:text=change(text)
  raw=(text+'#'+'x'*(724-len(text))).encode();self.assertEqual(len(raw),725);return raw
 def test_exact_supported_command_shape(self):
  raw=self.synthetic_unit()
  with patch.object(S,'UNIT_SHA',S.sha(raw)):cmds,name,path=S.unit_commands(raw)
  self.assertEqual(name,'ido-signer-fixture');self.assertEqual(path,'/etc/ido-signer/prestart.py')
 def test_shell_prestart_refused(self):
  raw=self.synthetic_unit(lambda s:s.replace('/usr/bin/python3 -I -B','/bin/bash -c'))
  with patch.object(S,'UNIT_SHA',S.sha(raw)),self.assertRaisesRegex(ValueError,'PRESTART_GRAMMAR'):S.unit_commands(raw)
 def test_stop_different_container_refused(self):
  raw=self.synthetic_unit(lambda s:s.replace('stop -t 15 ido-signer-fixture','stop -t 15 other-container'))
  with patch.object(S,'UNIT_SHA',S.sha(raw)),self.assertRaisesRegex(ValueError,'STOP_GRAMMAR'):S.unit_commands(raw)
 def collect_fixture(self,drift=None):
  raw=self.synthetic_unit();files={S.UNIT:raw,'/etc/ido-signer/prestart.py':b'import os\nx="PRIVATE_SENTINEL"\n'}
  files.update({p:b'[Unit]\nDescription=Test\n' for p in S.CERTBOT});calls=[];reads=[];count=0
  live={k:([dict(configurationSha256=S.PINNED_EXEC[k])] if k in S.PINNED_EXEC else []) for k in ('ExecStart','ExecStartPre','ExecStop','ExecStartPost','ExecStopPost','ExecReload')}
  def read(p):
   reads.append(p)
   if drift=='file' and p==S.UNIT and reads.count(p)>1:return b'changed',{}
   return files[p],dict(bytes=len(files[p]),sha256=S.sha(files[p]))
  def run(a):
   calls.append(a);self.assertEqual(a,['/usr/bin/docker','inspect','--type','container','ido-signer-fixture'])
   v=inspect_fixture()
   if drift=='container' and len(calls)>1:v[0]['State']['Pid']=124
   if drift=='mount-order':
    v[0]['Mounts'].append(dict(Type='bind',Source='/run/ido-signer',Destination='/run/ido-signer',RW=True,Propagation='rprivate'))
    if len(calls)>1:v[0]['Mounts'].reverse()
   return json.dumps(v).encode()
  b=types.SimpleNamespace(HOST='fixture-host',EXEC=tuple(live),read_file=read,commands=lambda n:(copy.deepcopy(live),[]),unit_state=lambda n:dict(Id=n,MainPID='123'),run=run,now=lambda:'fixture-time')
  with patch.object(S,'UNIT_SHA',S.sha(raw)),patch.object(S,'CERTBOT',{p:S.sha(files[p]) for p in S.CERTBOT}),patch.object(S.sys,'platform','linux'),patch.object(S.os,'geteuid',lambda:0,create=True),patch.object(S.socket,'gethostname',lambda:'fixture-host'):
   result=S.collect(b)
  self.assertEqual(set(reads),set(files));self.assertEqual(len(calls),2);self.assertNotIn('PRIVATE_SENTINEL',json.dumps(result));return result
 def test_complete_readonly_collector(self):
  v=self.collect_fixture();self.assertEqual(v['status'],'signer-boundary-observed');self.assertFalse(v['sourceAuthenticated']);self.assertEqual(v['credentialFilesOpened'],0)
 def test_collect_file_drift_refused(self):
  with self.assertRaisesRegex(ValueError,'FILE_CHANGED'):self.collect_fixture('file')
 def test_collect_container_drift_refused(self):
  v=self.collect_fixture('container');self.assertEqual(v['code'],'SIGNER_BOUNDARY_CONTAINER_CHANGED')
  self.assertEqual(v['status'],'observed-with-blockers');self.assertFalse(v['snapshotStable']);self.assertFalse(v['deploymentReady'])
  self.assertEqual(v['containerComparison']['changedFields'],['pid']);self.assertEqual(v['containerAfter']['pid'],124)
  self.assertIn('prestart',v);self.assertIn('certbot',v)
 def test_collect_mount_order_is_stable(self):
  v=self.collect_fixture('mount-order');self.assertTrue(v['snapshotStable']);self.assertEqual(v['blockers'],[])
 def multi_mount_fixture(self):
  v=inspect_fixture();v[0]['Mounts']=[dict(Type='bind',Source='/etc/fixture-'+str(i),Destination='/fixture-'+str(i),RW=bool(i%2),Propagation='rprivate') for i in range(4)];return v
 def test_all_24_mount_permutations_equal(self):
  v=self.multi_mount_fixture();expected=S.container_projection(v,'ido-signer-fixture')
  for mounts in itertools.permutations(v[0]['Mounts']):
   changed=copy.deepcopy(v);changed[0]['Mounts']=list(mounts)
   self.assertEqual(expected,S.container_projection(changed,'ido-signer-fixture'))
 def test_mount_properties_still_detect_changes(self):
  for key,value in [('Source','/etc/different'),('Destination','/different'),('RW',True),('Type','volume'),('Propagation','rshared')]:
   with self.subTest(key=key):
    v=self.multi_mount_fixture();before=S.container_projection(v,'ido-signer-fixture');v[0]['Mounts'][0][key]=value
    diff=S.compare_containers(before,S.container_projection(v,'ido-signer-fixture'));self.assertFalse(diff['stable']);self.assertEqual(diff['changedFields'],['mounts'])
 def test_mount_added_or_removed_detected(self):
  v=self.multi_mount_fixture();before=S.container_projection(v,'ido-signer-fixture');v[0]['Mounts'].pop()
  self.assertEqual(S.compare_containers(before,S.container_projection(v,'ido-signer-fixture'))['changedFields'],['mounts'])
 def test_duplicate_mount_destination_refused(self):
  v=self.multi_mount_fixture();v[0]['Mounts'][1]['Destination']=v[0]['Mounts'][0]['Destination']
  with self.assertRaisesRegex(ValueError,'DUPLICATE_MOUNT_DESTINATION'):S.container_projection(v,'ido-signer-fixture')
 def test_command_order_stays_significant(self):
  v=inspect_fixture();before=S.container_projection(v,'ido-signer-fixture');v[0]['Config']['Cmd'].reverse()
  self.assertEqual(S.compare_containers(before,S.container_projection(v,'ido-signer-fixture'))['changedFields'],['command'])
 def test_image_pid_restarts_and_isolation_stay_significant(self):
  changes=[('image',lambda v:v[0].update(Image='sha256:'+'3'*64)),('pid',lambda v:v[0]['State'].update(Pid=2)),('restartCount',lambda v:v[0].update(RestartCount=1)),('isolation',lambda v:v[0]['HostConfig'].update(NetworkMode='host'))]
  for field,change in changes:
   with self.subTest(field=field):
    v=inspect_fixture();before=S.container_projection(v,'ido-signer-fixture');change(v)
    self.assertEqual(S.compare_containers(before,S.container_projection(v,'ido-signer-fixture'))['changedFields'],[field])

if __name__=='__main__':unittest.main(verbosity=2)
