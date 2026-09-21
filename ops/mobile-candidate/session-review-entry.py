"""Pinned operator entry: check is non-dispatching; switch needs explicit scope.

This only changes the same-schema startup binding. It does not change login
lifetimes, migrate business data, renew review evidence or build an app.
The operator must independently verify this entry's digest before running it.
"""
import hashlib
import json
import os
from pathlib import Path
import stat
import sys

PREFLIGHT = Path('/srv/ido-mobile-candidate-v1/session-review-preflight-20260921-v1/session-review-preflight.py')
PIN = 'a6463c127bcccb88927f9afea31bfef45cb3e62b3bba0959eb866e2acf119787'
SCOPE = 'same-schema-startup-binding-only'
EXTRA = {'operator': 'switch-operator', 'journal': 'switch-journal',
         'services': 'service-control', 'evidence': 'evidence'}


def require(value):
    if value is not True:
        raise ValueError('SESSION_ENTRY_REFUSED')


def load_preflight():
    require(sys.platform == 'linux' and os.geteuid() == 0)
    for parent in PREFLIGHT.parents:
        value = parent.lstat()
        require(stat.S_ISDIR(value.st_mode) and value.st_uid == 0 and not value.st_mode & 0o022)
    fd = os.open(PREFLIGHT, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        value = os.fstat(fd)
        require(stat.S_ISREG(value.st_mode) and value.st_uid == 0 and value.st_nlink == 1
                and stat.S_IMODE(value.st_mode) == 0o444 and 0 < value.st_size <= 131072)
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(131073)
        require(len(raw) == value.st_size and hashlib.sha256(raw).hexdigest() == PIN)
    finally:
        os.close(fd)
    import types
    module = types.ModuleType('verified_session_preflight')
    module.__file__ = str(PREFLIGHT)
    exec(compile(raw, str(PREFLIGHT), 'exec'), module.__dict__)
    return module


def context(preflight):
    verifier, sources, modules = preflight.load_verified()
    for key, suffix in EXTRA.items():
        name = 'session-review-' + suffix + '.py'
        modules[key] = preflight.module(key, sources[name], verifier.ROOT / name)
    C, W, F = modules['common'], modules['worker'], modules['flow']
    binding = modules['binding'].RuntimeBinding(C, modules['derive'], modules['units'])
    require(binding.verify_public_files(F.PLAN))
    states = W.load_sources({name: (sources[path.name] if name in ('channel', 'transition') else C.read(path))
                             for name, (path, _) in W.PINS.items()})
    runtimes, gates = {}, {}
    for key, prefix, folder in [('before', 'old', modules['binding'].BEFORE),
                                ('after', 'new', modules['binding'].AFTER)]:
        raw = C.read(folder / 'ai-deployment-manifest.json')
        require(hashlib.sha256(raw).hexdigest() == F.PLAN[key + 'Manifest'])
        manifest = json.loads(raw)
        def read(name):
            value = C.read(folder / name)
            require(manifest['files'][name] == {'bytes': len(value), 'sha256': hashlib.sha256(value).hexdigest()})
            return value
        runtimes[key] = {'state': states[prefix + '-state'], 'manifest': manifest,
                         'template': json.loads(read('runtime/linux-runtime-template.json'))}
        gates[key] = preflight.module(key + '_gate', read('runtime/linux-admission.py'), folder / 'runtime/linux-admission.py')
    require(verifier.verify_installation() == sources)
    return C, modules, binding, runtimes, gates


def execute(request):
    require(isinstance(request, dict) and set(request) == {'mode', 'authorization'})
    mode = request['mode']
    require(mode in ('check', 'apply', 'recover', 'finish'))
    require(request['authorization'] == (None if mode == 'check' else SCOPE))
    preflight = load_preflight()
    if mode in ('check', 'apply'):
        inspection = preflight.run()
        require(inspection['selected'] == 'before' and inspection['businessIdle'] is True)
        if mode == 'apply':
            require(inspection['newReviewPresent'] is True)
    C, modules, binding, runtimes, gates = context(preflight)
    # Use the existing journal's manifest, never create a second journal/lease.
    raw = C.read(C.PRIVATE / 'progress.json', mode=0o600)
    value = json.loads(raw)
    require(hashlib.sha256(modules['journal'].canonical({
        **{k: v for k, v in value.items() if k != modules['journal'].FIELD},
        'revision': 214, 'phase': 'opened'})).hexdigest() == modules['journal'].BASELINE_SHA)
    progress = C.Progress(value['manifestSha256'])
    try:
        require(C.read(C.PRIVATE / 'progress.json', mode=0o600) == raw)
        def authorization(plan, selected_mode):
            return mode != 'check' and selected_mode == mode and plan == modules['flow'].PLAN
        operator = modules['host'].build_with_database(C, progress, modules, runtimes, gates,
                                                       binding, authorization, modules['window'].clock)
        entry = operator.read_entry()
        require(operator.assert_lease_and_plan(operator.plan))
        if mode == 'check':
            require(entry is None and binding.verify_effective_units('before'))
            require(operator.host.verify_ready('before', inspection['admissionOpen']))
            require(C.read(C.PRIVATE / 'progress.json', mode=0o600) == raw)
            return {'status': 'switch-entry-check-passed', 'newReviewPresent': inspection['newReviewPresent'],
                    'maintenanceAuthorized': False, 'serviceSwitches': 0, 'moderationPosts': 0}
        if mode == 'apply':
            require(entry is None)
        else:
            require(entry is not None)
        return operator.execute(mode)
    finally:
        progress.close()


if __name__ == '__main__':
    try:
        require(sys.argv[1:] == [])
        raw = sys.stdin.buffer.read(2049)
        require(len(raw) <= 2048)
        print(json.dumps(execute(json.loads(raw)), sort_keys=True))
    except Exception as error:
        report = getattr(error, 'report', None)
        print(json.dumps({'status': 'refused', 'code': 'SESSION_ENTRY_REFUSED',
                          'handoffRequired': True if report is None else report.get('handoffRequired', True)}))
        raise SystemExit(1)
