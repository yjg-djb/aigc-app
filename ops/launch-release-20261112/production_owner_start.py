"""Selected maintenance owner start and independent two-database readiness.

The enclosing root controller keeps serving `server` after start() returns.
This library never closes/reopens admission, migrates, or declares deployment.
The original service recovery/outer guardian own stop-only failure handling.
"""
import copy
from contextlib import contextmanager
import os
from pathlib import Path
import time

import maintenance_journal as M
import maintenance_owner_channel as K
import owner_unit_start as U
import host_unit_control as H
import old_runtime_resources as V


def require(ok, code): M.require(ok, 'PRODUCTION_OWNER_' + code)


class MaintenanceOwnerStart:
    def __init__(self, journal, control, resources, newer, selection, unit_selection,
                 files, *, authenticate_package, guard, verify_completed=None, custody=None):
        require(type(journal) is M.MaintenanceJournal and type(control) is H.HostUnitControl
                and type(resources) is V.OldRuntimeResources and control.journal is journal
                and resources.journal is journal, 'ADAPTER_TYPES')
        require(callable(authenticate_package) and callable(guard), 'GUARDS')
        self.journal, self.resources, self.newer = journal, resources, newer
        self.s = copy.deepcopy(selection)
        self.used, self.server = False, None
        self.guard = guard
        require(selection['main'] == unit_selection['main'] and selection['recovery'] == unit_selection['recovery']
                and selection['runtimeDirectory'] == str(newer.root) and selection['runtimePins'] == newer.pins
                and selection['executionId'] == journal.plan['executionId']
                and selection['authoritySha256'] == journal.plan['authoritySha256']
                and selection['planSha256'] == M.sha(newer.files['runtime/staged-plan.json']), 'SELECTION_BINDING')
        self.transition = U.OwnerUnitStart(control, unit_selection, files,
            authenticate=authenticate_package, guard=self._guard)
        self.server = K.RootControl(journal, self.s, authenticate=self.transition.verify,
            read_state=lambda: resources.read_state(newer), verify_ready=self.verify_ready,
            verify_completed=verify_completed,custody=custody)

    def _guard(self):
        with self.journal.lease.readonly_sources():
            require(self.guard() is True, 'GUARD')
            self.newer.recheck()
            return True

    def verify_ready(self, state):
        """Inspect engine, original volumes, networks, container spec and health.

        This is process/container readiness, not SQL schema, restore, or business
        acceptance. Later promotion may add four services; these DB IDs stay fixed.
        """
        with self.journal.lease.readonly_sources():
            self._guard()
            r, s = self.resources, self.s
            require(r.before is not None and r.volumes is not None and r.engine_id() == r.engine, 'ENGINE_BASELINE')
            require(r.read_state(self.newer) == state and state['pending'] is None, 'STATE_SNAPSHOT')
            O = self.newer.modules['linux-docker']
            plan = O.RUNTIME.render_template(s['executionId'], s['authoritySha256'])
            containers = state['resources']['container']; networks = state['resources']['network']
            prior = self.server.ready if self.server is not None else None
            if prior is None:
                require(set(containers) == {'app-db', 'identity-db'}
                        and set(networks) == {'app-data', 'identity-data'}, 'DATABASE_ONLY')
            else:
                require({'app-db', 'identity-db'} <= set(containers) <= set(plan['compose']['services'])
                        and {'app-data', 'identity-data'} <= set(networks) <= set(plan['networks']), 'RESOURCE_SCOPE')
                require({k: containers[k] for k in ('app-db', 'identity-db')} == prior['databaseIds'], 'DATABASE_REPLACED')
            require(state['resources']['volume'] == r.before['resources']['volume']
                    and r.volume_projection() == r.volumes, 'ORIGINAL_VOLUMES')
            network_rows = r.inspect_many('network', list(networks.values()))
            volume_rows = r.inspect_many('volume', list(state['resources']['volume'].values()))
            network_values = {role: network_rows[identifier] for role, identifier in networks.items()}
            volume_values = {role: volume_rows[name] for role, name in state['resources']['volume'].items()}
            database_rows = r.inspect_many('container', [containers[role] for role in ('app-db', 'identity-db')])
            image_ids = list(dict.fromkeys(plan['compose']['services'][role]['image'] for role in ('app-db', 'identity-db')))
            image_rows = r.inspect_many('image', image_ids, successor=self.newer)
            for role in ('app-db', 'identity-db'):
                value = database_rows[containers[role]]
                image = image_rows[plan['compose']['services'][role]['image']]
                require(value['Id'] == containers[role], 'DATABASE_ID')
                O.verify_container(value, plan, role, image, network_values, volume_values, running=True)
                require(value['State'].get('Health', {}).get('Status') == 'healthy', 'DATABASE_HEALTH')
            require(r.engine_id() == r.engine and r.read_state(self.newer) == state
                    and r.volume_projection() == r.volumes, 'READY_CHANGED')
            self._guard()
            return dict(databaseReady=True, databaseIds={k: containers[k] for k in ('app-db', 'identity-db')},
                volumeNames=state['resources']['volume'], runtimePins=self.newer.pins,
                mainPid=K.manager(s['main'])['MainPID'])

    def start(self, *, pulse=None):
        require(pulse is None or callable(pulse), 'PULSE_CALLBACK')
        require(not self.used, 'ALREADY_ATTEMPTED')
        self.used = True
        self._guard()
        require(self.journal.snapshot()['revision'] == 10, 'HANDOFF_REQUIRED')
        marker = None
        if self.s.get('synchronizeDatabaseStart') is True:
            marker = Path(self.s['endpoint']).with_name(K.DATABASE_VERIFICATION_MARKER)
            require(not os.path.lexists(marker), 'START_MARKER_EXISTS')
        token = self.journal.attempt('start-maintenance-db')
        self.journal.authorize_dispatch(token)
        self.transition.dispatch(token)
        self.server.enabled = True
        deadline = time.monotonic() + 240
        def serve_until(attribute):
            while getattr(self.server, attribute) is None:
                if pulse is not None:require(pulse() is True, 'PULSE_REFUSED')
                require(time.monotonic() < deadline and not self.server.failed, 'START_UNCONFIRMED')
                self.server.serve_one()
                # A peer identity may be observed before the reply fails. That
                # failed request must never confirm the startup journal step.
                require(time.monotonic() < deadline and not self.server.failed, 'START_UNCONFIRMED')
        serve_until('process')
        self.journal.complete(token, 'confirmed', M.sha(M.canonical(self.server.process)),
                              lambda *_: self.transition.verify())
        token = self.journal.attempt('verify-maintenance-db')
        self.journal.authorize_dispatch(token)
        if marker is not None:
            require(time.monotonic() < deadline, 'START_UNCONFIRMED')
            # The operation owns a fresh root-only marker in its unique socket directory.
            # mkdir publishes it atomically. The next socket request still checks every grant.
            marker.mkdir(mode=0o700)
        serve_until('ready')
        self.journal.complete(token, 'confirmed', M.sha(M.canonical(self.server.ready)),
            lambda *_: self.transition.verify() and self.verify_ready(self.resources.read_state(self.newer)) == self.server.ready)
        return dict(status='maintenance-databases-confirmed', database=self.server.ready,
            maintenanceRevision=self.journal.snapshot()['revision'], rootChannelMustRemainServed=True,
            readinessScope='selected-process-and-docker-health-original-volume-metadata',
            schemaVerified=False, backupRestoreVerified=False, completeExecutionPackage=False,
            wholePackageRehearsal=False, deploymentReady=False)


