"""Readonly live dual-database binding for the authenticated R11 host.

No CLI, SQL, mutation, or credential reads. Reuses the exact Docker verification
code already authenticated with each runtime. The shared deployment lease and
two matching observations bound this proof; it is not a writer barrier.
"""
import copy
import hashlib
import json
from pathlib import PurePosixPath
import re
import types

ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
ROLES = ('app-db', 'identity-db')
HEX = re.compile('[0-9a-f]{64}')
IMPORT = ('SPEC = importlib.util.spec_from_file_location("ido_docker_runtime", Path(__file__).with_name("linux-runtime.py"))\n'
          'RUNTIME = importlib.util.module_from_spec(SPEC)\nSPEC.loader.exec_module(RUNTIME)\n')
STATE_FIELDS = ('Status', 'Running', 'Paused', 'Restarting', 'OOMKilled', 'Dead', 'Pid',
                'ExitCode', 'Error', 'StartedAt', 'FinishedAt')


class BindingRefused(Exception):
    pass


def require(ok):
    if ok is not True:
        raise BindingRefused('REVIEW11_LIVE_DATABASE_BINDING_REFUSED')


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def absolute(value):
    require(type(value) is str and value.startswith('/') and not value.startswith('//')
            and '\\' not in value and '\x00' not in value)
    path = PurePosixPath(value)
    require(str(path) == value and '..' not in path.parts and value != '/')
    return path


def overlaps(a, b):
    return a == b or a in b.parents or b in a.parents


def container_projection(value):
    # Health log timestamps advance during ordinary Docker health probes. Neither
    # identity nor storage ownership depends on those logs; readiness is separate.
    result = {k: copy.deepcopy(value[k]) for k in
              ('Id', 'Name', 'Image', 'Config', 'HostConfig', 'RestartCount', 'NetworkSettings')}
    result['State'] = {k: value['State'][k] for k in STATE_FIELDS}
    result['Mounts'] = sorted(copy.deepcopy(value['Mounts']), key=lambda row: row['Destination'])
    result['HostConfig']['Mounts'] = sorted(result['HostConfig'].get('Mounts') or [], key=lambda row: row['Target'])
    return result


