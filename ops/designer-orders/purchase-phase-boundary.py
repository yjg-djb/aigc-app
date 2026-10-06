"""Actual read-only boundary for retired databases and successor selection/start.

The caller owns scoped authorization and backup evidence. This module never uses
the old-only stop guard after new units are selected, starts/stops anything, or
turns Docker observations into purchase/payment acceptance.
"""
import hashlib
import importlib.util
import ipaddress
from pathlib import Path
import re


def load(name):
    path=Path(__file__).with_name(name+'.py')
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value)
    return value


P=load('purchase-successor-probes')


def require(ok,code='PURCHASE_PHASE_BOUNDARY_REFUSED'):
    if ok is not True:raise ValueError(code)


class PhaseBoundary:
    def __init__(self,session,inputs,switch):
        require(inputs.session is session and inputs.C is session.C is switch.C
                and switch.journal.progress is session.progress)
        self.session,self.inputs,self.switch,self.C=session,inputs,switch,session.C
        raw=switch.files['runtime/linux-docker.py'].decode()
        require(raw.count(P.DOCKER_IMPORT)==1)
        self.docker=P.R.module('phase_docker',raw.replace(P.DOCKER_IMPORT,''),
            switch.target/'runtime/linux-docker.py',RUNTIME=switch.new_state.RUNTIME)

    def base(self,action,plan,record):
        s=self.switch
        require(action in ('select','start','stop') and plan==s.plan and record==s.record)
        require(self.inputs.session is self.session and self.inputs.lease() is True
                and self.session.flow.frozen()['plan']==plan and s.closed() is True)
        if s.exists(s.intent):require(self.C.read(s.intent,mode=0o400)==self.C.canonical(record))
        else:require(not s.receipt('start') and not s.receipt('stop'))
        return True

    def environment(self,action,plan,record):
        self.base(action,plan,record)
        s=self.switch
        require(self.inputs.delivery() is True)
        s.binding.baseline_units()
        before,after=s.U.dropins(s.U.BEFORE),s.U.dropins(s.U.AFTER)
        current={unit:self.C.read(s.U.ROOT/(unit+'.d')/s.U.DROPIN,mode=0o644) for unit in s.U.UNITS}
        require(all(current[unit] in (before[unit],after[unit]) for unit in s.U.UNITS))
        state=s.reader.read()
        started=s.receipt('start')
        if not s.exists(s.intent):
            require(current==before and self.session.runtime.configuration()==plan['configurationSha256'])
        if started or state['runtimeTemplateSha256']==record['afterTemplateSha256']:
            require(current==after and s.binding.verify_effective_units('after') is True)
            s.new_state.validate(state,P.R.ID,P.R.AUTHORITY)
        if not started:
            # UnitSelection itself checks the exact directory contents before
            # each replacement. Its temporary file can exist while this guard
            # runs, so do not recursively call UnitSelection.inspect here.
            require(s.stopped() is True)
        elif action!='stop':
            require(state['status'] in ('ready','stopped') and state['pending'] is None)
        require(s.reader.read()==state)
        return self.base(action,plan,record)

    def ids(self,kind):
        require(kind in ('container','network'))
        rows=self.C.docker([kind,'ls',*(['-a'] if kind=='container' else []),'-q','--no-trunc']).decode('ascii').split()
        require(len(rows)==len(set(rows)) and all(re.fullmatch('[a-f0-9]{64}',row) for row in rows))
        return rows

    def resolve(self,kind,state,observed,action):
        s=self.switch;owned={}
        specs=s.template['compose']['services'] if kind=='container' else s.template['networks']
        for role,identifier in state['resources'][kind].items():
            if identifier not in observed:
                require(action=='stop' and state['status']!='ready','PURCHASE_RECORDED_RESOURCE_MISSING')
                continue
            owned[role]=identifier
        pending=state['pending']
        if pending is not None and pending['kind']==kind:
            require(action=='stop')
            role=pending['role'];name=specs[role].get('container_name',specs[role].get('name'))
            candidates=[identifier for identifier,value in observed.items() if value['Name'].removeprefix('/')==name]
            require(len(candidates)<=1)
            if candidates:owned[role]=candidates[0]
        return owned

    def reader(self,value,container,plan):
        name=value['Name'].removeprefix('/')
        require(re.fullmatch('ido-purchase-readback-[a-f0-9]{32}',name) is not None,
                'PURCHASE_FOREIGN_SUCCESSOR_CLIENT')
        s=self.switch;image=self.C.inspect('image',plan['image'])
        require(image['Id']==plan['image'])
        labels=dict(image['Config'].get('Labels') or {})
        labels.update({'io.ido.purchase-migration.plan':s.journal.plan_sha,
                       'io.ido.purchase-migration.role':'schema-readback'})
        env=s.template['compose']['services']['app-db']['environment']
        target=dict(user=env['POSTGRES_USER'],database=env['POSTGRES_DB'])
        binding=dict(databaseContainerId=container,planSha256=s.journal.plan_sha,executionId=P.R.ID,
            containerId=value['Id'],image=plan['image'],name=name,labels=labels,mounts={},
            environment=list(image['Config'].get('Env') or []),
            command=['--input-type=module','--eval',P.B.PROGRAM,self.C.canonical(plan).decode(),self.C.canonical(target).decode()])
        state=P.B.W.container_state(self.C,binding)
        require(state['Status'] in ('created','running','exited')
                and all(state[key] is False for key in ('Paused','Restarting','Dead','OOMKilled')))

    def writers(self,action,plan,record):
        self.base(action,plan,record)
        require(self.inputs.previous_workers() is True)
        self.inventory(action,plan,record)
        return self.base(action,plan,record)

    def live_plan(self,state,containers,networks,volumes):
        """Bind template placeholders to the independently verified running edge.

        The owner state binds the raw template digest, whereas running Keycloak
        contains the actual backend IP. Comparing its environment to the raw
        @PROXY_ADDRESS@ template would reject every correctly started runtime.
        Never learn the expected proxy from Keycloak's environment itself.
        """
        s=self.switch;runtime=self.docker.RUNTIME
        require(state['status']=='ready' and state['pending'] is None)
        require(hashlib.sha256(runtime.canonical(s.template)).hexdigest()
                ==state['runtimeTemplateSha256']==s.record['afterTemplateSha256'])
        require(set(state['resources']['container'])==set(s.template['compose']['services'])
                and set(networks)==set(s.template['networks']))
        edge_id=state['resources']['container']['edge'];edge=containers[edge_id]
        image=self.C.inspect('image',s.template['compose']['services']['edge']['image'])
        require(self.docker.verify_container(edge,s.template,'edge',image,networks,volumes,running=True)==edge_id)
        backend=networks['backend'];endpoint=edge['NetworkSettings']['Networks'][backend['Name']]
        address=runtime.proxy_address(endpoint['IPAddress'])
        member=(backend.get('Containers') or {}).get(edge_id)
        subnet=ipaddress.IPv4Network(backend['IPAM']['Config'][0]['Subnet'])
        require(endpoint['NetworkID']==state['resources']['network']['backend']==backend['Id']
                and type(endpoint['IPPrefixLen']) is int and endpoint['IPPrefixLen']==subnet.prefixlen
                and ipaddress.IPv4Address(address) in subnet
                and isinstance(member,dict) and member['Name']==edge['Name'].removeprefix('/')
                and member['IPv4Address']==address+'/'+str(subnet.prefixlen),
                'PURCHASE_EDGE_PROXY_BINDING_REFUSED')
        for role,network in networks.items():
            members={cid:s.template['compose']['services'][owner]['container_name']
                for owner,cid in state['resources']['container'].items()
                if role in s.template['compose']['services'][owner]['networks']}
            require(self.docker.verify_network(network,s.template['networks'][role],members)
                    ==state['resources']['network'][role]
                    and set(network.get('Containers') or {})==set(members),
                    'PURCHASE_LIVE_NETWORK_MEMBERS_REFUSED')
        # Render only authenticated template bytes with a verified private IP.
        # Keep the raw template and its state/manifest digest unchanged.
        raw=runtime.canonical(s.template)
        for token,value in (('@PROXY_ADDRESS@',address),('@TLS_AUTHORITY_SHA256@',P.R.AUTHORITY),
                            ('@EXECUTION_ID@',P.R.ID)):
            raw=raw.replace(token.encode('ascii'),value.encode('ascii'))
        return runtime.decode(raw,runtime.PLAN_LIMIT)

    def inventory(self,action,plan,record):
        """Read-only inventory; callers separately enforce closed/open admission."""
        require(action in ('select','start','stop') and plan==self.switch.plan and record==self.switch.record)
        s=self.switch;state=s.reader.read();started=s.receipt('start')
        if not started or state['status']=='stopped':require(s.stopped() is True)
        else:
            s.new_state.validate(state,P.R.ID,P.R.AUTHORITY)
            require(action=='stop' or (state['status']=='ready' and state['pending'] is None))
        before=self.ids('container')
        containers={cid:self.C.inspect('container',cid) for cid in before}
        require(all(v['Id']==cid for cid,v in containers.items()))
        network_ids=self.ids('network')
        networks={nid:self.C.inspect('network',nid) for nid in network_ids}
        require(all(v['Id']==nid for nid,v in networks.items()))
        owned=self.resolve('container',state,containers,action)
        own_networks=self.resolve('network',state,networks,action)
        if owned or own_networks:require(started and state['runtimeTemplateSha256']==record['afterTemplateSha256'])
        services=s.template['compose']['services']
        volumes={role:self.C.inspect('volume',spec['name']) for role,spec in s.template['volumes'].items()}
        points=[]
        for role,volume in volumes.items():
            self.docker.verify_volume(volume,s.template['volumes'][role])
            point=Path(volume['Mountpoint'])
            require(point.is_absolute() and str(point)!='/' and '..' not in point.parts)
            points.append(point)
            peers=[cid for cid,v in containers.items() if any(m.get('Name')==volume['Name'] for m in v['Mounts'])]
            require(set(peers)==({owned[role]} if role in owned else set()),'PURCHASE_FOREIGN_SUCCESSOR_VOLUME')
        selected_networks={role:networks[nid] for role,nid in own_networks.items()}
        for role,network in selected_networks.items():
            members={cid:services[owner]['container_name'] for owner,cid in owned.items() if role in services[owner]['networks']}
            require(self.docker.verify_network(network,s.template['networks'][role],members)==own_networks[role])
        live=self.live_plan(state,containers,selected_networks,volumes) if owned and action!='stop' else s.template
        for role,cid in owned.items():
            value=containers[cid];spec=services[role]
            require(value['Name']=='/'+spec['container_name'] and value['Image']==spec['image'])
            if action!='stop':
                image=self.C.inspect('image',spec['image'])
                try:
                    require(self.docker.verify_container(value,live,role,image,selected_networks,volumes,
                        running=value['State']['Status']=='running')==cid)
                except self.docker.DockerError as error:
                    raise ValueError('PURCHASE_LIVE_CONTAINER_REFUSED_'+role.upper().replace('-','_')) from error
            else:
                # Only an owned forward stop can encounter exited/broken runtime
                # containers. Exact IDs originate in owner state or its pending
                # create intent. This branch never authorizes readiness/start.
                require(value['State']['Status'] in ('created','running','exited','dead','removing','restarting','paused'))
                require(all(value['Config']['Labels'].get(k)==v for k,v in spec['labels'].items()))
        aliases={cid:services[role]['container_name'] for role,cid in owned.items()}
        readers=0
        for cid,value in containers.items():
            if cid in owned.values():continue
            for mount in value['Mounts']:
                if mount['RW'] is not True:continue
                source=Path(mount['Source'])
                require(not any(source==p or source.is_relative_to(p) or p.is_relative_to(source) for p in points),
                        'PURCHASE_FOREIGN_SUCCESSOR_DATA_MOUNT')
            mode=value['HostConfig']['NetworkMode']
            if not mode.startswith('container:'):continue
            target=mode.split(':',1)[1].removeprefix('/')
            matches=[identifier for identifier,name in aliases.items() if target==name or
                     (re.fullmatch('[a-f0-9]{1,64}',target) and identifier.startswith(target))]
            if not matches:continue
            require(len(matches)==1 and matches[0]==owned.get('app-db') and state['status']=='ready',
                    'PURCHASE_FOREIGN_SUCCESSOR_CLIENT')
            self.reader(value,matches[0],plan);readers+=1
        require(readers<=1 and set(self.ids('container'))==set(before)
                and set(self.ids('network'))==set(network_ids) and s.reader.read()==state,
                'PURCHASE_SUCCESSOR_INVENTORY_CHANGED')
        return True
