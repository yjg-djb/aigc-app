"""Actual session/containment/worker validators; explicit Docker/systemd fixtures."""
import copy
import json
from pathlib import Path
import unittest

import test_purchase_host_inputs as F


class WritersTests(unittest.TestCase):
    setUpClass = classmethod(F.HostInputsTests.setUpClass.__func__)
    patch = F.HostInputsTests.patch
    close = F.HostInputsTests.close
    new = F.HostInputsTests.new
    session = F.HostInputsTests.session

    def setUp(self):
        F.HostInputsTests.setUp(self)
        self.prepared['runtime/linux-admission.py']=(
            "from pathlib import Path\nDIRECTORY=Path("+repr(F.M.D.AFTER+'/admission')+")\ndef verify():return False\n").encode()
        self.context=self.new()
        self.C.command=self.fixture.command
        old_inspect=self.C.inspect
        runtime,_=self.fixture.runtime.public_files()
        images=json.loads((F.F.ROOT/'tests/fixtures/mobile-candidate-docker-inspect.json').read_text())['images']
        self.images={}
        for role in ('app-db','identity-db'):
            identifier=runtime['template']['compose']['services'][role]['image']
            self.images[identifier]={**copy.deepcopy(images[role]),'Id':identifier}
        self.volumes={value['name']:dict(Name=value['name'],Driver='local',Scope='local',Options={},
            Labels=value['labels'],Mountpoint='/var/lib/docker/volumes/'+value['name']+'/_data')
            for value in runtime['template']['volumes'].values()}
        self.containers={}
        def inspect(kind,identifier):
            if kind=='container':return copy.deepcopy(self.containers[identifier])
            if kind=='volume':return copy.deepcopy(self.volumes[identifier])
            if kind=='image' and identifier in self.images:return copy.deepcopy(self.images[identifier])
            return old_inspect(kind,identifier)
        self.C.inspect=inspect;self.C.docker=self.docker
        self.s=self.session(self.context,other_writers=None)
        self.fixture.stop=self.s.stop
        record=self.s.stop.prepare();self.s.attach_flow(record)
        self.scope=self.s.stop.stop()
        self.boundary=self.s.writer_boundary
        self.resources=self.boundary.resources(self.scope)

    def docker(self,args,**kwargs):
        self.assertEqual(args[:2],['container','ls'])
        found=[]
        for cid,value in self.containers.items():
            if '-q' in args and not value['State']['Running']:continue
            include=True
            for index,arg in enumerate(args):
                if arg!='--filter':continue
                rule=args[index+1]
                if rule.startswith('volume='):
                    include &= any(m.get('Name')==rule[7:] for m in value['Mounts'])
                elif rule.startswith('label='):
                    key,_,expected=rule[6:].partition('=')
                    labels=value['Config']['Labels']
                    include &= key in labels and (not expected or labels[key]==expected)
                elif rule.startswith('id='):include &= cid==rule[3:]
                else:raise AssertionError('unexpected Docker filter')
            if include:found.append(cid)
        return ('\n'.join(found)).encode()

    @staticmethod
    def state(status='running'):
        return dict(Status=status,Running=status=='running',ExitCode=0,Paused=False,Restarting=False,
                    Dead=False,OOMKilled=False,Error='')

    def database(self,role,status='running',bound=True):
        spec=self.resources.specs[role];cid=('7' if role=='app-db' else '8')*64
        binding={**spec,'containerId':cid}
        self.C.write_new(self.resources.path(role,'create'),self.C.canonical(
            dict(format='ido-designer-database-create-v1',spec=spec)),0o400)
        if bound:self.C.write_new(self.resources.path(role,'binding'),self.C.canonical(binding),0o400)
        if status!='created':self.C.write_new(self.resources.path(role,'start'),self.C.canonical(
            dict(format='ido-designer-database-start-v1',binding=binding)),0o400)
        value=dict(Id=cid,Name='/'+spec['name'],Image=spec['image'],State=self.state(status),
            Config=dict(Env=spec['environment'],Labels=spec['containerLabels'],Entrypoint=['/bin/bash'],
                        Cmd=['/candidate-start.sh',role],User='',WorkingDir='',OpenStdin=True,Tty=False),
            HostConfig=dict(NetworkMode='none',PortBindings={},PublishAllPorts=False,Privileged=False,
                CapAdd=None,Devices=[],DeviceRequests=None,PidMode='',IpcMode='private',
                SecurityOpt=['no-new-privileges'],RestartPolicy={'Name':'no'},LogConfig={'Type':'none'},
                Memory=512*1024*1024,PidsLimit=128,AutoRemove=False),
            NetworkSettings=dict(Ports={},Networks={'none':{}}),Mounts=[
                dict(Type='bind',Source=spec['launcher'],Destination='/candidate-start.sh',RW=False),
                dict(Type='volume',Source=self.volumes[spec['volume']]['Mountpoint'],Name=spec['volume'],
                     Destination='/var/lib/postgresql/data',RW=True)])
        self.containers[cid]=value
        return cid

    def freeze(self):
        plan={key:self.scope[key] for key in F.P.F.H.BASE if key!='backupSha256'}
        plan.update(backupSha256='a'*64,restoreReceiptSha256='a'*64,configurationSha256=F.M.CONFIGURATION)
        record=dict(format='ido-purchase-frozen-plan-v1',scope=self.scope,baseline=F.M.BASELINE,
                    plan=plan,planSha256=F.P.F.H.plan_sha(plan))
        self.C.write_new(self.s.flow.path,self.C.canonical(record),0o400)

    def helper(self,reader=False):
        worker,source=self.boundary.worker(self.resources,self.scope)
        binding={**copy.deepcopy(worker.spec),'containerId':('b' if reader else 'a')*64}
        if reader:
            # The production boundary's same readonly program is obtained via its
            # function globals, without weakening the verifier under test.
            B=self.boundary.owned_peer.__func__.__globals__['B']
            binding['name']='ido-purchase-readback-'+'c'*32
            binding['labels']['io.ido.purchase-migration.role']='schema-readback'
            binding['command']=['--input-type=module','--eval',B.PROGRAM,self.C.canonical(worker.plan).decode(),
                                self.C.canonical({k:source[k] for k in ('user','database')}).decode()]
        else:
            for suffix,value in [('create',dict(format='ido-purchase-worker-create-v1',spec=worker.spec)),
                                 ('binding',binding),('dispatch',dict(format='ido-purchase-worker-dispatch-v1',binding=binding))]:
                self.C.write_new(worker.path(suffix),self.C.canonical(value),0o400)
        self.containers[binding['containerId']]=dict(Id=binding['containerId'],Image=binding['image'],Name='/'+binding['name'],
            State=self.state(),Config=dict(Labels=binding['labels'],Env=binding['environment'],
                Entrypoint=['node'],Cmd=binding['command'],User='1000:1000',OpenStdin=True,Tty=False),
            HostConfig=dict(NetworkMode='container:'+binding['databaseContainerId'],PortBindings={},PublishAllPorts=False,
                ReadonlyRootfs=True,Privileged=False,CapDrop=['ALL'],CapAdd=None,Devices=[],DeviceRequests=None,PidMode='',
                SecurityOpt=['no-new-privileges'],RestartPolicy={'Name':'no'},LogConfig={'Type':'none'},
                Memory=384*1024*1024,PidsLimit=64,AutoRemove=False),
            Mounts=[dict(Destination=target,Source=m['source'],Type=m['type'],RW=m['rw']) for target,m in binding['mounts'].items()])
        return binding['containerId']

    def verify(self):return self.boundary.verify(self.scope)

    def test_empty_and_exact_isolated_databases(self):
        self.assertTrue(self.verify())
        self.database('app-db','created',bound=False)
        self.assertTrue(self.verify())
        self.database('app-db');self.database('identity-db')
        self.assertTrue(self.verify())

    def test_extra_volume_owner_and_direct_bind_are_refused(self):
        cid=self.database('app-db');self.database('identity-db')
        extra=copy.deepcopy(self.containers[cid]);extra['Id']='d'*64
        self.containers[extra['Id']]=extra
        with self.assertRaises(ValueError):self.verify()
        extra['Mounts']=[dict(Type='bind',Source=self.volumes[self.resources.specs['app-db']['volume']]['Mountpoint'],
                              Destination='/foreign',RW=True)]
        with self.assertRaisesRegex(ValueError,'PURCHASE_FOREIGN_DATA_MOUNT'):self.verify()

    def test_wrong_scope_port_or_missing_original_claim_refused(self):
        cid=self.database('app-db');self.database('identity-db')
        with self.assertRaises(ValueError):self.boundary.verify({**self.scope,'databaseIdentity':'0'*64})
        self.containers[cid]['HostConfig']['PortBindings']={'5432/tcp':[{'HostPort':'5432'}]}
        with self.assertRaises(ValueError):self.verify()
        self.containers[cid]['HostConfig']['PortBindings']={}
        self.resources.path('app-db','create').unlink()
        with self.assertRaises(FileNotFoundError):self.verify()

    def test_original_worker_and_readback_are_allowed_but_changed_command_is_not(self):
        self.database('app-db');self.database('identity-db');self.freeze()
        worker=self.helper();reader=self.helper(reader=True)
        self.assertTrue(self.verify())
        self.containers[reader]['Config']['Cmd']=['--eval','process.exit(0)']
        with self.assertRaises(ValueError):self.verify()

    def test_foreign_namespace_peer_refused_even_with_trusted_label(self):
        self.database('app-db');self.database('identity-db');self.freeze()
        cid=self.helper(reader=True)
        self.containers[cid]['Name']='/foreign-writer'
        with self.assertRaisesRegex(ValueError,'PURCHASE_FOREIGN_DATABASE_CLIENT'):self.verify()

    def test_missing_owner_and_reopened_gate_refused(self):
        cid=self.database('app-db');self.database('identity-db')
        del self.containers[cid]
        with self.assertRaisesRegex(ValueError,'PURCHASE_DATABASE_OWNER_DISAPPEARED'):self.verify()
        self.database('app-db');self.fixture.opened=True
        with self.assertRaises(ValueError):self.verify()

    def test_no_auto_writers_without_bound_host_inputs(self):
        with self.assertRaises(ValueError):self.session(self.context,host_inputs=None,other_writers=None)

    def test_interrupted_worker_create_requires_original_claim_and_no_dispatch(self):
        self.database('app-db');self.database('identity-db');self.freeze()
        cid=self.helper();worker,_=self.boundary.worker(self.resources,self.scope)
        worker.path('binding').unlink();worker.path('dispatch').unlink()
        self.containers[cid]['State']=self.state('created')
        self.assertTrue(self.verify())
        self.containers[cid]['State']=self.state('running')
        with self.assertRaises(ValueError):self.verify()
        self.containers[cid]['State']=self.state('created')
        worker.path('create').unlink()
        with self.assertRaises(FileNotFoundError):self.verify()

    def test_actual_retirement_resumes_lost_remove_with_same_boundary(self):
        self.database('app-db');self.database('identity-db');self.freeze()
        cid=self.helper();self.containers[cid]['State']=self.state('exited')
        worker,_=self.boundary.worker(self.resources,self.scope)
        worker.binding=self.s.read(worker.path('binding'))
        journal=worker.journal
        intent=dict(planSha256=journal.plan_sha,stage='purchase-intent')
        journal.compare_and_set(None,intent)
        journal.compare_and_set(intent,dict(planSha256=journal.plan_sha,stage='purchase-complete'))
        resources=self.s.database_resources(lambda *args:self.fail('must not attach'),
                                           lambda:self.fail('must not decrypt'))
        handoff=resources.reopen()
        counts=dict(stop=0,remove=0,target=0)
        lost=[True]
        def docker(args,**kwargs):
            if args[:2] in (['container','stop'],['container','rm']):
                identifier=args[-1]
                self.assertIn(identifier,('7'*64,'8'*64))
                if args[1]=='stop':
                    self.assertEqual(args,['container','stop','--time','30',identifier])
                    counts['stop']+=1;self.containers[identifier]['State']=self.state('exited')
                else:
                    self.assertEqual(args,['container','rm',identifier])
                    counts['remove']+=1;del self.containers[identifier]
                    if lost[0]:lost[0]=False;raise OSError('FIXTURE_REMOVE_REPLY_LOST')
                return b''
            return self.docker(args,**kwargs)
        self.C.docker=docker
        def target():
            counts['target']+=1
            return dict(state='target',databaseIdentity=worker.plan['databaseIdentity'],admissionOpened=False)
        retirement=F.P.R.PurchaseRetirement(handoff,journal,worker.plan,guard=self.verify,target=target,
            workers_stopped=lambda:F.P.R.stopped_worker(worker),worker_binding=worker.binding)
        with self.assertRaisesRegex(OSError,'FIXTURE_REMOVE_REPLY_LOST'):retirement.retire()
        self.assertTrue(self.verify())
        self.assertEqual(retirement.retire()['status'],'purchase-databases-released')
        self.assertEqual(counts,dict(stop=2,remove=2,target=1))
        self.assertTrue(self.verify())
        # A matching completion/retirement record never excuses a live installer.
        self.containers[cid]['State']=self.state('running')
        with self.assertRaises(ValueError):self.verify()

if __name__=='__main__':unittest.main()
