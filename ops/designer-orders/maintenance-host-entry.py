"""Fixed-host entry with explicit authorization and one lifetime Progress lock.

Bootstrap verifies this file and maintenance-installation.py independently before
calling check(). One successful preflight is not a lasting authorization/proof.
"""
import hashlib
import json
from pathlib import Path
import types
import copy

OLD = Path('/srv/ido-mobile-candidate-v1/order-expiry-tools-20260921-v1')
OLD_RUNTIME = Path('/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1')
OLD_MANIFEST = 'e48cd57c2fe9927e6b67eacb148c8e3e5179a22a896abb37edad45d641077163'
OLD_VERIFIER = '5537a1ca48bcc0587987f256062d35c1693013c46a8b9b6ee5434db1544f77cc'
BASELINE = '171687e20a3b3eaeb525580ccf75b33db4f0772db09d03208b0fdf2942e63b2a'
IDENTITIES = {'databaseIdentity': '60b57efc3fd8e3a448fed135e2084a81a03b3a0b428ea3423e7430de30fc3704',
              'identityDatabaseIdentity': '1bc44dd6d79ffe0738a1bbdb0be1bddfedfc68edd8eb3008f2ab19fc1a1b1b08'}


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_HOST_ENTRY_REFUSED')


def module(name, raw, path):
    result = types.ModuleType(name)
    result.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), result.__dict__)
    return result


def context(verifier, expected_sha):
    sources = verifier.verify(expected_sha)
    path = OLD / 'mobile-candidate/order-expiry-installation.py'
    raw = verifier.read(path)
    require(hashlib.sha256(raw).hexdigest() == OLD_VERIFIER)
    old_verifier = module('verified_expiry_installation', raw, path)
    old_sources = old_verifier.verify(OLD_MANIFEST)
    def old(name):
        relative = 'mobile-candidate/' + name + '.py'
        return module('verified_' + name, old_sources[relative], OLD / relative)
    ctx = old('order-expiry-context').prepare(old_verifier, OLD_MANIFEST, old('session-review-entry').load_preflight())
    def current(name):
        relative = 'designer-orders/maintenance-' + name + '.py'
        return module('verified_designer_' + name, sources[relative], verifier.ROOT / relative)
    loaded = {name: current(name) for name in ('flow', 'runtime-binding', 'transition-worker', 'worker', 'host-key', 'review')}
    require(verifier.verify(expected_sha) == sources and old_verifier.verify(OLD_MANIFEST) == old_sources)
    return ctx, loaded, sources


def check(verifier, expected_sha):
    ctx, loaded, sources = context(verifier, expected_sha)
    C = ctx['common']
    C.target()
    path = C.PRIVATE / 'progress.json'
    original = C.read(path, mode=0o600)
    baseline = verifier.decode(original)
    flow_module = loaded['flow']
    require(flow_module.B.digest(baseline) == BASELINE and baseline['phase'] == 'opened' and baseline['revision'] == 235)
    progress = C.Progress(baseline['manifestSha256'])
    try:
        require(C.read(path, mode=0o600) == original and progress.value == baseline)
        observer = flow_module.S.RuntimeStopGuard(ctx, progress)
        observed = observer.state()
        def guard():
            require(observer.assert_lease() is True and observer.state() == observed
                    and C.read(path, mode=0o600) == original and observer.admission() is True)
            return True
        guard()
        require(ctx['binding'].verify_effective_units('after') is True)
        require(observer.health.verify_ready('after', True) is True)
        review = loaded['review']
        database = review.database(ctx, C, observer.state, guard)
        require(database.verify_schema() is True and database.verify_idle(observed) is True)
        plan = review.PLAN
        # Fresh actual DB proof and the unchanged 24-hour/maintenance reserve policy.
        # Never writes a renewal, changes a date, or calls the moderation provider.
        require(review.verify_receipt(C, database, guard) is True)
        proof = review.W.capture(database.database, plan)
        candidate = loaded['runtime-binding'].RuntimeBinding(C)
        require(candidate.verify_image_delivery(flow_module.U.AFTER, flow_module.U.MANIFEST, flow_module.U.IMAGE) is True)
        gate_path = Path(flow_module.U.AFTER) / 'runtime/linux-admission.py'
        gate = module('verified_designer_candidate_gate', C.read(gate_path), gate_path)
        require(gate.verify() is False)
        transition = loaded['transition-worker']
        transition_sources = {name: C.read(file) for name, (file, _) in transition.PINS.items()}
        dual = flow_module.S.TransitionStopGuard(ctx, progress, transition, transition_sources, gate)
        require(dual.state() == observed)
        review.W.check(proof, plan, 'stop')
        guard()
        require(verifier.verify(expected_sha) == sources)
        return dict(status='designer-maintenance-host-check-passed', sourceSchema='0123_management_account_domains',
            targetSchema='0138_designer_order_intents', progressRevision=235, maintenanceAuthorized=False,
            servicesStopped=0, containersCreated=0, moderationPosts=0, candidateAdmissionOpened=False)
    finally:
        progress.close()


