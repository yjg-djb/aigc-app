"""Real phase boundary/completion; explicit systemd/Docker/HTTP/credential fixtures."""
import copy
import json
from pathlib import Path
import types
import unittest

import test_purchase_completion as F


class PhaseTests(unittest.TestCase):
    setUpClass=classmethod(F.CompletionTests.setUpClass.__func__)
    tearDown=F.CompletionTests.tearDown
    new=F.CompletionTests.new
    make=F.CompletionTests.make
    patch=F.CompletionTests.patch
    command=F.CompletionTests.command
    inspect=F.CompletionTests.inspect
    write=F.CompletionTests.write

    def setUp(self):
        F.CompletionTests.setUp(self)
        self.data=json.loads((F.F.F.ROOT/'tests/fixtures/mobile-candidate-docker-inspect.json').read_text())
        self.data=json.loads(json.dumps(self.data).replace('a'*32,F.M.S.R.ID))
        self.containers={};self.networks={};self.volumes={};self.images={}
        s=self.switch
        for role,spec in s.template['volumes'].items():
            v=copy.deepcopy(self.data['volumes'][role]);v.update(Name=spec['name'],Labels=spec['labels'])
            v['Mountpoint']='/var/lib/docker/volumes/'+v['Name']+'/_data';self.volumes[v['Name']]=v
        for role,spec in s.template['compose']['services'].items():
            image=copy.deepcopy(self.data['images']['api' if role=='agent' else role]);image['Id']=spec['image']
            self.images[image['Id']]=image
        self.images[F.M.S.D.PARENT_IMAGE]=self.parent
        self.images[self.plan['image']]=self.image
        original_inspect=self.common.inspect
        def inspect(kind,identifier):
            values={'container':self.containers,'network':self.networks,'volume':self.volumes,'image':self.images}[kind]
            return copy.deepcopy(values[identifier]) if identifier in values else original_inspect(kind,identifier)
        self.common.inspect=inspect
        self.common.docker=self.docker
        self.inputs=types.SimpleNamespace(session=self.session,C=self.common,lease=self.session.assert_lease,
            delivery=lambda:self.switch.delivery(),previous_workers=lambda:True)

    def systemctl(self,args,**kwargs):
        result=F.CompletionTests.systemctl(self,args,**kwargs)
        if hasattr(self,'containers'):
            if args[1]=='start':self.materialize()
            if args[1]=='stop':self.containers.clear();self.networks.clear()
        return result

    def docker(self,args,**kwargs):
        self.assertIn(args[0],('container','network'))
        self.assertEqual(args[1],'ls')
        values=self.containers if args[0]=='container' else self.networks
        rows=[]
        for identifier,v in values.items():
            include=True
            for index,arg in enumerate(args):
                if arg!='--filter':continue
                rule=args[index+1]
                if rule.startswith('id='):include &= identifier==rule[3:]
                elif rule.startswith('volume='):include &= any(m.get('Name')==rule[7:] for m in v['Mounts'])
                elif rule.startswith('label='):
                    key,_,expected=rule[6:].partition('=')
                    labels=v['Config']['Labels'] if args[0]=='container' else v['Labels']
                    include &= key in labels and (not expected or labels[key]==expected)
                else:raise AssertionError(rule)
            if include:rows.append(identifier)
        return ('\n'.join(rows)).encode()

    def materialize(self):
        s=self.switch
        # The real supervisor renders Keycloak's trusted proxy from the owned
        # running edge. Never populate an inspect fixture from the raw template.
        runtime=s.new_state.RUNTIME
        load_template=runtime.load_template
        try:
            runtime.load_template=lambda:copy.deepcopy(s.template)
            live=runtime.build_runtime_plan(F.M.S.R.ID,'172.20.0.2',F.M.S.R.AUTHORITY)
        finally:
            runtime.load_template=load_template
        for role,nid in self.current['resources']['network'].items():
            value=copy.deepcopy(self.data['networks']['edge' if role=='ai-egress' else role]);spec=s.template['networks'][role]
            value.update(Id=nid,Name=spec['name'],Labels=spec['labels'],Internal=spec['internal'])
            value['IPAM']['Config']=[dict(Subnet='172.20.0.0/16',Gateway='172.20.0.1')]
            value['Containers']={cid:dict(Name=s.template['compose']['services'][owner]['container_name'],IPv4Address='172.20.0.2/16')
                for owner,cid in self.current['resources']['container'].items()
                if role in s.template['compose']['services'][owner]['networks']}
            self.networks[nid]=value
        for role,cid in self.current['resources']['container'].items():
            v=copy.deepcopy(self.data['containers']['api' if role=='agent' else role])
            spec=live['compose']['services'][role];image=self.images[spec['image']]
            v.update(Id=cid,Name='/'+spec['container_name'],Image=spec['image'],RestartCount=0)
            config=v['Config'];host=v['HostConfig']
            env=dict(item.split('=',1) for item in image['Config'].get('Env',[]));env.update(spec.get('environment',{}))
            config.update(Image=spec['image'],Labels={**image['Config'].get('Labels',{}),**spec['labels']},
                Env=[k+'='+value for k,value in env.items()],Entrypoint=spec['entrypoint'][:1],
                Cmd=spec['entrypoint'][1:]+spec.get('command',[]),User=spec.get('user',image['Config'].get('User','')),
                WorkingDir=image['Config'].get('WorkingDir',''),OpenStdin=True,StdinOnce=True,Tty=False,Domainname='')
            config['ExposedPorts']={**image['Config'].get('ExposedPorts',{}),
                **{str(port['target'])+'/tcp':{} for port in spec.get('ports',[])}}
            if 'healthcheck' in spec:
                config['Healthcheck']=dict(Test=spec['healthcheck']['test'],Interval=1000000000,Timeout=3000000000,Retries=60)
            else:config['Healthcheck']=image['Config'].get('Healthcheck')
            memory=int(spec['mem_limit'][:-1])*(1024**3 if spec['mem_limit'].endswith('g') else 1024**2)
            host.update(Memory=memory,MemorySwap=memory*2,ReadonlyRootfs=spec.get('read_only',False),
                PidsLimit=spec.get('pids_limit',0),Init=spec.get('init',False),CapDrop=spec.get('cap_drop',[]),
                SecurityOpt=spec['security_opt'],NetworkMode=s.template['networks'][spec['networks'][0]]['name'],
                Tmpfs=dict(item.split(':',1) for item in spec.get('tmpfs',[])))
            host['PortBindings']={str(port['target'])+'/tcp':[dict(HostIp=port['host_ip'],HostPort=port['published'])]
                for port in spec.get('ports',[])}
            v['Mounts']=[];host['Mounts']=[]
            for mount in spec.get('volumes',[]):
                volume=self.volumes[s.template['volumes'][mount['source']]['name']] if mount['type']=='volume' else None
                source=volume['Mountpoint'] if volume else mount['source'];rw=not mount.get('read_only',False)
                row=dict(Type=mount['type'],Source=source,Destination=mount['target'],RW=rw)
                row.update(dict(Name=volume['Name'],Driver='local') if volume else dict(Propagation='rprivate'))
                v['Mounts'].append(row)
                host['Mounts'].append(dict(Type=mount['type'],Source=volume['Name'] if volume else source,
                                          Target=mount['target'],ReadOnly=not rw))
            endpoints={}
            for network_role in spec['networks']:
                network=self.networks[self.current['resources']['network'][network_role]]
                endpoints[network['Name']]=dict(NetworkID=network['Id'],IPAddress='172.20.0.2',IPPrefixLen=16,
                    Aliases=[role],Links=None,GlobalIPv6Address='',IPv6Gateway='',IPAMConfig=None,DriverOpts=None,GwPriority=0,
                    DNSNames=[spec['container_name'],role,cid[:12]])
            v['NetworkSettings']=dict(Networks=endpoints,Ports=host['PortBindings'])
            v['State'].update(Status='running',Running=True,Paused=False,Restarting=False,Dead=False,OOMKilled=False,Error='')
            self.containers[cid]=v

    def completion(self,**extra):
        options=F.CompletionTests.options_for_completion(self)
        options.update(environment=None,other_writers=None,host_inputs=self.inputs)
        return F.M.PurchaseCompletion(self.session,self.backup_module,self.host_key,lambda:None,**options,**extra)

    def test_actual_phase_providers_finish_and_resume(self):
        value=self.completion()
        self.assertEqual(value.finish()['status'],'purchase-ready-closed')
        identity=self.containers[self.current['resources']['container']['identity']]
        self.assertIn('KC_PROXY_TRUSTED_ADDRESSES=172.20.0.2',identity['Config']['Env'])
        self.assertEqual(value.switch.template['compose']['services']['identity']['environment']['KC_PROXY_TRUSTED_ADDRESSES'],
                         '@PROXY_ADDRESS@')
        self.assertIs(value.environment.__self__,value.phase_boundary)
        self.assertEqual(self.completion().finish()['status'],'purchase-ready-closed')
        self.assertEqual(self.mutations.count('start'),1)

    def test_live_proxy_cannot_be_taken_from_identity_environment_or_foreign_edge(self):
        value=self.completion();value.finish()
        cid=self.current['resources']['container']['identity']
        edge=self.current['resources']['container']['edge'];nid=self.current['resources']['network']['backend']
        original_containers=copy.deepcopy(self.containers);original_networks=copy.deepcopy(self.networks)
        mutations=[
            lambda:self.containers[cid]['Config']['Env'].__setitem__(
                next(i for i,e in enumerate(self.containers[cid]['Config']['Env']) if e.startswith('KC_PROXY_TRUSTED_ADDRESSES=')),
                'KC_PROXY_TRUSTED_ADDRESSES=172.20.0.99'),
            lambda:self.networks[nid]['Containers'][edge].update(IPv4Address='172.20.0.99/16'),
            lambda:self.networks[nid]['Containers'].pop(edge),
            lambda:self.containers[edge]['NetworkSettings']['Networks'][self.networks[nid]['Name']].update(IPAddress='8.8.8.8'),
            lambda:self.containers[edge]['NetworkSettings']['Networks'][self.networks[nid]['Name']].update(NetworkID='f'*64),
            lambda:self.containers[edge]['NetworkSettings']['Networks'][self.networks[nid]['Name']].update(IPPrefixLen=24),
        ]
        for index,mutate in enumerate(mutations):
            mutate()
            with self.subTest(index=index),self.assertRaises(Exception):value.base()
            self.containers=copy.deepcopy(original_containers);self.networks=copy.deepcopy(original_networks)
        self.assertTrue(value.base())

    def test_rendered_inventory_composes_with_real_health_and_database_source_probes(self):
        value=self.completion();s=value.switch
        probes=F.M.S.load(F.M.S.HERE/'purchase-successor-probes.py').PurchaseSuccessorProbes(
            s,lambda:self.fail('this probe must not request credentials'))
        H=probes.H
        responses={H.API:(200,json.dumps(dict(ok=True,schemaCompatible=True,
            databaseSchemaVersion=s.manifest['schema'],
            releaseSha=s.template['compose']['services']['api']['environment']['APP_RELEASE_SHA'])).encode()),
            H.AGENT:(200,b'{"status":"ok","dependencies":[{"name":"postgres","status":"ok","detail":null}]}'),
            H.ACCOUNT:(503,b'closed'),'/manage/':(200,s.files['management-web/index.html'])}
        for realm in H.REALMS:
            issuer='https://'+H.HOST+'/mobile-candidate/auth/realms/'+realm
            responses['/mobile-candidate/auth/realms/'+realm+'/.well-known/openid-configuration']=(200,json.dumps(dict(issuer=issuer)).encode())
        requested=[]
        def request(path):requested.append(path);return responses[path]
        probes.request=request;s.ready=probes.ready
        command=self.common.command
        self.common.command=lambda args,**kw:b'active' if args[1]=='is-active' else command(args,**kw)
        def readback():
            # SQL transport/result is the remaining explicit external fixture;
            # execute the actual successor source and container ownership guards.
            source,snapshot=probes.database_source()
            self.assertEqual(source['containerId'],self.current['resources']['container']['app-db'])
            self.assertEqual(snapshot['state']['status'],'ready')
            return dict(state='target',databaseIdentity=self.plan['databaseIdentity'],admissionOpened=False)
        s.purchase_readback=readback
        self.assertEqual(value.finish()['status'],'purchase-ready-closed')
        self.assertEqual(set(requested),H.PATHS)
        self.assertEqual(self.mutations.count('start'),1)
        self.assertEqual(self.mutations.count('stop'),0)

    def test_partial_selection_and_new_state_do_not_call_old_configuration(self):
        value=self.completion();s=value.switch
        self.common.write_new(s.intent,self.common.canonical(s.record),0o400)
        path=self.units_root/(s.U.MAIN+'.d')/s.U.DROPIN
        path.write_bytes(s.U.dropins(s.U.AFTER)[s.U.MAIN])
        self.patch(self.runtime,'configuration',lambda:self.fail('old config after selection'))
        self.assertEqual(self.completion().finish()['status'],'purchase-ready-closed')

    def test_changed_target_unit_and_open_gate_refuse(self):
        value=self.completion();s=value.switch
        path=self.units_root/(s.U.MAIN+'.d')/s.U.DROPIN;original=path.read_bytes()
        path.write_bytes(b'foreign')
        with self.assertRaises(ValueError):value.finish()
        path.write_bytes(original);self.target_open=True
        with self.assertRaises(ValueError):value.finish()
        self.assertEqual(self.mutations,[])

    def test_unknown_volume_and_shared_network_clients_refuse(self):
        value=self.completion();value.finish()
        cid=self.current['resources']['container']['app-db'];extra=copy.deepcopy(self.containers[cid])
        extra.update(Id='e'*64,Name='/foreign');self.containers['e'*64]=extra
        with self.assertRaisesRegex(ValueError,'FOREIGN_SUCCESSOR_VOLUME'):value.base()
        extra['Mounts']=[];extra['HostConfig']['NetworkMode']='container:'+cid
        with self.assertRaisesRegex(ValueError,'FOREIGN_SUCCESSOR_CLIENT'):value.base()

    def test_failed_health_stops_owned_successor(self):
        self.healthy=False
        with self.assertRaisesRegex(RuntimeError,'CANDIDATE_STOPPED'):self.completion().finish()
        self.assertEqual((self.mutations.count('start'),self.mutations.count('stop')),(1,1))

    def test_partial_owned_start_allows_only_forward_stop(self):
        value=self.completion();value.finish()
        self.current['status']='recovery-required'
        cid=self.current['resources']['container'].pop('edge');del self.containers[cid]
        for network in self.networks.values():network['Containers'].pop(cid,None)
        with self.assertRaises(ValueError):value.base()
        stopped=self.completion(action='stop').finish(stop=True)
        self.assertEqual(stopped['status'],'purchase-candidate-stopped')

    def test_oom_runtime_can_be_stopped_without_claiming_healthy(self):
        value=self.completion();value.finish()
        cid=self.current['resources']['container']['api']
        self.containers[cid]['State'].update(Status='exited',Running=False,OOMKilled=True)
        with self.assertRaises(Exception):value.base()
        self.assertEqual(self.completion(action='stop').finish(stop=True)['status'],'purchase-candidate-stopped')


if __name__=='__main__':unittest.main()
