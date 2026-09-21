"""Assemble verified expiry adapters; no lease acquisition or service dispatch."""
import hashlib
import json
import types


def require(value):
    if value is not True:
        raise ValueError('ORDER_EXPIRY_CONTEXT_REFUSED')


def module(name, raw, path):
    value = types.ModuleType(name)
    value.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), value.__dict__)
    return value


def admission_pair(raw, path, before, after):
    # Private copy: retain the verified admission algorithm without changing
    # the historical preflight module's directory binding.
    value = module('expiry_admission', raw, path)
    value.DIRECTORIES = {'before': before / 'admission', 'after': after / 'admission'}
    return value


def prepare(verifier, manifest_sha, preflight):
    sources = verifier.verify(manifest_sha)
    def load(name, group='mobile-candidate'):
        relative = group + '/' + name + '.py'
        return module(name, sources[relative], verifier.ROOT / relative)
    old_verifier, old_sources, prior = preflight.load_verified()
    common = prior['common']
    modules = {key: load('order-expiry-' + suffix) for key, suffix in {
        'operator': 'switch-operator', 'host': 'host', 'database': 'database',
        'maintenance': 'maintenance', 'worker': 'transition-worker'}.items()}
    modules.update({key: prior[key] for key in ('health', 'renewal')})
    modules['window'] = modules['operator'].W
    modules['evidence'] = module('verified_expiry_review_evidence',
        old_sources['session-review-evidence.py'], old_verifier.ROOT / 'session-review-evidence.py')
    binding_module = load('order-expiry-runtime-binding')
    modules['admission'] = admission_pair(old_sources['session-review-admission.py'],
        old_verifier.ROOT / 'session-review-admission.py', binding_module.BEFORE, binding_module.AFTER)
    binding = binding_module.RuntimeBinding(common)
    plan = modules['operator'].F.PLAN
    require(binding.verify_image_delivery(plan))
    worker = modules['worker']
    states = worker.load_sources({name: common.read(path) for name, (path, _) in worker.PINS.items()})
    runtimes, gates = {}, {}
    for key, prefix, folder in (('before', 'old', binding_module.BEFORE), ('after', 'new', binding_module.AFTER)):
        raw = common.read(folder / 'ai-deployment-manifest.json')
        require(hashlib.sha256(raw).hexdigest() == plan[key + 'Manifest'])
        manifest = json.loads(raw)
        def read(name):
            value = common.read(folder / name)
            require(manifest['files'][name] == {'bytes': len(value), 'sha256': hashlib.sha256(value).hexdigest()})
            return value
        runtimes[key] = {'state': states[prefix + '-state'], 'manifest': manifest,
                         'template': json.loads(read('runtime/linux-runtime-template.json'))}
        gates[key] = module(key + '_expiry_gate', read('runtime/linux-admission.py'), folder / 'runtime/linux-admission.py')
    backup = load('backup-rehearsal', 'management')
    projection = load('rehearse-restored-upgrade', 'management')
    require(verifier.verify(manifest_sha) == sources and old_verifier.verify_installation() == old_sources)
    return {'common': common, 'modules': modules, 'binding': binding, 'runtimes': runtimes,
            'gates': gates, 'backup': backup, 'projection': projection}


def build(context, progress, authorization):
    require(callable(authorization))
    modules = context['modules']
    return modules['host'].build_with_database(
        context['common'], progress, modules, context['runtimes'], context['gates'],
        context['binding'], authorization, context['backup'], context['projection'], modules['window'].clock)


def execute(context, request):
    """Dispatch only an explicitly scoped request using the existing journal.

    Caller must verify the installation and obtain actual operator consent.
    A scope string is not itself evidence of user approval. No CLI is exposed.
    """
    require(isinstance(request, dict) and set(request) == {'mode', 'authorization'})
    mode = request['mode']
    require(mode in ('apply', 'recover', 'finish'))
    operator_module = context['modules']['operator']
    plan, journal = operator_module.F.PLAN, operator_module.J
    require(request['authorization'] == plan['scope'] == 'order-expiry-image-only-0123')
    common = context['common']
    path = common.PRIVATE / 'progress.json'
    raw = common.read(path, mode=0o600)
    value = json.loads(raw)
    # Preserve the prior session-review record and every unrelated baseline
    # field. Recovery may add only this switch's events and revision/phase.
    baseline = {k: v for k, v in value.items() if k != journal.FIELD}
    baseline.update(revision=journal.BASE.BASELINE_REVISION, phase='opened')
    require(hashlib.sha256(journal.canonical(baseline)).hexdigest() == journal.BASE.BASELINE_SHA)
    progress = common.Progress(value['manifestSha256'])
    try:
        require(common.read(path, mode=0o600) == raw)
        def authorization(selected_plan, selected_mode):
            return selected_plan == plan and selected_mode == mode
        operator = build(context, progress, authorization)
        require(operator.assert_lease_and_plan(plan))
        entry = operator.read_entry()
        require((entry is None) if mode == 'apply' else (entry is not None))
        return operator.execute(mode)
    finally:
        progress.close()