def renew_review(verifier, expected_sha, *, mode, authorize=None):
    """Separate explicit one-call consent; never stop services or run migration."""
    require(mode in ('check', 'renew', 'reconcile'))
    ctx, loaded, sources = context(verifier, expected_sha)
    relative = 'designer-orders/renew-review-host.py'
    host = module('verified_designer_renewal_host', sources[relative], verifier.ROOT / relative)
    review = loaded['review']
    node_source = sources['designer-orders/renew-review.mjs'].decode('utf-8')
    def factory():
        require(verifier.verify(expected_sha) == sources)
        return host.Host(ctx, loaded['flow'].S, review.R)
    def consent(scope):
        require(verifier.verify(expected_sha) == sources)
        return callable(authorize) and authorize(copy.deepcopy(scope)) is True
    return review.R.run(mode, node_source, operator_factory=factory, authorize=consent)


class ProofWindow:
    """Original read-only provider proof, saved once; no refresh on re-entry."""
    def __init__(self, common, window, plan, lease):
        self.C, self.window, self.plan, self.lease = common, window, copy.deepcopy(plan), lease
        self.path = common.PRIVATE / 'designer-review-clock.json'

    def save(self, database):
        require(self.lease() is True)
        require(not self.path.exists() and not self.path.is_symlink())
        proof = self.window.capture(database, self.plan)
        require(self.lease() is True)
        self.C.write_new(self.path, self.C.canonical(proof), 0o400)
        require(self.C.read(self.path, mode=0o400) == self.C.canonical(proof))
        self.verify('stop')

    def verify(self, action):
        require(self.lease() is True)
        evidence = json.loads(self.C.read(self.path, mode=0o400))
        stages = {'prepare': 'stop', 'stop': 'stop', 'backup': 'select',
                  'migration': 'select', 'selection': 'select', 'start': 'start'}
        require(action in stages)
        require(self.window.check(evidence, self.plan, stages[action]) is True)
        require(self.lease() is True)
        return True


