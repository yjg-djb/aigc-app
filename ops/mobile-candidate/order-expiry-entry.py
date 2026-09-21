"""Check-only expiry entry. Independently verify entry/verifier hashes first.

No apply/recover/finish dispatch. Manifest SHA must be from trusted local delivery,
never copied from an untrusted remote manifest to make this check pass.
"""
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import types


def load(name, raw, path):
    value = types.ModuleType(name)
    value.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), value.__dict__)
    return value


def check(manifest_sha):
    path = Path(__file__).with_name('order-expiry-installation.py')
    spec = importlib.util.spec_from_file_location('expiry_installation', path)
    verifier = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(verifier)
    sources = verifier.verify(manifest_sha)
    def module(name):
        relative = 'mobile-candidate/' + name + '.py'
        return load(name, sources[relative], verifier.ROOT / relative)
    # Existing independently pinned preflight provides verified common and
    # read-only inspection of the current, still-running deployment.
    preflight = module('session-review-entry').load_preflight()
    before = preflight.run()
    verifier.require(before['selected'] == 'after' and before['progressRevision'] == 225
                     and before['businessIdle'] is True)
    _, _, prior = preflight.load_verified()
    C = prior['common']
    progress = C.read(C.PRIVATE / 'progress.json', mode=0o600)
    J = module('order-expiry-switch-journal')
    verifier.require(hashlib.sha256(J.canonical(json.loads(progress))).hexdigest() == J.BASE.BASELINE_SHA)
    binding_module = module('order-expiry-runtime-binding')
    binding = binding_module.RuntimeBinding(C)
    F = module('order-expiry-switch')
    verifier.require(binding.verify_image_delivery(F.PLAN))
    verifier.require(binding.verify_effective_units('before'))
    W = module('order-expiry-transition-worker')
    states = W.load_sources({name: C.read(path) for name, (path, _) in W.PINS.items()})
    runtimes = {}
    for key, prefix, folder in (('before', 'old', binding_module.BEFORE), ('after', 'new', binding_module.AFTER)):
        runtimes[key] = {'state': states[prefix + '-state'],
                         'manifest': json.loads(C.read(folder / 'ai-deployment-manifest.json')),
                         'template': json.loads(C.read(folder / 'runtime/linux-runtime-template.json'))}
    H = module('order-expiry-host')
    reader = H.StateReader({key: value['state'] for key, value in runtimes.items()})
    observed = reader.read()
    def guard():
        verifier.require(reader.read() == observed and C.read(C.PRIVATE / 'progress.json', mode=0o600) == progress)
        return True
    D = module('order-expiry-database')
    O = module('order-expiry-switch-operator')
    database = D.Database(C, runtimes, reader.read, guard, prior['renewal'], O.W)
    verifier.require(database.verify_schema() and database.verify_idle(observed))
    O.W.capture(database.database, F.PLAN)  # Pure in-memory lifetime check, no receipt write.
    guard()
    verifier.require(verifier.verify(manifest_sha) == sources and preflight.run() == before)
    return {'status': 'order-expiry-readonly-check-passed', 'schema': F.PLAN['schema'],
            'maintenanceAuthorized': False, 'leaseAcquired': False, 'serviceSwitches': 0, 'moderationPosts': 0}


if __name__ == '__main__':
    try:
        if len(sys.argv) != 3 or sys.argv[1] != '--check':
            raise ValueError('ORDER_EXPIRY_CHECK_ONLY')
        print(json.dumps(check(sys.argv[2]), sort_keys=True))
    except Exception:
        print(json.dumps({'status': 'refused', 'code': 'ORDER_EXPIRY_READONLY_CHECK_FAILED'}))
        raise SystemExit(1)
