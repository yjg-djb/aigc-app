"""Read-only stopped purchase boundary, before successor selection.

Uses fixed takeover specs and durable claims, not container labels as authority.
No stop/create/start, database writes, secret access or implicit cleanup. The
verified loader remains responsible for host/source provenance. This checks the
candidate's Docker storage/network boundary, not arbitrary host-root activity.
"""
import copy
import importlib.util
from pathlib import Path
import re


def load(name):
    path=Path(__file__).with_name(name+'.py')
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value)
    return value


P=load('purchase-session')
B=load('purchase-readback')
H=load('purchase-host-inputs')


def require(ok, code='PURCHASE_STOPPED_WRITERS_REFUSED'):
    if ok is not True:raise ValueError(code)


def forbidden(*args):
    raise ValueError('PURCHASE_WRITER_CHECK_CANNOT_MUTATE')


class StoppedWriters:
    def __init__(self, session, inputs):
        require(inputs.session is session and inputs.C is session.C)
        self.session,self.inputs,self.C=session,inputs,session.C
        raw=inputs.files['runtime/linux-admission.py']
        self.gate=P.S.R.module('purchase_stopped_gate',raw,Path(H.D.AFTER)/'runtime/linux-admission.py')
        require(self.gate.DIRECTORY==Path(H.D.AFTER)/'admission')

    def base(self, scope):
        s=self.session
        require(self.inputs.lease() is True and self.inputs.session is s and s.flow is not None)
        require(scope==s.flow.scope and s.verify_sources() is True)
        record=s.stop.guard()
        require(scope=={**s.scope,'stopIntentSha256':P.F.B.digest(record)})
        require(s.read(s.stop.dispatch)==dict(format='ido-purchase-stop-dispatch-v1',
                                              stopIntentSha256=P.F.B.digest(record)))
        require(self.gate.verify() is False and s.runtime.stopped() is True)
        return True

    def resources(self, scope):
        self.base(scope)
        return self._resources(scope,lambda:self.base(scope))

    def _resources(self, scope, guard):
        runtime,files=self.session.runtime.public_files()
        name='release/'+P.S.R.ID+'/service-start.sh'
        scope_sha=P.F.B.digest({'format':'ido-designer-backup-scope-v1',**scope})
        return P.PurchaseDatabaseTakeover(self.C,self.session,guard,guard,
            runtime['template'],str(P.S.R.ROOT/name),P.S.R.sha(files[name]),scope_sha,forbidden,forbidden)

    def rows(self, *filters):
        raw=self.C.docker(['container','ls','-aq','--no-trunc',
                           *[part for value in filters for part in ('--filter',value)]])
        rows=raw.decode('ascii').split()
        require(len(rows)==len(set(rows)) and all(re.fullmatch('[a-f0-9]{64}',row) for row in rows))
        return rows

    def binding(self, resources, role):
        value=self.session.read(resources.path(role,'binding'))
        require(set(value)=={*resources.specs[role],'containerId'}
                and value=={**resources.specs[role],'containerId':value['containerId']}
                and re.fullmatch('[a-f0-9]{64}',value['containerId']) is not None)
        return value

    def worker(self, resources, scope, *, read_guard=None):
        s=self.session;frozen=s.flow.frozen();require(frozen is not None)
        binding=self.binding(resources,'app-db');env=dict(item.split('=',1) for item in binding['environment'])
        source=dict(containerId=binding['containerId'],image=binding['image'],
                    user=env['POSTGRES_USER'],database=env['POSTGRES_DB'])
        guard=(lambda:self.base(scope)) if read_guard is None else read_guard
        require(callable(guard))
        worker=P.F.W.PurchaseWorker(self.C,s.flow.journal(frozen),frozen['plan'],source,s.directory,
                                    s.verify_sources,guard)
        return worker,source

    def retirement(self, resources, scope, *, read_guard=None):
        path=self.C.PRIVATE/'purchase-database-retirement.json'
        if not self.session.exists(path):return False
        bindings={role:self.binding(resources,role) for role in resources.ROLES}
        worker,_=self.worker(resources,scope,read_guard=read_guard)
        worker.binding=self.session.read(worker.path('binding'))
        # Original installer is rechecked, never inferred from a retirement flag.
        require(P.R.stopped_worker(worker) is True)
        frozen=self.session.flow.frozen();journal=self.session.flow.journal(frozen)
        require(journal.read()==dict(planSha256=journal.plan_sha,stage='purchase-complete'))
        expected=dict(format='ido-purchase-database-retirement-v1',planSha256=journal.plan_sha,
            bindingsSha256=P.F.B.digest(bindings),workerBindingSha256=P.F.B.digest(worker.binding))
        require(self.session.read(path)==expected)
        return True

    def owned_peer(self, value, resources, scope, *, read_guard=None):
        worker,source=self.worker(resources,scope,read_guard=read_guard)
        name=value['Name'].removeprefix('/')
        binding={**copy.deepcopy(worker.spec),'containerId':value['Id']}
        if name==worker.spec['name']:
            require(self.session.read(worker.path('create'))==dict(format='ido-purchase-worker-create-v1',spec=worker.spec))
            if self.session.exists(worker.path('binding')):
                require(self.session.read(worker.path('binding'))==binding)
            else:
                require(value['State']['Status']=='created' and not self.session.exists(worker.path('dispatch')))
            if value['State']['Status']!='created':
                require(self.session.read(worker.path('dispatch'))==dict(format='ido-purchase-worker-dispatch-v1',binding=binding))
        else:
            require(re.fullmatch('ido-purchase-readback-[a-f0-9]{32}',name) is not None,
                    'PURCHASE_FOREIGN_DATABASE_CLIENT')
            binding['name']=name
            binding['labels']['io.ido.purchase-migration.role']='schema-readback'
            target={key:source[key] for key in ('user','database')}
            binding['command']=['--input-type=module','--eval',B.PROGRAM,
                                self.C.canonical(worker.plan).decode(),self.C.canonical(target).decode()]
        state=P.F.W.container_state(self.C,binding)
        require(state['Status'] in ('created','running','exited')
                and all(state[key] is False for key in ('Paused','Restarting','Dead','OOMKilled')))
        return name!=worker.spec['name']

    def verify(self, scope):
        self.base(scope)
        require(self.inputs.delivery() is True and self.inputs.previous_workers() is True)
        # This pass only reads host facts. Full configuration/service checks
        # fence it at entry and exit; inner containment reads retain live lease,
        # source, original claim, clock and closed-gate checks without rescanning
        # all runtime files and systemd units for every individual database.
        # Nothing is cached between passes or across a mutating operation.
        s=self.session;record=s.read(s.stop.intent)
        require(scope=={**s.scope,'stopIntentSha256':P.F.B.digest(record)})
        def read_guard():
            require(self.inputs.lease() is True and self.inputs.session is s
                    and self.session is s and scope==s.flow.scope and s.verify_sources() is True)
            require(s.read(s.stop.intent)==record and s.read(s.stop.dispatch)==dict(
                format='ido-purchase-stop-dispatch-v1',stopIntentSha256=P.F.B.digest(record)))
            require(s.stop.clock.elapsed(record['started'],s.stop.clock.clock())<record['windowSeconds'])
            require(self.gate.verify() is False and s.runtime.gate.verify() is False)
            return True
        read_guard()
        resources=self._resources(scope,read_guard)
        # Worker metadata is also read-only here. Use this same pass's live
        # guard, enclosed by full entry/exit checks, rather than recursively
        # rescanning systemd/runtime configuration for each observed peer.
        retiring=self.retirement(resources,scope,read_guard=read_guard)
        owners={};mountpoints=[];aliases={}
        for role,spec in resources.specs.items():
            volume=self.C.inspect('volume',spec['volume'])
            mountpoint=Path(volume['Mountpoint'])
            require(mountpoint.is_absolute() and '..' not in mountpoint.parts and str(mountpoint)!='/')
            mountpoints.append(mountpoint)
            peers=self.rows('volume='+spec['volume'])
            require(len(peers)<=1,'PURCHASE_EXTRA_VOLUME_OWNER')
            if not peers:
                require(not self.session.exists(resources.path(role,'binding')) or retiring,
                        'PURCHASE_DATABASE_OWNER_DISAPPEARED')
                resources.free(role)
                continue
            identifier=peers[0]
            require(self.session.read(resources.path(role,'create'))==dict(format='ido-designer-database-create-v1',spec=spec))
            binding={**spec,'containerId':identifier}
            state=self.C.inspect('container',identifier)['State']
            if self.session.exists(resources.path(role,'binding')):
                require(self.binding(resources,role)==binding)
            else:
                require(state['Status']=='created' and not self.session.exists(resources.path(role,'start')))
            if state['Status']!='created':
                require(self.session.read(resources.path(role,'start'))==dict(format='ido-designer-database-start-v1',binding=binding))
            contained=P.D.DatabaseContainment(self.C,self.session,read_guard,binding,
                                               scope_sha256=resources.scope_sha)
            contained.verify(allow_created=state['Status']=='created',allow_exited=retiring and state['Status']=='exited')
            owners[identifier]=role;aliases[identifier]=spec['name']
        before=self.rows();readers=0
        for identifier in before:
            value=self.C.inspect('container',identifier);require(value['Id']==identifier)
            if identifier in owners:continue  # Full mount/network spec checked above.
            for mount in value['Mounts']:
                if mount['RW'] is not True:continue
                source=Path(mount['Source'])
                require(not any(source==point or source.is_relative_to(point) or point.is_relative_to(source)
                                for point in mountpoints),'PURCHASE_FOREIGN_DATA_MOUNT')
            network=value['HostConfig']['NetworkMode']
            if not network.startswith('container:'):continue
            reference=network.split(':',1)[1].removeprefix('/')
            matched=[cid for cid,name in aliases.items() if reference==name or
                     (re.fullmatch('[a-f0-9]{1,64}',reference) and cid.startswith(reference))]
            if not matched:continue
            require(len(matched)==1 and owners[matched[0]]=='app-db','PURCHASE_FOREIGN_DATABASE_CLIENT')
            readers+=int(self.owned_peer(value,resources,scope,read_guard=read_guard))
        require(readers<=1 and set(self.rows())==set(before),'PURCHASE_DATABASE_CLIENTS_CHANGED')
        self.base(scope)
        read_guard()
        return True