def execute(verifier, expected_sha, *, mode, authorize):
    """Verified caller must supply actual scoped operator consent; no default/CLI.

    apply captures evidence once; resume uses that same evidence and original
    stop deadline. cleanup never captures proof, restarts work or opens gates.
    Returned readiness remains closed, not business/device acceptance.
    """
    require(mode in ('apply', 'resume', 'cleanup') and callable(authorize))
    ctx, loaded, sources = context(verifier, expected_sha)
    C, F = ctx['common'], loaded['flow']
    C.target()
    path = C.PRIVATE / 'progress.json'
    raw = C.read(path, mode=0o600)
    value = verifier.decode(raw)
    baseline = {k: v for k, v in value.items() if k != F.J.FIELD}
    baseline.update(revision=235, phase='opened')
    require(F.B.digest(baseline) == BASELINE)
    progress, resources = C.Progress(value['manifestSha256']), None
    try:
        require(C.read(path, mode=0o600) == raw and progress.value == value)
        scope = dict(executionId=C.ID, **IDENTITIES, deliverySha256=F.U.MANIFEST, image=F.U.IMAGE)
        original = F.S.RuntimeStopGuard(ctx, progress)
        review = loaded['review']
        proof = ProofWindow(C, review.W, review.PLAN, original.assert_lease)
        def verify_sources():
            require(verifier.verify(expected_sha) == sources)
            return True
        def authority(action, selected_scope):
            require(selected_scope == scope and authorize(action, copy.deepcopy(scope)) is True)
            verify_sources()
            if action != 'cleanup':
                require(mode != 'cleanup' and proof.verify(action) is True)
            return True
        require(authorize('cleanup' if mode == 'cleanup' else 'prepare', copy.deepcopy(scope)) is True)
        candidate = loaded['runtime-binding'].RuntimeBinding(C)
        require(candidate.verify_image_delivery(F.U.AFTER, F.U.MANIFEST, F.U.IMAGE) is True)
        gate_path = Path(F.U.AFTER) / 'runtime/linux-admission.py'
        gate = module('verified_candidate_gate', C.read(gate_path), gate_path)
        require(gate.verify() is False)
        transition = loaded['transition-worker']
        transition_sources = {key: C.read(file) for key, (file, _) in transition.PINS.items()}
        observer = F.S.TransitionStopGuard(ctx, progress, transition, transition_sources, gate)
        flow = F.MaintenanceFlow(ctx, progress, scope, baseline_sha256=BASELINE,
                                baseline_phase='opened', authorize=authority)
        flow.lease()
        if mode == 'apply':
            require(not flow.intent.exists() and not flow.intent.is_symlink())
        # Before an actual stop dispatch, even resume must recheck current idle
        # business state. A previously saved proof cannot stand in for that.
        if mode != 'cleanup' and not flow.dispatch.exists():
            observed = original.state()
            def ready():
                require(original.assert_lease() is True and original.state() == observed
                        and original.admission() is True and ctx['binding'].verify_effective_units('after') is True)
                return True
            ready()
            require(original.health.verify_ready('after', True) is True)
            database = review.database(ctx, C, original.state, ready)
            require(database.verify_schema() is True and database.verify_idle(observed) is True)
            require(review.verify_receipt(C, database, ready) is True)
            if mode == 'apply':
                proof.save(database.database)
            else:
                proof.verify('stop')
            ready()
        elif mode == 'resume':
            proof.verify('prepare' if not flow.intent.exists() else 'start')
        else:
            require(flow.intent.exists() and flow.frozen.exists())

        old_root = OLD_RUNTIME
        old = ctx['runtimes']['after']
        def old_file(relative):
            data = C.read(old_root / relative)
            require(old['manifest']['files'][relative] == dict(bytes=len(data), sha256=hashlib.sha256(data).hexdigest()))
            return data
        launcher = old_root / 'release' / C.ID / 'service-start.sh'
        launcher_sha = hashlib.sha256(old_file('release/' + C.ID + '/service-start.sh')).hexdigest()
        start = module('verified_old_private_start', old_file('runtime/linux-start.py'), old_root / 'runtime/linux-start.py')
        retiring = (C.PRIVATE / 'designer-database-retirement.json').exists()
        host_key = loaded['host-key'].HostKey(C) if mode != 'cleanup' or retiring else None
        source_directory = verifier.ROOT / 'designer-orders'
        worker = transition.StateTransitionWorker(C, progress.fd, observer.state)
        if mode != 'cleanup' and not flow.intent.exists():
            flow.prepare(1800)
        complete = flow.frozen.exists() and flow.journal(flow.read(flow.frozen)).read() == {
            'planSha256': flow.read(flow.frozen)['planSha256'], 'stage': 'migration-complete'}
        if mode == 'cleanup' or complete:
            record = flow._boundary('cleanup' if mode == 'cleanup' else 'start')
            scope_sha = F.B.digest({'format': 'ido-designer-backup-scope-v1', **scope,
                                   'stopIntentSha256': F.B.digest(record)})
            def resource_guard():
                flow._window('backup')
                return True
            resources = F.D.DatabaseTakeover(C, observer, observer.verify, resource_guard, old['template'],
                launcher, launcher_sha, scope_sha, start.Attachment, C.credentials)
            handoff = resources.reopen()
        else:
            _, _, _, resources, handoff = flow.prepare_with_takeover(ctx['backup'], host_key,
                observer=observer, template=old['template'], launcher=launcher, launcher_sha256=launcher_sha,
                attachment=start.Attachment, credentials=C.credentials)
        if mode == 'cleanup':
            if (C.PRIVATE / 'designer-database-retirement.json').exists():
                return flow.finish_candidate(observer, resources, handoff, candidate, worker, ctx['backup'], host_key, cleanup_only=True)
            return flow.cleanup_worker(resources, source_directory, verify_sources)
        if not complete:
            flow.migrate_with_worker(resources, ctx['backup'], host_key, source_directory, verify_sources,
                                     C.credentials, recover=(C.PRIVATE / 'designer-worker-dispatch.json').exists())
        return flow.finish_candidate(observer, resources, handoff, candidate, worker, ctx['backup'], host_key)
    finally:
        try:
            if resources is not None:
                resources.close()
        finally:
            progress.close()