class StrictDatabaseBinding:
    def __init__(self, host):
        try:
            self.host = host
            self.pins = {}
            require(host.lease() is True and host.prepared.recheck() is True)
            for key, files in (('before', host.prepared.parent_files), ('after', host.prepared.expected_files)):
                self.pins[key] = {name: hashlib.sha256(files[name]).hexdigest() for name in
                    ('runtime/linux-docker.py', 'runtime/linux-runtime.py', 'runtime/linux-runtime-template.json')}
        except BaseException:
            raise BindingRefused('REVIEW11_LIVE_DATABASE_BINDING_REFUSED') from None

    def _authenticated(self, state):
        h = self.host
        require(h.lease() is True and h.prepared.recheck() is True)
        keys = [key for key, runtime in h.runtimes.items()
                if runtime['manifest']['newTemplateSha256'] == state.get('runtimeTemplateSha256')]
        require(len(keys) == 1)
        key = keys[0]
        files = h.prepared.parent_files if key == 'before' else h.prepared.expected_files
        require({name: hashlib.sha256(files[name]).hexdigest() for name in self.pins[key]} == self.pins[key])
        runtime = h.runtimes[key]
        runtime['state'].validate(state, ID, AUTHORITY)
        require(state['status'] == 'ready' and state['pending'] is None)
        raw = files['runtime/linux-docker.py']
        require(type(raw) is bytes and raw.count(IMPORT.encode()) == 1)
        verifier = types.ModuleType('review11_authenticated_live_docker')
        verifier.__file__ = '<authenticated-live-docker>'
        verifier.RUNTIME = runtime['state'].RUNTIME
        exec(compile(raw.replace(IMPORT.encode(), b''), verifier.__file__, 'exec'), verifier.__dict__)
        # DB specs have no proxy dependency. Render the two public fixed identity
        # substitutions in memory, without load_template() touching ambient files.
        def render(value):
            if type(value) is dict:
                return {k: render(v) for k, v in value.items()}
            if type(value) is list:
                return [render(v) for v in value]
            if type(value) is str:
                return value.replace('@EXECUTION_ID@', ID).replace('@TLS_AUTHORITY_SHA256@', AUTHORITY)
            return value
        template = json.loads(files['runtime/linux-runtime-template.json'])
        require(canonical(template) == canonical(runtime['template']))
        plan = render(template)
        services = plan['compose']['services']
        require(set(state['resources']['container']) == set(services)
                and set(state['resources']['volume']) == set(ROLES))
        return key, verifier, plan

    def _ids(self):
        raw = self.host.C.docker(['container', 'ls', '--all', '--quiet', '--no-trunc'], timeout=20, limit=266240)
        require(type(raw) is bytes and len(raw) <= 266240)
        rows = raw.decode('ascii').splitlines()
        require(len(rows) <= 4096 and len(set(rows)) == len(rows)
                and all(HEX.fullmatch(x) is not None for x in rows))
        return sorted(rows)

    def _observe(self, state, verifier, plan):
        C = self.host.C
        resources = state['resources']
        ids = self._ids()
        owners = {role: resources['container'][role] for role in ROLES}
        require(all(cid in ids for cid in owners.values()) and len(set(owners.values())) == 2)
        volumes, networks, images, containers = {}, {}, {}, {}
        for role in ROLES:
            spec = plan['volumes'][role]
            require(resources['volume'][role] == spec['name'])
            value = C.inspect('volume', spec['name'])
            verifier.verify_volume(value, spec)
            absolute(value['Mountpoint'])
            volumes[role] = value
        points = {role: absolute(v['Mountpoint']) for role, v in volumes.items()}
        require(not overlaps(points[ROLES[0]], points[ROLES[1]]))
        network_roles = set(n for role in ROLES for n in plan['compose']['services'][role]['networks'])
        for network_role in sorted(network_roles):
            cid = resources['network'][network_role]
            require(type(cid) is str and HEX.fullmatch(cid) is not None)
            value = C.inspect('network', cid)
            require(value['Id'] == cid)
            members = {identifier: plan['compose']['services'][role]['container_name']
                       for role, identifier in resources['container'].items()
                       if network_role in plan['compose']['services'][role]['networks']}
            verifier.verify_network(value, plan['networks'][network_role], members)
            networks[network_role] = value
        for role in ROLES:
            expected = plan['compose']['services'][role]['image']
            if expected not in images:
                images[expected] = C.inspect('image', expected)
            value = C.inspect('container', owners[role])
            require(value['Id'] == owners[role] and type(value['RestartCount']) is int and value['RestartCount'] >= 0
                    and type(value['State']['StartedAt']) is str and bool(value['State']['StartedAt']))
            verifier.verify_container(value, plan, role, images[expected], networks, volumes, running=True)
            for n in plan['compose']['services'][role]['networks']:
                endpoint = value['NetworkSettings']['Networks'][networks[n]['Name']]
                member = networks[n]['Containers'][value['Id']]
                require(member['IPv4Address'] == endpoint['IPAddress'] + '/' + str(endpoint['IPPrefixLen'])
                        and member['EndpointID'] == endpoint['EndpointID'])
            containers[role] = value
        peers = {}
        owner_names = {plan['compose']['services'][role]['container_name'] for role in ROLES}
        for cid in ids:
            if cid in owners.values():
                continue
            peer = C.inspect('container', cid)
            require(peer['Id'] == cid and type(peer['Mounts']) is list)
            for m in peer['Mounts']:
                require(type(m) is dict and type(m.get('RW')) is bool and m.get('Type') in ('bind', 'volume', 'tmpfs'))
                if not m['RW']:
                    continue
                if m['Type'] == 'tmpfs':
                    require(m.get('Source') in (None, ''))
                    continue
                source = absolute(m['Source'])
                require(not any(overlaps(source, p) for p in points.values())
                        and m.get('Name') not in {v['Name'] for v in volumes.values()})
            mode = peer['HostConfig']['NetworkMode']
            require(type(mode) is str)
            if mode.startswith('container:'):
                target = mode[len('container:'):]
                require(bool(target) and target not in owner_names
                        and not any(x.startswith(target) for x in owners.values()))
            peers[cid] = {'Id': cid, 'Mounts': sorted(peer['Mounts'], key=lambda m: m['Destination']),
                          'NetworkMode': mode}
        require(self._ids() == ids)
        return {'owners': {r: container_projection(v) for r, v in containers.items()},
                'volumes': volumes, 'networks': networks, 'images': images, 'peers': peers, 'ids': ids}

    def binding(self, state):
        return self.binding_role(state, 'app-db')

    def binding_role(self, state, role):
        try:
            require(role in ROLES and type(state) is dict)
            state = copy.deepcopy(state)
            h = self.host
            require(h.reader.read() == state)
            key, verifier, plan = self._authenticated(state)
            first = self._observe(state, verifier, plan)
            require(h.lease() is True and h.reader.read() == state)
            second = self._observe(state, verifier, plan)
            require(canonical(first) == canonical(second))
            require(self._authenticated(state)[0] == key and h.reader.read() == state and h.lease() is True)
            own = second['owners'][role]
            return (own['Id'], own['Image'], own['RestartCount'], own['State']['StartedAt'],
                    digest({'runtime': key, 'state': state, 'sourcePins': self.pins[key], 'binding': second}))
        except BaseException:
            raise BindingRefused('REVIEW11_LIVE_DATABASE_BINDING_REFUSED') from None
