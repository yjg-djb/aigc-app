"""Actual successor guards/health/metadata checks with explicit HTTP/Docker fixtures."""
import copy
import json
from pathlib import Path
import unittest

import test_purchase_switch as F

P=F.F.load(F.F.ROOT/'ops/designer-orders/purchase-successor-probes.py')


class ProbeTests(unittest.TestCase):
    setUpClass=classmethod(F.SwitchTests.setUpClass.__func__)
    tearDown=F.SwitchTests.tearDown
    new=F.SwitchTests.new
    make=F.SwitchTests.make
    patch=F.SwitchTests.patch
    command=F.SwitchTests.command
    systemctl=F.SwitchTests.systemctl
    inspect=F.SwitchTests.inspect

    def setUp(self):
        F.SwitchTests.setUp(self)
        self.switch.select();self.switch.start()
        self.probes=P.PurchaseSuccessorProbes(self.switch,lambda:self.fail('not a credential test'))
        self.responses={}
        H=self.probes.H
        self.responses[H.API]=(200,json.dumps(dict(ok=True,schemaCompatible=True,
            databaseSchemaVersion=self.switch.manifest['schema'],
            releaseSha=self.switch.template['compose']['services']['api']['environment']['APP_RELEASE_SHA'])).encode())
        self.responses[H.AGENT]=(200,b'{"status":"ok","dependencies":[{"name":"postgres","status":"ok","detail":null}]}')
        for realm in H.REALMS:
            issuer='https://'+H.HOST+'/mobile-candidate/auth/realms/'+realm
            self.responses['/mobile-candidate/auth/realms/'+realm+'/.well-known/openid-configuration']=(200,json.dumps(dict(issuer=issuer)).encode())
        self.responses['/manage/']=(200,self.switch.files['management-web/index.html'])
        self.responses[H.ACCOUNT]=(503,b'closed')
        self.requests=[]
        def request(path):self.requests.append(path);return self.responses[path]
        self.probes.request=request
        command=self.common.command
        self.common.command=lambda args,**kw:b'active\n' if args[1]=='is-active' else command(args,**kw)
        self.prepare_database_fixture()

    def prepare_database_fixture(self):
        s=self.switch
        data=json.loads((F.F.ROOT/'tests/fixtures/mobile-candidate-docker-inspect.json').read_text())
        data=json.loads(json.dumps(data).replace('a'*32,P.R.ID))
        service=s.template['compose']['services']['app-db']
        cid=self.current['resources']['container']['app-db']
        self.database=data['containers']['app-db'];self.db_image=data['images']['app-db']
        self.db_image['Id']=service['image']
        self.database.update(Id=cid,Name='/'+service['container_name'],Image=service['image'],RestartCount=0)
        self.database['Config'].update(Image=service['image'],Labels=service['labels'],
            Env=[*self.db_image['Config']['Env'],*[k+'='+v for k,v in service['environment'].items()]])
        self.database['State'].update(Status='running',Running=True,StartedAt='2026-10-06T00:00:00Z')
        self.volume=data['volumes']['app-db'];self.volume.update(Name=s.template['volumes']['app-db']['name'],Labels=s.template['volumes']['app-db']['labels'])
        self.network=data['networks']['app-data'];self.network.update(Id=self.current['resources']['network']['app-data'])
        endpoint=next(iter(self.database['NetworkSettings']['Networks'].values()))
        endpoint.update(NetworkID=self.network['Id'],IPAddress='172.20.0.2',
                        DNSNames=[service['container_name'],'app-db',cid[:12]])
        self.network['Containers']={cid:dict(Name=service['container_name'],IPv4Address='172.20.0.2/16')}
        self.database['HostConfig']['Memory']=int(service['mem_limit'][:-1])*1024*1024
        self.database['HostConfig']['MemorySwap']=self.database['HostConfig']['Memory']*2
        launcher=next(m['source'] for m in service['volumes'] if m['type']=='bind')
        for mount in self.database['Mounts']:
            if mount['Type']=='bind':mount['Source']=launcher
        for mount in self.database['HostConfig']['Mounts']:
            if mount['Type']=='bind':mount['Source']=launcher
        self.peers=[cid]
        inspect=self.common.inspect
        def observed(kind,identifier):
            if kind=='container' and identifier==cid:return copy.deepcopy(self.database)
            if kind=='image' and identifier==service['image']:return copy.deepcopy(self.db_image)
            if kind=='volume':return copy.deepcopy(self.volume)
            if kind=='network':return copy.deepcopy(self.network)
            return inspect(kind,identifier)
        self.common.inspect=observed
        self.common.docker=lambda args,raw=None,**kw:('\n'.join(self.peers)+'\n').encode()

    def test_real_health_provider_requires_correct_web_and_closed_account(self):
        self.assertTrue(self.probes.ready())
        self.assertEqual(set(self.requests),self.probes.H.PATHS)
        self.responses['/manage/']=(200,b'<html>old build</html>')
        with self.assertRaises(ValueError):self.probes.ready()

    def test_health_source_version_schema_auth_and_size_fail_closed(self):
        H=self.probes.H
        for path,response in [(H.API,(200,b'{"ok":true}')),(H.ACCOUNT,(401,b'open')),
                              (H.AGENT,(200,b'x'*65537)),('/manage/',(302,b'redirect'))]:
            original=self.responses[path];self.responses[path]=response
            with self.subTest(path=path),self.assertRaises(ValueError):self.probes.ready()
            self.responses[path]=original
        self.target_open=True
        with self.assertRaises(ValueError):self.probes.ready()

    def test_runtime_app_db_binding_not_retired_installer(self):
        source,snapshot=self.probes.database_source()
        self.assertEqual(source['containerId'],self.current['resources']['container']['app-db'])
        self.assertEqual(source['database'],'ido_mobile_candidate_'+P.R.ID)
        self.assertEqual(snapshot['restartCount'],0)
        readback=P.SuccessorReadback(self.probes)
        self.assertEqual(readback.spec['databaseContainerId'],source['containerId'])
        self.assertEqual(readback.spec['mounts'],{})
        self.assertNotIn('containerId',readback.spec)

    def test_foreign_volume_owner_or_network_member_refused(self):
        self.peers.append('f'*64)
        with self.assertRaises(ValueError):self.probes.database_source()
        self.peers.pop()
        self.network['Containers']['f'*64]=dict(Name='foreign')
        with self.assertRaises(self.probes.docker.DockerError):self.probes.database_source()

    def test_wrong_volume_mount_privilege_environment_and_database_id_refused(self):
        original=copy.deepcopy(self.database)
        mutations=[lambda:self.database['HostConfig'].update(Privileged=True),
            lambda:self.database['Config']['Env'].append('POSTGRES_PASSWORD=wrong'),
            lambda:self.database['Mounts'][0].update(Name='foreign'),
            lambda:self.database.update(Id='e'*64),
            lambda:self.database['State'].update(Restarting=True)]
        for mutate in mutations:
            mutate()
            with self.subTest(mutate=mutate),self.assertRaises(self.probes.docker.DockerError):self.probes.database_source()
            self.database=copy.deepcopy(original)

    def test_restart_during_probe_invalidates_observation(self):
        readback=P.SuccessorReadback(self.probes)
        self.database['RestartCount']+=1
        with self.assertRaises(ValueError):readback.check()

    def test_default_switch_constructor_connects_actual_providers(self):
        s=F.M.PurchaseSwitch(self.runtime,self.journal,self.plan,receipt_raw=self.raw,receipt_sha256=F.M.D.sha(self.raw),
            web_read=F.D.DerivationTests.web.__getitem__,manifest_sha256=F.M.D.sha(self.target_files['ai-deployment-manifest.json']),
            guard=lambda *args:True,released=lambda:True,credentials=lambda:None)
        self.assertIs(s.ready.__self__,s.probes)
        self.assertIs(s.purchase_readback.__self__,s.probes)
        self.assertEqual(self.requests,[])


if __name__=='__main__':unittest.main()
