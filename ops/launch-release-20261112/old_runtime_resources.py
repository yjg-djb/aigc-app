"""Read-only old-runtime resource proof for the existing maintenance flow.

Production construction authenticates the fixed historical publisher before
loading the old runtime. No Docker stop/start/rm, credentials, volume mounting,
handoff writes, or standalone execution authority is provided here.
"""
import copy
from functools import lru_cache
import importlib.util
import os
from pathlib import Path
import pwd
import re
import socket
import stat
import sys
import types

import host_unit_control as H
import maintenance_journal as M
import maintenance_flow as F

BASELINE_SHA = '1be80f988c873e18a39b4a5bff9b2c7204fae83517eb2e5d017e7ec4fc50c896'
LABEL = 'io.ido.mobile-candidate-deployment'
LIMIT = 1048576


def require(value, code):
    if value is not True:
        raise ValueError('RESOURCE_' + code)


def inspection_ids(identifiers):
    # Exact full identities from authenticated state/template, never CLI options.
    require(type(identifiers) in (list, tuple) and 1 <= len(identifiers) <= 6
        and all(type(i) is str and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}', i)
                for i in identifiers) and len(set(identifiers)) == len(identifiers), 'INSPECT_IDS')
    return list(identifiers)


def inspection_rows(value, kind, identifiers):
    ids = inspection_ids(identifiers)
    require(kind in ('container', 'network', 'volume', 'image'), 'INSPECT_KIND')
    key = 'Name' if kind == 'volume' else 'Id'
    require(type(value) is list and len(value) == len(ids)
        and all(type(row) is dict and type(row.get(key)) is str for row in value), 'INSPECT_SCHEMA')
    rows = {row[key]: row for row in value}
    require(len(rows) == len(value) and set(rows) == set(ids), 'INSPECT_SET')
    return rows


def authenticated_runtime():
    """Fixed host/source path, original authentication; no caller-supplied pins."""
    require(sys.platform == 'linux' and os.geteuid() == 0
        and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'WRONG_HOST')
    path = Path(__file__).with_name('host-baseline.py')
    raw = H.read(path)
    require(M.sha(raw) == BASELINE_SHA, 'BASELINE_MODULE_CHANGED')
    baseline = types.ModuleType('launch0149_resource_baseline')
    baseline.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), baseline.__dict__)
    return capture_baseline(baseline)


def capture_baseline(baseline):
    """Internal reader wrapper; production passes only the fixed-hash module."""
    class Capture(baseline.Reader):
        def tree(self, expected):
            super().tree(expected)
            self.runtime_files = dict(expected)
    reader = Capture()
    try:
        details = baseline._authenticate(reader)
        require(len(reader.runtime_files) == 110, 'BASELINE_TREE')
        reader.recheck()
        return dict(details, root=baseline.RUNTIME, files=dict(reader.runtime_files))
    finally:
        reader.close()


