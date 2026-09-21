"""Expiry entry. Independently verify entry/verifier hashes before invocation.

Check never dispatches. Execute requires explicit scope on bounded stdin and
actual operator consent; the scope string cannot substitute for user approval.
Manifest SHA must come from trusted delivery, never an untrusted remote manifest.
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


def installation(manifest_sha):
    path = Path(__file__).with_name('order-expiry-installation.py')
    spec = importlib.util.spec_from_file_location('expiry_installation', path)
    verifier = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(verifier)
    sources = verifier.verify(manifest_sha)
    return verifier, sources


def check(manifest_sha):
    verifier, sources = installation(manifest_sha)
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


def execute(manifest_sha, request):
    if (not isinstance(request, dict) or set(request) != {'mode', 'authorization'}
            or request['mode'] not in ('apply', 'recover', 'finish')
            or request['authorization'] != 'order-expiry-image-only-0123'):
        raise ValueError('ORDER_EXPIRY_EXPLICIT_SCOPE_REQUIRED')
    verifier, sources = installation(manifest_sha)
    def module(name):
        relative = 'mobile-candidate/' + name + '.py'
        return load(name, sources[relative], verifier.ROOT / relative)
    # The original preflight cannot inspect an intentionally stopped runtime.
    # Recovery relies on the bound journal, preserved proof and stopped guards.
    if request['mode'] == 'apply':
        check(manifest_sha)
    context_module = module('order-expiry-context')
    preflight = module('session-review-entry').load_preflight()
    context = context_module.prepare(verifier, manifest_sha, preflight)
    verifier.require(verifier.verify(manifest_sha) == sources)
    return context_module.execute(context, request)


if __name__ == '__main__':
    try:
        if len(sys.argv) != 3 or sys.argv[1] not in ('--check', '--execute'):
            raise ValueError('ORDER_EXPIRY_ENTRY_ARGUMENTS')
        if sys.argv[1] == '--check':
            result = check(sys.argv[2])
        else:
            raw = sys.stdin.buffer.read(2049)
            if len(raw) > 2048:
                raise ValueError('ORDER_EXPIRY_REQUEST_TOO_LARGE')
            result = execute(sys.argv[2], json.loads(raw))
        print(json.dumps(result, sort_keys=True))
    except Exception as error:
        report = getattr(error, 'report', None)
        print(json.dumps({'status': 'refused', 'code': 'ORDER_EXPIRY_ENTRY_FAILED',
                          'handoffRequired': True if report is None else report.get('handoffRequired', True)}))
        raise SystemExit(1)
