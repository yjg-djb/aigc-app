"""Containment, released-volume checks and bounded maintenance PostgreSQL exit.

Outer loader verifies common/stopped callback and binds this specification to the
maintenance plan. Never construct a production binding from untrusted live inspect.
"""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import time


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

    def verify(self, *, allow_exited=False, allow_created=False):
        from pathlib import Path
        self.guard()
        b = copy.deepcopy(self.binding)
        require(hashlib.sha256(self.C.read(Path(b['launcher']))).hexdigest() == b['launcherSha256'])
        volume = self.C.inspect('volume', b['volume'])
        require(volume['Name'] == b['volume'] and volume['Driver'] == 'local' and volume['Scope'] == 'local'
                and volume.get('Options') in (None, {}) and volume.get('Labels') == b['volumeLabels'])
        value = self.C.inspect('container', b['containerId'])
        host, config, state = value['HostConfig'], value['Config'], value['State']
        environment = config['Env']
        require(isinstance(environment, list) and all(isinstance(item, str) and '=' in item for item in environment))
        actual_env = dict(item.split('=', 1) for item in environment)
        require(len(actual_env) == len(environment) and actual_env == dict(item.split('=', 1) for item in b['environment']))
        require(value['Id'] == b['containerId'] and value['Name'] == '/' + b['name'] and value['Image'] == b['image'])
        require(config['Labels'] == b['containerLabels'] and config['Entrypoint'] == ['/bin/bash']
                and config['Cmd'] == ['/candidate-start.sh', b['role']]
                and config['User'] == '' and config['WorkingDir'] == '')
        require(type(allow_exited) is bool and type(allow_created) is bool and not (allow_exited and allow_created))
        lifecycle = (state['Status'] == 'running' and state['Running'] is True) or (
            allow_exited and state['Status'] == 'exited' and state['Running'] is False and state['ExitCode'] == 0) or (
            allow_created and state['Status'] == 'created' and state['Running'] is False and state['ExitCode'] == 0)
        require(lifecycle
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


class DatabaseTakeover:
    """Create/attach the two stopped runtime volumes under durable one-use claims.

    template/launcher/Attachment come from the verified old release, never live
    container spec adoption. The caller keeps the original lease/window held.
    No credential decryption until BOTH exact containers have passed preflight.
    Interrupted create can recover only a matching, never-started container;
    interrupted start is observation-only, never another private stdin dispatch.
    """
    ROLES = ('app-db', 'identity-db')

    def __init__(self, common, lease, stopped, guard, template, launcher, launcher_sha256,
                 scope_sha256, attachment, credentials):
        self.C, self.lease, self.stopped, self.guard = common, lease, stopped, guard
        self.scope_sha, self.attachment, self.credentials = scope_sha256, attachment, credentials
        self.specs, self.sources, self.attachments = {}, {}, []
        require(re.fullmatch('[a-f0-9]{64}', scope_sha256) is not None)
        require(hashlib.sha256(common.read(Path(launcher))).hexdigest() == launcher_sha256)
        for role in self.ROLES:
            service, volume = template['compose']['services'][role], template['volumes'][role]
            image = common.inspect('image', service['image'])
            require(image['Id'] == service['image'])
            overrides = service['environment']
            require(set(overrides) == {'POSTGRES_USER', 'POSTGRES_DB'})
            require(all(isinstance(v, str) and re.fullmatch('[a-zA-Z0-9_]+', v) for v in overrides.values()))
            environment = list(image['Config'].get('Env') or [])
            # Freeze expected values from the pinned image plus public overrides.
            # Docker may reorder Env; containment rejects changed/duplicate keys.
            for key, value in overrides.items():
                matches = [i for i, item in enumerate(environment) if item.split('=', 1)[0] == key]
                require(len(matches) <= 1)
                if matches:
                    environment[matches[0]] = key + '=' + value
                else:
                    environment.append(key + '=' + value)
            labels = dict(image['Config'].get('Labels') or {})
            labels.update({'io.ido.designer-maintenance': common.ID,
                           'io.ido.designer-maintenance.scope': scope_sha256,
                           'io.ido.designer-maintenance.role': role})
            self.specs[role] = dict(executionId=common.ID, scopeSha256=scope_sha256, role=role,
                image=service['image'], name='ido-designer-maintenance-' + common.ID + '-' + role,
                volume=volume['name'], volumeLabels=volume['labels'], containerLabels=labels,
                launcher=str(launcher), launcherSha256=launcher_sha256, environment=environment)
            # Validate all binding syntax before persisting anything or creating resources.
            DatabaseContainment(common, lease, stopped, {**self.specs[role], 'containerId': '0' * 64},
                                scope_sha256=scope_sha256)
        require(len({v['volume'] for v in self.specs.values()}) == 2)

    def check(self):
        require(self.lease.assert_lease() is True and self.stopped() is True and self.guard() is True)

    def path(self, role, suffix):
        require(role in self.ROLES)
        return self.C.PRIVATE / ('designer-database-' + role + '-' + suffix + '.json')

    def record(self, path, value):
        self.check()
        if not path.exists() and not path.is_symlink():
            self.C.write_new(path, self.C.canonical(value), 0o400)
        require(self.C.read(path, mode=0o400) == self.C.canonical(value))

    def find(self, role):
        name = self.specs[role]['name']
        rows = self.C.docker(['container', 'ls', '-aq', '--no-trunc', '--filter', 'name=^/' + name + '$']).decode().split()
        require(len(rows) <= 1 and all(re.fullmatch('[a-f0-9]{64}', v) for v in rows))
        return rows[0] if rows else None

    def free(self, role):
        spec = self.specs[role]
        volume = self.C.inspect('volume', spec['volume'])
        require(volume['Name'] == spec['volume'] and volume['Driver'] == 'local' and volume['Scope'] == 'local'
                and volume.get('Options') in (None, {}) and volume.get('Labels') == spec['volumeLabels'])
        require(not self.C.docker(['container', 'ls', '-aq', '--no-trunc', '--filter', 'volume=' + spec['volume']]).strip())

    def observe(self, role, *, created=False):
        self.check()
        source = self.sources[role]
        result = source.verify(allow_created=created)
        current = self.C.inspect('container', result['containerId'])
        require(current['Config']['OpenStdin'] is True and current['Config']['Tty'] is False
                and current['HostConfig']['AutoRemove'] is False)
        return current

    def create(self, role):
        spec = self.specs[role]
        intent, bound = self.path(role, 'create'), self.path(role, 'binding')
        identifier = self.find(role)
        require(identifier is None or intent.exists())  # Never adopt a pre-existing foreign name.
        self.record(intent, dict(format='ido-designer-database-create-v1', spec=spec))
        if bound.exists() or bound.is_symlink():
            binding = json.loads(self.C.read(bound, mode=0o400))
            require(binding == {**spec, 'containerId': identifier})
        else:
            if identifier is None:
                # A persisted start claim must never recreate a disappeared owner.
                require(not self.path(role, 'start').exists())
                self.free(role)
                args = ['container', 'create', '--name', spec['name'], '--interactive', '--network', 'none',
                    '--restart', 'no', '--log-driver', 'none', '--memory', '512m', '--pids-limit', '128',
                    '--security-opt', 'no-new-privileges']
                for key, value in spec['containerLabels'].items():
                    args += ['--label', key + '=' + value]
                for item in spec['environment']:
                    args += ['--env', item]
                args += ['--mount', 'type=volume,source=' + spec['volume'] + ',target=/var/lib/postgresql/data',
                    '--mount', 'type=bind,source=' + spec['launcher'] + ',target=/candidate-start.sh,readonly',
                    '--entrypoint', '/bin/bash', spec['image'], '/candidate-start.sh', role]
                self.check()
                raw = self.C.docker(args).decode().strip()
                require(re.fullmatch('[a-f0-9]{64}', raw) is not None and self.find(role) == raw)
                identifier = raw
            binding = {**spec, 'containerId': identifier}
            source = DatabaseContainment(self.C, self.lease, self.stopped, binding, scope_sha256=self.scope_sha)
            source.verify(allow_created=True)
            require(self.C.inspect('container', identifier)['State']['Status'] == 'created')
            self.record(bound, binding)
        self.sources[role] = DatabaseContainment(self.C, self.lease, self.stopped, binding, scope_sha256=self.scope_sha)
        return self.observe(role, created=True)

    def ensure(self):
        self.check()
        # Check both available volumes/names before creating the first resource.
        for role in self.ROLES:
            if self.find(role) is None:
                require(not self.path(role, 'binding').exists() and not self.path(role, 'start').exists())
                self.free(role)
            else:
                require(self.path(role, 'create').exists())
                require(self.C.read(self.path(role, 'create'), mode=0o400) == self.C.canonical(
                    dict(format='ido-designer-database-create-v1', spec=self.specs[role])))
        for role in self.ROLES:
            current = self.create(role)
            require(current['State']['Status'] == 'created' or self.path(role, 'start').exists())
        secret = None
        try:
            for role in self.ROLES:
                current = self.observe(role, created=True)
                path = self.path(role, 'start')
                claim = dict(format='ido-designer-database-start-v1', binding=self.sources[role].binding)
                if path.exists() or path.is_symlink():
                    self.record(path, claim)
                else:
                    require(current['State']['Status'] == 'created')
                    if secret is None:
                        self.check()
                        secret = self.credentials()
                        require(secret.execution_id == self.C.ID)
                    self.record(path, claim)  # Persist BEFORE Docker start or private input.
                    self.check()
                    attachment = self.attachment(current['Id'])
                    self.attachments.append(attachment)
                    frame = secret.frame(role)
                    try:
                        attachment.send(frame, role, self.C.ID)
                    finally:
                        frame[:] = b'\0' * len(frame)
                deadline = time.monotonic() + 45
                while True:
                    current = self.observe(role, created=True)
                    if current['State']['Status'] == 'created':
                        require(time.monotonic() < deadline)
                        time.sleep(.2)
                        continue
                    try:
                        result = self.source(role)
                        self.C.docker(['exec', result['containerId'], 'pg_isready', '-h', '127.0.0.1',
                            '-U', result['user'], '-d', result['database']], timeout=5, limit=1024)
                        raw = self.C.docker(['exec', '-i', result['containerId'], 'psql', '-X', '--no-password',
                            '-U', result['user'], '-d', result['database'], '-qAt', '-v', 'ON_ERROR_STOP=1'],
                            b"BEGIN READ ONLY; SET LOCAL statement_timeout='3s'; SELECT 1; ROLLBACK;", timeout=5, limit=1024)
                        require(raw.strip() == b'1')
                        break
                    except self.C.DeployError:
                        require(time.monotonic() < deadline)
                        time.sleep(.2)
        finally:
            if secret is not None:
                secret.close()
        self.check()
        return DatabaseHandoff(self.C, self.lease, self.stopped,
            {role: source.binding for role, source in self.sources.items()}, scope_sha256=self.scope_sha)

    def source(self, role):
        current = self.observe(role)
        env = dict(item.split('=', 1) for item in self.specs[role]['environment'])
        return dict(containerId=current['Id'], image=self.specs[role]['image'],
                    user=env['POSTGRES_USER'], database=env['POSTGRES_DB'])

    def reopen(self):
        """Reconstruct immutable ownership after retirement without ensuring DBs.

        No live-container observation, credentials, new claim, create or start.
        This only returns bound readers; finish/cleanup must authorize and verify
        its own current stage before acting. In particular it does not grant a
        new maintenance window when the original one has expired.
        """
        require(self.lease.assert_lease() is True)
        sources = {}
        for role in self.ROLES:
            spec = self.specs[role]
            require(self.C.read(self.path(role, 'create'), mode=0o400) == self.C.canonical(
                dict(format='ido-designer-database-create-v1', spec=spec)))
            binding = json.loads(self.C.read(self.path(role, 'binding'), mode=0o400))
            require(set(binding) == {*spec, 'containerId'} and {key: binding[key] for key in spec} == spec)
            source = DatabaseContainment(self.C, self.lease, self.stopped, binding, scope_sha256=self.scope_sha)
            require(self.C.read(self.path(role, 'start'), mode=0o400) == self.C.canonical(
                dict(format='ido-designer-database-start-v1', binding=binding)))
            sources[role] = source
        require(self.lease.assert_lease() is True)
        self.sources = sources
        return DatabaseHandoff(self.C, self.lease, self.stopped,
            {role: source.binding for role, source in sources.items()}, scope_sha256=self.scope_sha)

    def readback(self, expected_identity):
        """Fixed read-only SQL against the exact owned maintenance app-db.

        No credentials or per-query Node container. The original live window,
        lease, closed ingress and stopped business writers remain required.
        This is not an expired-window cleanup authorization.
        """
        return self._readback(expected_identity, lambda: self.source('app-db'), self.check)

    def readback_for_cleanup(self, expected_identity, cleanup_guard):
        """Read only under explicit owned-cleanup authority, without live-window renewal."""
        require(callable(cleanup_guard))
        def check():
            require(self.lease.assert_lease() is True and cleanup_guard() is True)
            self.reopen()  # Revalidate original immutable claims; never provision.
            require(self.stopped() is True)
        def source():
            check()
            bound = self.sources['app-db']
            value = bound.verify()
            env = dict(item.split('=', 1) for item in bound.binding['environment'])
            return dict(containerId=value['containerId'], image=value['image'],
                        user=env['POSTGRES_USER'], database=env['POSTGRES_DB'])
        return self._readback(expected_identity, source, check)

    def _readback(self, expected_identity, source_reader, check):
        require(re.fullmatch('[a-f0-9]{64}', expected_identity) is not None)
        path = Path(__file__).with_name('maintenance-successor-database.py')
        spec = importlib.util.spec_from_file_location('designer_maintenance_ledger', path)
        reader = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(reader)
        source = source_reader()
        before = self.C.inspect('container', source['containerId'])
        raw = self.C.docker(['exec', '-i', '--user', 'postgres', source['containerId'], 'psql', '-X', '--no-password',
            '-h', '/var/run/postgresql', '-p', '5432', '-U', source['user'], '-d', source['database'],
            '-qAt', '-v', 'ON_ERROR_STOP=1'], (reader.BASE.PREFIX + reader.SQL + '\nROLLBACK;\n').encode(),
            timeout=15, limit=65536)
        require(type(raw) is bytes and 0 < len(raw) <= 65536)
        require(source_reader() == source)
        after = self.C.inspect('container', source['containerId'])
        require(before['Id'] == after['Id'] == source['containerId'] and before['Image'] == after['Image'] == source['image']
                and before['RestartCount'] == after['RestartCount']
                and before['State']['StartedAt'] == after['State']['StartedAt'])
        result = reader.classify(reader.BASE.decode(raw), expected_identity, source['database'])
        check()
        return result

    def close(self):
        # Attachment closure is NOT daemon-side termination or permission to
        # remove volumes. DatabaseRetirement owns the separate release protocol.
        for attachment in self.attachments:
            attachment.close()
        self.attachments.clear()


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

    def released_volume(self, role):
        source = self.sources[role]
        source.guard()
        b = source.binding
        volume = self.C.inspect('volume', b['volume'])
        require(volume['Name'] == b['volume'] and volume['Driver'] == 'local'
                and volume['Scope'] == 'local' and volume.get('Options') in (None, {})
                and volume.get('Labels') == b['volumeLabels'])
        peers = self.C.docker(['container', 'ls', '-aq', '--no-trunc', '--filter', 'volume=' + b['volume']])
        require(peers.strip() == b'')
        source.guard()
        return volume

    def verify_released(self):
        observations = {}
        # Re-observe both after the first pass, under the same caller-held lease.
        for pass_number in range(2):
            for role, source in self.sources.items():
                volume = self.released_volume(role)
                if pass_number == 0:
                    observations[role] = copy.deepcopy(volume)
                else:
                    require(volume == observations[role])
                source.guard()
        return True


class DatabaseRetirement:
    """Retire only frozen IDs after durable target-DB preflight; never delete volumes.

    Verified host owns journal, authorization/window/backup guard and authoritative
    target readback. Existing intent replaces fresh SQL only after these exact
    bindings passed preflight, since the databases may already have been stopped.
    """
    def __init__(self, handoff, journal, plan, *, guard, target):
        require(set(plan) == {'executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256'})
        plan_sha = hashlib.sha256(json.dumps([plan[k] for k in ('executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256')],
                                             separators=(',', ':')).encode()).hexdigest()
        require(plan_sha == journal.plan_sha and callable(guard) and callable(target))
        require(all(s.binding['executionId'] == plan['executionId'] for s in handoff.sources.values()))
        self.handoff, self.C, self.journal = handoff, handoff.C, journal
        self.guard, self.target = guard, target
        self.plan = copy.deepcopy(plan)
        self.record = {'format': 'ido-designer-database-retirement-v1', 'planSha256': plan_sha,
            'bindingsSha256': hashlib.sha256(self.C.canonical({r: s.binding for r, s in handoff.sources.items()})).hexdigest()}
        self.intent = self.C.PRIVATE / 'designer-database-retirement.json'

    def check(self):
        require(self.journal.assert_lease() is True)
        require(self.journal.read() == {'planSha256': self.record['planSha256'], 'stage': 'migration-complete'})
        require(self.guard() is True)
        for source in self.handoff.sources.values():
            source.guard()
        require(self.journal.assert_lease() is True)

    def present(self, source):
        identifier = source.binding['containerId']
        rows = self.C.docker(['container', 'ls', '-aq', '--no-trunc', '--filter', 'id=' + identifier]).decode().split()
        require(rows in ([], [identifier]))
        return rows == [identifier]

    def check_intent(self):
        self.check()
        self.verify_receipt()

    def verify_receipt(self):
        """Read bound target-preflight evidence even after successor owns volumes.

        Does not prove release/readiness or authorize an operation. The startup
        host must separately check the current gates, units, lease and phase.
        """
        require(self.journal.assert_lease() is True)
        require(self.journal.read() == {'planSha256': self.record['planSha256'], 'stage': 'migration-complete'})
        require(self.C.read(self.intent, mode=0o400) == self.C.canonical(self.record))
        require(self.journal.assert_lease() is True)
        return True

    def retire(self):
        self.check()
        existing = self.intent.exists() or self.intent.is_symlink()
        if existing:
            self.check_intent()
        # Validate BOTH sources before touching either one.
        for role, source in self.handoff.sources.items():
            if self.present(source):
                source.verify(allow_exited=existing)
            else:
                require(existing)
                self.handoff.released_volume(role)
        if not existing:
            require(self.target() == {'state': 'target', 'schema': '0138_designer_order_intents',
                                     'databaseIdentity': self.plan['databaseIdentity'], 'admissionOpened': False})
            self.check()
            self.C.write_new(self.intent, self.C.canonical(self.record), 0o400)
        self.check_intent()
        for role, source in self.handoff.sources.items():
            if not self.present(source):
                self.handoff.released_volume(role)
                continue
            source.verify(allow_exited=True)
            identifier = source.binding['containerId']
            state = self.C.inspect('container', identifier)['State']
            if state['Running'] is True:
                self.check_intent()
                self.C.docker(['container', 'stop', '--time', '30', identifier])
            self.check_intent()
            source.verify(allow_exited=True)
            state = self.C.inspect('container', identifier)['State']
            require(state['Status'] == 'exited' and state['Running'] is False and state['ExitCode'] == 0)
            self.check_intent()
            self.C.docker(['container', 'rm', identifier])  # No --force or --volumes.
            self.check_intent()
            require(not self.present(source))
            self.handoff.released_volume(role)
        require(self.handoff.verify_released() is True)
        self.check_intent()
        return {'status': 'maintenance-databases-released', 'planSha256': self.record['planSha256'],
                'admissionOpened': False, 'volumesRemoved': False}