@lru_cache(maxsize=1)
def load_owner():
    """Share the controller module in this process. Runtime inputs and their checks stay per release."""
    # The enclosing sealed release package owns these controller source pins.
    path = Path(__file__).with_name('staged-owner.py')
    spec = importlib.util.spec_from_file_location('launch0149_resource_owner', path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


def from_host(journal):
    """Root lease must already be held; returned adapter does not grant a phase."""
    require(type(journal) is M.MaintenanceJournal, 'JOURNAL')
    journal._check()
    authenticated = authenticated_runtime()
    owner = load_owner()
    report = authenticated['report']
    require(dict(manifest=report['manifestSha256'], template=report['templateSha256'])
            == M.historical_pins(journal.plan), 'BASELINE_PLAN_BINDING')
    inputs = owner.RuntimeInputs(authenticated['root'], report['manifestSha256'], report['templateSha256'])
    require(inputs.files == authenticated['files'], 'AUTHENTICATED_SOURCE_BYTES')
    uid = pwd.getpwnam('ecs-user').pw_uid
    require(uid > 0, 'OWNER_ACCOUNT')
    value = OldRuntimeResources(journal, inputs, uid, source_scope='fixed-historical-publisher')
    value.baseline_report = copy.deepcopy(report)
    return value


class OldRuntimeResources:
    """Library core; tests supply explicitly mapped RuntimeInputs, never host JSON.

    Docker volume metadata is compared before/after. It is not a data checksum,
    physical-volume identity or a continuous exclusion guarantee; the later
    original DB startup/systemIdentifier/backup checks remain mandatory.
    """
    def __init__(self, journal, inputs, owner_uid, *, command=None, source_scope='isolated-fixture'):
        require(type(journal) is M.MaintenanceJournal and journal.writable, 'JOURNAL')
        require(type(inputs).__name__ == 'RuntimeInputs' and type(owner_uid) is int and owner_uid >= 0, 'INPUTS')
        self.journal, self.inputs, self.uid = journal, inputs, owner_uid
        self.D, self.S = inputs.modules['linux-docker'], inputs.modules['linux-state']
        self.command = command or self.D.bounded_command
        self.pid = os.getpid()
        self.root = Path('/').joinpath(*self.S.PARTS)
        self.template = self.D.RUNTIME.render_template(journal.plan['executionId'], journal.plan['authoritySha256'])
        self.before, self.volumes, self.engine, self.proof = None, None, None, None
        self.source_scope = source_scope
        self.guard()

    def guard(self):
        with self.journal.lease.readonly_sources():
            require(os.getpid() == self.pid, 'PROCESS_CHANGED')
            self.journal._check()
            self.inputs.recheck()
            require(self.inputs.pins == M.historical_pins(self.journal.plan), 'RUNTIME_PLAN_BINDING')
            self.journal._check()

    def call(self, args, *, successor=None):
        # A closed allowlist, including test transports; no mutation/exec is accepted.
        with self.journal.lease.readonly_sources():
            listings = [[kind, 'ls', *(['--all', '--no-trunc'] if kind == 'container' else
                ['--no-trunc'] if kind == 'network' else []), '--format', '{{json .}}']
                for kind in ('container', 'network', 'volume')]
            inspection = 3 <= len(args) <= 8 and args[0] in ('container','network','volume') and args[1] == 'inspect'
            if inspection: inspection_ids(args[2:])
            image_template = self.template
            if successor is not None:
                require(type(successor) is type(self.inputs) and successor.pins == dict(
                    manifest=self.journal.plan['toManifestSha256'], template=self.journal.plan['toTemplateSha256']), 'IMAGE_SUCCESSOR')
                require(3 <= len(args) <= 8 and args[:2] == ['image', 'inspect'], 'IMAGE_SUCCESSOR_COMMAND')
                successor.recheck()
                image_template = successor.modules['linux-docker'].RUNTIME.render_template(
                    self.journal.plan['executionId'], self.journal.plan['authoritySha256'])
            image_inspection = (3 <= len(args) <= 8 and args[:2] == ['image', 'inspect']
                and set(args[2:]) <= {image_template['compose']['services'][role]['image']
                                    for role in ('app-db', 'identity-db')})
            if image_inspection: inspection_ids(args[2:])
            consumers = [['container','ls','--all','--no-trunc','--filter','volume='+spec['name'],'--format','{{json .}}']
                for spec in self.template['volumes'].values()]
            require(args in listings or args in consumers or args == ['info','--format','{{json .ID}}'] or inspection or image_inspection, 'COMMAND_SCOPE')
            self.guard()
            raw = self.command(args)
            require(type(raw) is bytes and len(raw) <= LIMIT, 'OUTPUT_LIMIT')
            self.guard()
            return raw

    def read_state(self, runtime_inputs=None):
        with self.journal.lease.readonly_sources():
            self.guard()
            selected = self.inputs if runtime_inputs is None else runtime_inputs
            require(type(selected) is type(self.inputs), 'STATE_RUNTIME_TYPE')
            if selected is not self.inputs:
                require(selected.pins == dict(manifest=self.journal.plan['toManifestSha256'],
                    template=self.journal.plan['toTemplateSha256']), 'STATE_TARGET_PINS')
                selected.recheck()
                require(selected.modules['linux-state'].PARTS == self.S.PARTS, 'STATE_TARGET_PATH')
            state_module = selected.modules['linux-state']
            handles = []
            try:
                fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
                handles.append((fd, None, '/'))
                for component in self.root.parts[1:]:
                    child = os.open(component, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
                    handles.append((child, fd, component)); fd = child
                identities = []
                for index, (handle, _, _) in enumerate(handles):
                    info = os.fstat(handle); final = index == len(handles)-1
                    require(stat.S_ISDIR(info.st_mode) and not info.st_mode & 0o022
                        and info.st_uid in (0, self.uid) and
                        (not final or (info.st_uid == self.uid and stat.S_IMODE(info.st_mode) == 0o700)), 'STATE_DIRECTORY')
                    identities.append(M.identity(info))
                file = os.open('state.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=fd)
                try:
                    before = os.fstat(file)
                    require(stat.S_ISREG(before.st_mode) and before.st_uid == self.uid and before.st_nlink == 1
                        and stat.S_IMODE(before.st_mode) == 0o600 and 0 < before.st_size <= 16384, 'STATE_METADATA')
                    raw = os.read(file, 16385)
                    require(len(raw) == before.st_size and M.file_identity(before) == M.file_identity(os.fstat(file))
                        == M.file_identity(os.stat('state.json', dir_fd=fd, follow_symlinks=False)), 'STATE_CHANGED')
                finally:
                    os.close(file)
                for (handle, parent, name), identity in zip(handles, identities):
                    require(M.identity(os.fstat(handle)) == identity ==
                        M.identity(os.stat(name, dir_fd=parent, follow_symlinks=False)), 'STATE_DIRECTORY_CHANGED')
                value = state_module.validate(state_module.RUNTIME.decode(raw, 16384), self.journal.plan['executionId'], self.journal.plan['authoritySha256'])
                selected.recheck()
                self.guard()
                return value
            finally:
                for handle, _, _ in reversed(handles):
                    os.close(handle)

    def inventory(self, kind):
        rows = {}
        args = [kind, 'ls'] + (['--all','--no-trunc'] if kind == 'container' else ['--no-trunc'] if kind == 'network' else [])
        for line in self.call(args + ['--format','{{json .}}']).splitlines():
            value = self.D.RUNTIME.decode(line, LIMIT)
            require(type(value) is dict, 'INVENTORY_SCHEMA')
            name = value.get('Names' if kind == 'container' else 'Name')
            identifier = name if kind == 'volume' else value.get('ID')
            require(type(name) is str and name and (kind == 'volume' or M.digest(identifier))
                and identifier not in rows, 'INVENTORY_IDENTITY')
            rows[identifier] = dict(name=name, labels=value.get('Labels', ''))
        return rows

    def inspect(self, kind, identifier, *, successor=None):
        value = self.D.RUNTIME.decode(self.call([kind,'inspect',identifier], successor=successor), LIMIT)
        require(type(value) is list and len(value) == 1 and type(value[0]) is dict, 'INSPECT_SCHEMA')
        return value[0]

    def inspect_many(self, kind, identifiers, *, successor=None):
        ids = inspection_ids(identifiers)
        value = self.D.RUNTIME.decode(self.call([kind, 'inspect', *ids], successor=successor), LIMIT)
        return inspection_rows(value, kind, ids)

    def engine_id(self):
        value = self.D.RUNTIME.decode(self.call(['info','--format','{{json .ID}}']), LIMIT)
        require(type(value) is str and 0 < len(value) <= 256, 'ENGINE_ID')
        return value

    def scope(self, kind, inventory, expected):
        prefix = 'ido-mobile-candidate-v1-' + self.journal.plan['executionId'] + '-'
        names = {self.template['volumes' if kind == 'volume' else 'networks'][role]['name'] if kind != 'container'
            else self.template['compose']['services'][role]['container_name'] for role in F.ROLES[kind]}
        owned = {}
        for identifier, row in inventory.items():
            labels = row['labels']
            require(type(labels) is str, 'INVENTORY_LABELS')
            matches = LABEL + '=' + self.journal.plan['executionId'] in labels.split(',')
            if matches or row['name'] in names or row['name'].startswith(prefix) or identifier in expected:
                owned[identifier] = row['name']
        require(owned == expected, 'UNEXPECTED_' + kind.upper() + '_SET')
        return owned

    def volume_projection(self):
        values = {}
        observed = self.inspect_many('volume', [spec['name'] for spec in self.template['volumes'].values()])
        for role, spec in self.template['volumes'].items():
            value = observed[spec['name']]
            self.D.verify_volume(value, spec)
            require(type(value.get('CreatedAt')) is str and bool(value['CreatedAt']), 'VOLUME_CREATION_METADATA')
            values[role] = {key:value.get(key) for key in
                ('Name','Driver','Scope','Labels','Options','Mountpoint','CreatedAt')}
        return values

    def capture(self, before):
        with self.journal.lease.readonly_sources():
            require(self.before is None, 'CAPTURE_ALREADY_ATTEMPTED')
            # Consume before any Docker I/O; failures cannot establish a new baseline.
            self.before = copy.deepcopy(before)
            F.state(before, self.journal.plan)
            require(self.read_state() == before, 'CAPTURE_STATE_CHANGED')
            self.engine = self.engine_id()
            for kind in ('container','network','volume'):
                expected = {identifier:(self.template['compose']['services'][role]['container_name'] if kind=='container'
                    else self.template['networks' if kind=='network' else 'volumes'][role]['name'])
                    for role,identifier in before['resources'][kind].items()}
                self.scope(kind,self.inventory(kind),expected)
            for role,identifier in before['resources']['container'].items():
                value = self.inspect('container',identifier); spec=self.template['compose']['services'][role]
                require(value['Id']==identifier and value['Name']=='/'+spec['container_name']
                    and value['Image']==spec['image'] and value['State']['Running'] is True
                    and all(value['Config']['Labels'].get(key)==expected for key,expected in spec['labels'].items()),
                    'CONTAINER_IDENTITY')
            members={identifier:self.template['compose']['services'][role]['container_name']
                for role,identifier in before['resources']['container'].items()}
            for role,identifier in before['resources']['network'].items():
                value=self.inspect('network',identifier)
                require(value['Id']==identifier,'NETWORK_IDENTITY')
                self.D.verify_network(value,self.template['networks'][role],members)
            self.volumes=self.volume_projection()
            require(self.engine_id()==self.engine and self.read_state()==before,'CAPTURE_CHANGED')
            self.guard()
            return dict(format='ido-launch0149-resource-baseline-v1', stateSha256=M.sha(M.canonical(before)),
                engineIdSha256=M.sha(self.engine.encode()), volumeMetadataSha256=M.sha(M.canonical(self.volumes)),
                sourceScope=self.source_scope, physicalVolumeIdentityVerified=False, dataContentsVerified=False)

    def capture_stopped_checkpoint(self, before, handoff, newer):
        from stopped_predecessor import StoppedHandoff
        require(type(handoff) is StoppedHandoff and self.journal.plan['format'] == M.COLD_PLAN
                and self.before is None, 'COLD_PREDECESSOR_REQUIRED')
        handoff.verify(self.journal.plan['operationId'])
        require(handoff.facts['stateSha256'] == M.sha(M.canonical(before))
                == self.journal.plan['predecessorStateSha256'], 'COLD_STATE_CHANGED')
        self.before = copy.deepcopy(before)
        self.engine = self.engine_id()
        self.volumes = self.volume_projection()
        require(M.sha(self.engine.encode()) == handoff.baseline['engineIdSha256']
                and M.sha(M.canonical(self.volumes)) == handoff.baseline['volumeMetadataSha256'],
                'COLD_RESOURCE_CHANGED')
        self.prior_database_ids = set(handoff.facts['priorDatabaseIds'].values())
        self.verify_stopped(before, before, successor=newer)
        return copy.deepcopy(handoff.baseline)

    def verify_stopped(self, before, after, *, successor=None):
        with self.journal.lease.readonly_sources():
            require(self.volumes is not None and before == self.before, 'CAPTURE_REQUIRED')
            validation_plan = copy.deepcopy(self.journal.plan)
            if successor is not None:
                require(type(successor) is type(self.inputs) and successor.pins == dict(
                    manifest=validation_plan['toManifestSha256'], template=validation_plan['toTemplateSha256']), 'SUCCESSOR_PINS')
                successor.recheck()
                require(successor.modules['linux-docker'].RUNTIME.render_template(validation_plan['executionId'],
                    validation_plan['authoritySha256'])['volumes'] == self.template['volumes'], 'SUCCESSOR_VOLUMES')
                validation_plan['fromTemplateSha256'] = validation_plan['toTemplateSha256']
            F.state(after,validation_plan,stopped=True)
            if self.journal.plan['format'] == M.COLD_PLAN:
                require(successor is not None and after == before
                        and M.sha(M.canonical(after)) == self.journal.plan['predecessorStateSha256'],
                        'COLD_STOPPED_STATE_BINDING')
            else:
                require(after['revision']>before['revision'] and after['resources']['volume']==before['resources']['volume'],
                        'STOPPED_STATE_BINDING')
            # Two actual inventories catch disappearance/name substitution races at
            # this boundary; they do not establish continuous host-wide exclusion.
            for _ in range(2):
                require(self.read_state(successor)==after and self.engine_id()==self.engine,'STOPPED_SNAPSHOT_CHANGED')
                for kind in ('container','network'):
                    inventory=self.inventory(kind)
                    if kind == 'container' and self.journal.plan['format'] == M.COLD_PLAN:
                        require(not self.prior_database_ids.intersection(inventory), 'PRIOR_DATABASE_REMAINS')
                    require(not set(before['resources'][kind].values()) & set(inventory),'RECORDED_RESOURCE_REMAINS')
                    self.scope(kind,inventory,{})
                self.scope('volume',self.inventory('volume'),{name:name for name in after['resources']['volume'].values()})
                for name in after['resources']['volume'].values():
                    require(not self.call(['container','ls','--all','--no-trunc','--filter','volume='+name,
                        '--format','{{json .}}']).strip(), 'VOLUME_CONSUMER_REMAINS')
                require(self.volume_projection()==self.volumes,'VOLUME_METADATA_CHANGED')
            require(self.read_state(successor)==after,'STOPPED_STATE_CHANGED')
            self.guard()
            self.proof=dict(format='ido-launch0149-resource-stop-v1', sourceScope=self.source_scope,
                originalContainerIdsAbsent=True, originalNetworkIdsAbsent=True, extraOwnedResourcesAbsent=True,
                originalVolumeDefinitionsAndMetadataUnchanged=True, dockerVolumeConsumersAbsent=True, physicalVolumeIdentityVerified=False,
                dataContentsVerified=False, continuouslyProtected=False, deploymentReady=False)
            return True


if __name__ == '__main__':
    raise SystemExit('LAUNCH0149_SEALED_CONTROLLER_REQUIRED')
