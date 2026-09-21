"""Fixed-host read-only entry. Mutating modes deliberately not exposed yet.

Bootstrap verifies this file and maintenance-installation.py independently before
calling check(). One successful preflight is not a lasting authorization/proof.
"""
import hashlib
import json
from pathlib import Path
import types

OLD = Path('/srv/ido-mobile-candidate-v1/order-expiry-tools-20260921-v1')
OLD_MANIFEST = 'e48cd57c2fe9927e6b67eacb148c8e3e5179a22a896abb37edad45d641077163'
OLD_VERIFIER = '5537a1ca48bcc0587987f256062d35c1693013c46a8b9b6ee5434db1544f77cc'
BASELINE = '171687e20a3b3eaeb525580ccf75b33db4f0772db09d03208b0fdf2942e63b2a'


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
    loaded = {name: current(name) for name in ('flow', 'runtime-binding', 'transition-worker', 'worker', 'host-key')}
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
        database = ctx['modules']['database'].Database(C, ctx['runtimes'], observer.state, guard,
            ctx['modules']['renewal'], ctx['modules']['window'])
        require(database.verify_schema() is True and database.verify_idle(observed) is True)
        plan = ctx['modules']['operator'].F.PLAN
        # Fresh actual DB proof and the unchanged 24-hour/maintenance reserve policy.
        # Never writes a renewal, changes a date, or calls the moderation provider.
        proof = ctx['modules']['window'].capture(database.database, plan)
        candidate = loaded['runtime-binding'].RuntimeBinding(C)
        require(candidate.verify_image_delivery(flow_module.U.AFTER, flow_module.U.MANIFEST, flow_module.U.IMAGE) is True)
        gate_path = Path(flow_module.U.AFTER) / 'runtime/linux-admission.py'
        gate = module('verified_designer_candidate_gate', C.read(gate_path), gate_path)
        require(gate.verify() is False)
        transition = loaded['transition-worker']
        transition_sources = {name: C.read(file) for name, (file, _) in transition.PINS.items()}
        dual = flow_module.S.TransitionStopGuard(ctx, progress, transition, transition_sources, gate)
        require(dual.state() == observed)
        ctx['modules']['window'].check(proof, plan, 'stop')
        guard()
        require(verifier.verify(expected_sha) == sources)
        return dict(status='designer-maintenance-host-check-passed', sourceSchema='0123_management_account_domains',
            targetSchema='0138_designer_order_intents', progressRevision=235, maintenanceAuthorized=False,
            servicesStopped=0, containersCreated=0, moderationPosts=0, candidateAdmissionOpened=False)
    finally:
        progress.close()
