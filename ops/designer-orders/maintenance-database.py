"""Read-only containment checks for an explicitly pinned maintenance PostgreSQL.

Outer loader verifies common/stopped callback and binds this specification to the
maintenance plan. Never construct a production binding from untrusted live inspect.
"""
import copy
import hashlib
import re


def require(ok):
    if not ok:
        raise ValueError('DESIGNER_MAINTENANCE_DATABASE_CONTAINMENT_REFUSED')


class DatabaseContainment:
    def __init__(self, common, lease, stopped, binding, *, scope_sha256):
        # BackupEvidence.scope_sha exists BEFORE backup creation. The final migration
        # plan includes backupSha256 and must not be required to start these databases.
        require(set(binding) == {'executionId', 'scopeSha256', 'role', 'containerId', 'image', 'name', 'volume',
                                 'volumeLabels', 'containerLabels', 'launcher', 'launcherSha256', 'environment'})
        require(re.fullmatch('[a-f0-9]{32}', binding['executionId']) is not None)
        require(all(re.fullmatch('[a-f0-9]{64}', binding[key]) is not None
                    for key in ('scopeSha256', 'containerId', 'launcherSha256')))
        require(isinstance(scope_sha256, str) and scope_sha256 == binding['scopeSha256'])
        require(binding['role'] in ('app-db', 'identity-db'))
        require(re.fullmatch('sha256:[a-f0-9]{64}', binding['image']) is not None)
        require(all(re.fullmatch('[a-z0-9][a-z0-9_.-]{0,127}', binding[key]) is not None for key in ('name', 'volume')))
        require(isinstance(binding['launcher'], str) and binding['launcher'].startswith('/')
                and '..' not in binding['launcher'].split('/'))
        require(isinstance(binding['volumeLabels'], dict) and isinstance(binding['containerLabels'], dict))
        require(isinstance(binding['environment'], list) and all(isinstance(v, str) and '=' in v for v in binding['environment'])
                and len({v.split('=', 1)[0] for v in binding['environment']}) == len(binding['environment']))
        labels = binding['containerLabels']
        require(labels.get('io.ido.designer-maintenance') == binding['executionId']
                and labels.get('io.ido.designer-maintenance.scope') == binding['scopeSha256']
                and labels.get('io.ido.designer-maintenance.role') == binding['role'])
        self.C, self.lease, self.stopped = common, lease, stopped
        self.binding = copy.deepcopy(binding)

    def guard(self):
        require(self.lease.assert_lease() is True)
        # Existing verified stopped-runtime check includes admission, units,
        # runtime state and absence of original runtime containers/networks.
        require(self.stopped() is True)

    def verify(self):
        from pathlib import Path
        self.guard()
        b = copy.deepcopy(self.binding)
        require(hashlib.sha256(self.C.read(Path(b['launcher']))).hexdigest() == b['launcherSha256'])
        volume = self.C.inspect('volume', b['volume'])
        require(volume['Name'] == b['volume'] and volume['Driver'] == 'local' and volume['Scope'] == 'local'
                and volume.get('Options') in (None, {}) and volume.get('Labels') == b['volumeLabels'])
        value = self.C.inspect('container', b['containerId'])
        host, config, state = value['HostConfig'], value['Config'], value['State']
        require(value['Id'] == b['containerId'] and value['Name'] == '/' + b['name'] and value['Image'] == b['image'])
        require(config['Labels'] == b['containerLabels'] and config['Entrypoint'] == ['/bin/bash']
                and config['Cmd'] == ['/candidate-start.sh', b['role']] and config['Env'] == b['environment']
                and config['User'] == '' and config['WorkingDir'] == '')
        require(state['Status'] == 'running' and state['Running'] is True
                and all(state[key] is False for key in ('Paused', 'Restarting', 'Dead', 'OOMKilled'))
                and state.get('Error', '') == '')
        require(host['NetworkMode'] == 'none' and not host['PortBindings'] and host['PublishAllPorts'] is False
                and host['Privileged'] is False and not host.get('CapAdd') and not host.get('Devices') and not host.get('DeviceRequests')
                and host.get('PidMode', '') == '' and host.get('IpcMode') == 'private'
                and host['SecurityOpt'] in (['no-new-privileges'], ['no-new-privileges=true'])
                and host['RestartPolicy']['Name'] == 'no' and host['LogConfig']['Type'] == 'none'
                and host['Memory'] == 512 * 1024 * 1024 and host['PidsLimit'] == 128)
        require(not value['NetworkSettings']['Ports'] and set(value['NetworkSettings']['Networks']) == {'none'})
        require(len(value['Mounts']) == 2)
        mounts = {mount['Destination']: mount for mount in value['Mounts']}
        require(set(mounts) == {'/candidate-start.sh', '/var/lib/postgresql/data'})
        launcher, data = mounts['/candidate-start.sh'], mounts['/var/lib/postgresql/data']
        require(launcher['Type'] == 'bind' and launcher['Source'] == b['launcher'] and launcher['RW'] is False
                and data['Type'] == 'volume' and data['Name'] == b['volume'] and data['RW'] is True
                and data['Source'] == volume['Mountpoint'])
        peers = self.C.docker(['container', 'ls', '-aq', '--no-trunc', '--filter', 'volume=' + b['volume']]).decode().split()
        require(peers == [b['containerId']])  # Includes stopped containers that could resume writing.
        self.guard()
        final = self.C.inspect('container', b['containerId'])
        require(all(final[key] == value[key] for key in ('Id', 'Image', 'Name', 'State', 'Config', 'HostConfig', 'NetworkSettings')))
        # Docker may enumerate its mount map in a different order on the second inspect.
        require(len(final['Mounts']) == 2 and {m['Destination']: m for m in final['Mounts']} == mounts)
        require(self.binding == b)
        return {'containerId': b['containerId'], 'image': b['image'], 'volume': b['volume'],
                'scopeSha256': b['scopeSha256'], 'role': b['role']}


class DatabaseHandoff:
    """Read-only start interlock: both pinned volumes must have no attachments.

    A stopped container still owns an attachment and can be restarted. The
    maintenance host must separately stop/remove its owned containers, never
    remove volumes. This observation cannot authorize that removal itself.
    """
    def __init__(self, common, lease, stopped, bindings, *, scope_sha256):
        require(set(bindings) == {'app-db', 'identity-db'})
        self.sources = {role: DatabaseContainment(common, lease, stopped, binding, scope_sha256=scope_sha256)
                        for role, binding in bindings.items()}
        require(all(source.binding['role'] == role for role, source in self.sources.items()))
        require(len({source.binding['executionId'] for source in self.sources.values()}) == 1)
        require(len({source.binding['volume'] for source in self.sources.values()}) == 2)
        require(len({source.binding['containerId'] for source in self.sources.values()}) == 2)
        self.C = common

    def verify_released(self):
        observations = {}
        # Re-observe both after the first pass, under the same caller-held lease.
        for pass_number in range(2):
            for role, source in self.sources.items():
                source.guard()
                b = source.binding
                volume = self.C.inspect('volume', b['volume'])
                require(volume['Name'] == b['volume'] and volume['Driver'] == 'local'
                        and volume['Scope'] == 'local' and volume.get('Options') in (None, {})
                        and volume.get('Labels') == b['volumeLabels'])
                peers = self.C.docker(['container', 'ls', '-aq', '--no-trunc', '--filter', 'volume=' + b['volume']])
                require(peers.strip() == b'')
                if pass_number == 0:
                    observations[role] = copy.deepcopy(volume)
                else:
                    require(volume == observations[role])
                source.guard()
        return True
