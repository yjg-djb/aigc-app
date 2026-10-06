"""Real closed-gate successor health and read-only purchase structure providers.

No schema installation, business requests or gate opening. Uses the successor's
actual app-db ID/volume/network and the source-verified purchase image; private
credentials exist only in the existing bounded stdin protocol.
"""
import copy
import importlib.util
import json
from pathlib import Path
import re


def load(name):
    path=Path(__file__).with_name(name+'.py')
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module


R=load('purchase-runtime')
B=load('purchase-readback')
DOCKER_IMPORT='''SPEC = importlib.util.spec_from_file_location("ido_docker_runtime", Path(__file__).with_name("linux-runtime.py"))
RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNTIME)
'''


def require(ok):
    if ok is not True: raise ValueError('PURCHASE_SUCCESSOR_PROBE_REFUSED')


class PurchaseSuccessorProbes:
    def __init__(self,switch,credentials):
        require(callable(credentials))
        self.switch,self.C,self.credentials=switch,switch.C,credentials
        # These bytes were derived and verified by PurchaseSwitch; no sibling
        # filesystem import may replace the pinned runtime module.
        raw=switch.files['runtime/linux-docker.py'].decode()
        require(raw.count(DOCKER_IMPORT)==1)
        self.docker=R.module('purchase_probe_docker',raw.replace(DOCKER_IMPORT,''),
            switch.target/'runtime/linux-docker.py',RUNTIME=switch.new_state.RUNTIME)
        self.H=R.algorithm('health');self.H.AUTHORITY=R.AUTHORITY
        contract=json.loads(switch.files['release/'+R.ID+'/designer-deployment-contract.json'])
        release=switch.template['compose']['services']['api']['environment']['APP_RELEASE_SHA']
        require(isinstance(release,str) and re.fullmatch('[a-f0-9]{40}',release) is not None
                and contract['sourceCommit']==release and contract['schema']==switch.manifest['schema'])
        manifest=copy.deepcopy(switch.manifest)
        # HTTP releaseSha is the inherited deployment contract, not proof of
        # composite purchase source. switch.delivery checks the latter separately.
        manifest['apiSourceCommit']=release
        self.request=self.H.get
        self.health=self.H.RuntimeHealth(self.C,switch.binding,
            {'after':dict(manifest=manifest,template=switch.template,state=switch.new_state)},
            lambda:switch.reader.read(),lambda:not switch.closed(),self.get)

    def guard(self):
        require(self.switch.service_guard('start') is True)
        require(self.switch.receipt('start') is True and self.switch.receipt('stop') is False)
        return True

    def get(self,path):
        self.guard()
        status,raw=self.request(path)
        require(type(status) is int and type(raw) is bytes and len(raw)<=65536)
        if path=='/manage/':
            require(status==200 and raw==self.switch.files['management-web/index.html'])
        self.guard()
        return status,raw

    def ready(self):
        self.guard()
        require(self.health.verify_ready('after',False) is True)
        self.guard()
        return True

    def database_source(self):
        self.guard()
        s=self.switch
        state=s.reader.read();s.new_state.validate(state,R.ID,R.AUTHORITY)
        require(state['status']=='ready' and state['pending'] is None)
        service=s.template['compose']['services']['app-db']
        cid=state['resources']['container']['app-db']
        volume=s.template['volumes']['app-db']
        require(state['resources']['volume']['app-db']==volume['name'])
        inspected_volume=self.C.inspect('volume',volume['name'])
        self.docker.verify_volume(inspected_volume,volume)
        peers=self.C.docker(['container','ls','-aq','--no-trunc','--filter','volume='+volume['name']]).decode().split()
        require(peers==[cid])  # Includes stopped containers; no other volume owner.
        networks={}
        for role in service['networks']:
            value=self.C.inspect('network',state['resources']['network'][role])
            members={identifier:s.template['compose']['services'][member_role]['container_name']
                for member_role,identifier in state['resources']['container'].items()
                if role in s.template['compose']['services'][member_role]['networks']}
            require(self.docker.verify_network(value,s.template['networks'][role],members)==state['resources']['network'][role])
            networks[role]=value
        value=self.C.inspect('container',cid)
        image=self.C.inspect('image',service['image'])
        require(self.docker.verify_container(value,s.template,'app-db',image,networks,
                                            {'app-db':inspected_volume},running=True)==cid)
        require(type(value['RestartCount']) is int and value['RestartCount']>=0
                and isinstance(value['State']['StartedAt'],str) and bool(value['State']['StartedAt']))
        env=service['environment']
        require(all(isinstance(env[k],str) and re.fullmatch('[a-z][a-z0-9_]{0,62}',env[k]) is not None
                    for k in ('POSTGRES_USER','POSTGRES_DB')))
        source=dict(containerId=cid,image=service['image'],user=env['POSTGRES_USER'],database=env['POSTGRES_DB'])
        self.guard();require(s.reader.read()==state)
        return source,dict(state=state,restartCount=value['RestartCount'],startedAt=value['State']['StartedAt'])

    def purchase_readback(self):
        return SuccessorReadback(self)()


class SuccessorReadback(B.ReadbackProcess):
    def __init__(self,probes):
        self.probes,self.C=probes,probes.C
        self.plan=copy.deepcopy(probes.switch.plan)
        self.sha=B.W.HOST.plan_sha(self.plan)
        self.credentials=probes.credentials
        self.expected_source=self.snapshot=None
        source=self.check()
        image=self.C.inspect('image',self.plan['image'])
        require(image['Id']==self.plan['image'])
        labels=dict(image['Config'].get('Labels') or {})
        labels.update({'io.ido.purchase-migration.plan':self.sha,'io.ido.purchase-migration.role':'schema-readback'})
        # Uses modules already in the fixed purchase image. No host source mount
        # or retired installer binding is carried into successor verification.
        self.spec=dict(databaseContainerId=source['containerId'],planSha256=self.sha,
            executionId=self.plan['executionId'],image=self.plan['image'],labels=labels,
            environment=list(image['Config'].get('Env') or []),mounts={})

    def check(self):
        require(self.probes.guard() is True and self.probes.switch.plan==self.plan
                and self.probes.switch.journal.plan_sha==self.sha)
        source,snapshot=self.probes.database_source()
        require(self.expected_source is None or source==self.expected_source)
        require(self.snapshot is None or snapshot==self.snapshot)
        self.snapshot=copy.deepcopy(snapshot)
        return source

    def template_binding(self):return copy.deepcopy(self.spec)

    def binding_unchanged(self,original):return self.spec==original