def from_context(context, selection, unit_selection, files, authenticate_package, *, verify_completed=None,custody=None):
    """Join the exact context/prefix instance after successful template handoff."""
    import production_release_context as A
    require(type(context) is A.ReleaseContext, 'RELEASE_CONTEXT')
    if custody is not None:
        import production_backup_custody as Q
        require(type(custody) is Q.BackupKeyCustody and custody is getattr(context,'backup_custody',None)
                and custody.operation==context.journal.plan['operationId'],'CUSTODY_CONTEXT')
        custody.check()
    prefix = context.prefix
    require(prefix.result.get('status') == 'old-runtime-stopped-and-template-handed-off'
            and prefix.journal is context.journal and prefix.newer.pins == context.newer.pins
            and prefix.newer.root == context.newer.root,
            'PREFIX_NOT_CONFIRMED')
    prefix.quiescence(successor=True)
    require(selection['main'] == A.K.MAIN and selection['recovery'] == A.K.RECOVERY
            and selection['uid'] == selection['gid'] == 1000, 'FIXED_OWNER')
    def guard():
        context.verify(); prefix.gate.closed(); return True
    # After dispatch, unit selection verifies the new configuration. The old
    # "all resources stopped" predicate must not be reused once DBs are running.
    # Prefix and context load the same authenticated runtime separately. Keep
    # the context's exact instance when constructing its owner: the guardian
    # intentionally rejects replacing that instance after selection.
    owner = MaintenanceOwnerStart(context.journal, prefix.controls.host, prefix.resources, context.newer,
        selection, unit_selection, files, authenticate_package=authenticate_package, guard=guard,
        verify_completed=verify_completed,custody=custody)
    original_guard = owner.server.guard
    def channel_guard():
        # Apply the existing read-only context boundary from the FIRST owner
        # request, before the later runtime guardian is configured. Mutating
        # bodies stay outside read-only scopes.
        # Nested source scans share only this guard; expiry, lease, journal,
        # unit/peer identity and writer checks still run on every authorization.
        with context.readonly_validation():
            return original_guard()
    owner.server.guard = channel_guard
    @contextmanager
    def run_request_scope():
        # Read-only requests share source scans within one frame. Every
        # original guard still checks current units, peers, expiry and writers.
        with context.readonly_validation(), context.prefix.controls.proof.readonly_sources():
            yield
    owner.server.run_request_scope = run_request_scope
    if custody is not None:
        # The factory above validated the exact custody class and operation.
        owner.server.journal_read_scope = run_request_scope
        owner.server.custody_header_scope = run_request_scope
    return owner


def render_package(newer, plan, configurations, sources, process, *, business=False):
    """Pure fixed production paths/credential references; no credential contents.

    Legacy v1 rendering remains for bounded tests. Production prepare_package
    selects v2 with the exact reviewed continuation and its dependency closure.
    """
    import production_release_context as A
    import production_owner_v2 as V2
    require(type(business) is bool, 'ENTRY_MODE')
    expected = {'staged_service_entry.py', 'maintenance_owner_channel.py'} | (set(V2.SOURCE_MAP) if business else set())
    require(set(sources) == expected
            and all(type(v) is bytes and 0 < len(v) <= 1048576 for v in sources.values()), 'ENTRY_SOURCES')
    require(str(newer.root) == A.D.AFTER and set(configurations) == {A.K.MAIN, A.K.RECOVERY}
            and plan['executionId'] == A.K.ID and plan['authoritySha256'] == A.K.AUTHORITY, 'ENTRY_SCOPE')
    staged = A.D.decode(newer.files[A.D.PLAN])
    require(staged['operationId'] == plan['operationId']
            and staged['runtimeTemplateSha256'] == newer.pins['template']
            and newer.pins == dict(manifest=plan['toManifestSha256'], template=plan['toTemplateSha256']), 'ENTRY_PLAN')
    token = A.uuid.UUID(plan['operationId']).hex
    package = Path('/srv/ido-mobile-candidate-v1') / ('launch0149-owner-' + token)
    endpoint = Path('/run') / ('ido-launch0149-' + token) / 'owner.sock'
    s = dict(operationId=plan['operationId'], executionId=A.K.ID, authoritySha256=A.K.AUTHORITY,
        runtimeDirectory=str(newer.root), runtimePins=dict(newer.pins), planSha256=M.sha(newer.files[A.D.PLAN]),
        main=A.K.MAIN, recovery=A.K.RECOVERY, uid=1000, gid=1000, rootProcess=copy.deepcopy(process), endpoint=str(endpoint))
    capsule = dict(format='ido-launch0149-owner-entry-v2' if business else 'ido-launch0149-owner-entry-v1', selection=s,
        sources={n:dict(bytes=len(b),sha256=M.sha(b)) for n,b in sorted(sources.items())})
    if business:
        s['synchronizeDatabaseStart'] = True
        capsule['maintenance'] = 'selected_maintenance.py'
    raw = M.canonical(capsule)
    argv = ['/usr/bin/python3', '-I', '-B', str(package/'staged_service_entry.py')]
    run = argv + ['run', str(package/'capsule.json'), M.sha(raw)]
    stop = argv + ['stop', str(package/'capsule.json'), M.sha(raw)]
    reviewed = A.D.render_overrides(newer.files, newer.pins)['files']
    oldcmd = '/usr/bin/python3 -I -B ' + A.D.AFTER + '/runtime/staged-runner.py'
    args = newer.pins['manifest'] + ' ' + s['planSha256']
    replacements = {oldcmd+' --run-db-only '+args:' '.join(run), oldcmd+' --recover-staged '+args:' '.join(stop)}
    files = {}
    filename = U.selection_filename(plan)
    for path, body in reviewed.items():
        for before, after in replacements.items(): body = body.replace(before.encode(), after.encode())
        require(oldcmd.encode() not in body, 'ENTRY_COMMAND_REPLACEMENT')
        files[str(Path(path).with_name(filename))] = body
    configs = copy.deepcopy(configurations)
    for name, command in ((A.K.MAIN, run), (A.K.RECOVERY, stop)):
        cfg = configs[name];main = name == A.K.MAIN
        path = str(H.SYSTEMD/(name+'.d')/filename)
        require(cfg['Id'] == name and cfg['service']['User'] == 'ecs-user'
                and cfg['service']['Restart'] == 'no' and path not in cfg['DropInPaths'], 'ENTRY_BASE_CONFIGURATION')
        cfg['DropInPaths'] = sorted(cfg['DropInPaths']+[path], key=lambda x:Path(x).name)
        cfg['service'].update(Type='exec' if main else 'oneshot',ExecStart=[[command[0],command,False]],
            ExecStopPost=[[stop[0],stop,False]] if main else [],WatchdogUSec=300000000 if main else 0)
        cfg['OnFailure'] = [A.K.RECOVERY] if main else []
        if main: cfg['service']['KillMode'] = 'mixed'
    units = dict(format='ido-launch0149-owner-units-v1',operationId=plan['operationId'],runtimePins=dict(newer.pins),
        main=A.K.MAIN,recovery=A.K.RECOVERY,configurations=configs,filePins={p:M.sha(b) for p,b in files.items()})
    return dict(package=package, endpoint=endpoint, sources=dict(sources, **{'capsule.json':raw}),
                selection=s, unitSelection=units, unitFiles=files)


def prepare_package(context):
    """Install reviewed entry before cutover; no unit installation/start here."""
    import production_release_context as A
    require(type(context) is A.ReleaseContext and not hasattr(context, 'entry_install'), 'PACKAGE_CONTEXT')
    context.verify()
    require(context.journal.snapshot()['revision'] == 0, 'PACKAGE_BEFORE_CUTOVER')
    import production_owner_v2 as V2
    sources = {n:H.read(Path(__file__).with_name(n)) for n in ('staged_service_entry.py','maintenance_owner_channel.py')}
    sources.update({target:H.read(Path(__file__).parent/source) for target,source in V2.SOURCE_MAP.items()})
    configs = {r['name']:r['configuration'] for r in context.prefix.controls.proof.units
               if r['name'] in (A.K.MAIN,A.K.RECOVERY)}
    bundle = render_package(context.newer, context.journal.plan, configs, sources, K.process(os.getpid()), business=True)
    context.entry_install = A.FreshRuntime(bundle['package'], bundle['sources'], context.verify, admission=False)
    fd = H.directory(bundle['endpoint'].parent.parent)
    try:
        os.mkdir(bundle['endpoint'].parent.name,0o755,dir_fd=fd);os.fsync(fd)
    finally:os.close(fd)
    context.entry_install.verify();context.verify()
    context.owner_package = bundle
    return dict(status='maintenance-owner-package-prepared',packageDirectory=str(bundle['package']),
        sourceFiles=len(bundle['sources']),credentialContentsRead=False,unitsInstalled=False,
        businessContinuationIncluded=True,independentRecoveryRequired=True,admissionOpeningIncluded=False,deploymentReady=False)


def prepared_start(context,*,verify_completed=None,custody=None):
    """Use the exact package from this context, never reload a saved selection."""
    require(hasattr(context,'owner_package') and hasattr(context,'entry_install'), 'PACKAGE_REQUIRED')
    bundle = context.owner_package
    def authenticate(selection, files):
        context.verify();context.entry_install.verify()
        require(selection == bundle['unitSelection'] and files == bundle['unitFiles'], 'PACKAGE_SELECTION_CHANGED')
        return True
    return from_context(context, bundle['selection'], bundle['unitSelection'], bundle['unitFiles'], authenticate,
        verify_completed=verify_completed,custody=custody)


def prepare_backup_custody(context,recipient_raw,authenticate_recipient):
    """Bind root sealing to this live context and its pinned recovery public key.

    The v2 controller supplies authenticated recipient bytes and journal recovery.
    An optional missing journal can never satisfy the full recovery gate.
    """
    import json
    import production_release_context as A
    import production_backup_custody as Q
    require(type(context) is A.ReleaseContext and not hasattr(context,'backup_custody')
            and callable(authenticate_recipient),'CUSTODY_PREPARE')
    raw=bytes(recipient_raw)
    def guard():
        require(authenticate_recipient(raw) is True,'RECIPIENT_AUTHENTICATION')
        context.verify();context.prefix.gate.closed();return True
    guard()
    require(context.journal.snapshot()['revision'] in (10,14),'CUSTODY_PHASE')
    directory=context.journal.lease.private/'launch0149-maintenance'/'backup-custody'
    parent=H.directory(directory.parent)
    try:os.mkdir(directory.name,0o700,dir_fd=parent);os.fsync(parent)
    finally:os.close(parent)
    context.backup_custody=Q.BackupKeyCustody(context.journal.plan['operationId'],directory,json.loads(raw),guard=guard,
        journal_recovery=getattr(context,'journal_recovery',None), validation=context.readonly_validation)
    return context.backup_custody


if __name__ == '__main__': raise SystemExit('LAUNCH0149_COMPLETE_SEALED_CONTROLLER_REQUIRED')
