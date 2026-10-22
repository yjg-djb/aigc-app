"""Explain unknown generations with validated, order-independent mount comparisons."""
import base64
import hashlib
import json
import os
import stat
import sys

SUMMARY_SOURCE = None
BINDING_SOURCE = None
V3_NAME = 'creation-review11-process-observation-v3.py'
V3_SIZE = 370389
V3_SHA = 'f828a769f538835aa08c5e99f4cbfd3fe08a85591bec06c40e885ce278c35fb7'
DIAG_NAME = 'creation-review11-classifier-diagnostic-v1.py'
DIAG_SIZE = 14004
DIAG_SHA = 'cbeb5ea3790767325284622a1d83741ecd07a0f52bb9fd0eeaa57bad9d7b7a2c'
PROJECTOR_SIZE = 10014
PROJECTOR_SHA = '5f1dd927b13afa290b03988eb51e8332cda3467916fed0927f234e87f0f8ad1a'
BINDING_FORMAT = 'ido-review11-validated-mount-order-v1'


def require(ok):
    if ok is not True:
        raise ValueError('UNKNOWN_REASON_DIAGNOSTIC_REFUSED')


def execute(raw):
    namespace = {'__name__': 'verified_unknown_reason_diagnostic'}
    exec(compile(raw, 'verified-unknown-reason-source', 'exec'), namespace)
    return namespace


def load_uploaded(name, size, expected):
    path = '/home/ecs-user/' + name
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size == size)
        raw = stream.read(size + 1)
    require(len(raw) == size and hashlib.sha256(raw).hexdigest() == expected)
    return execute(raw)


def load_held(held):
    require(type(held) is dict and set(held) == {'bytes', 'sha256', 'data'})
    raw = base64.b64decode(held['data'], validate=True)
    require(len(raw) == held['bytes'] and 0 < len(raw) < 20000)
    require(hashlib.sha256(raw).hexdigest() == held['sha256'])
    return execute(raw)


def load_summary():
    return load_held(SUMMARY_SOURCE)


def load_binding():
    return load_held(BINDING_SOURCE)


def observe(entry, diagnostic, summary, binding_helper):
    pending = None
    observations = []
    original_configure = entry['configure']

    def configure(pack):
        namespace = original_configure(pack)
        # Original binding validation runs first, before either mount array is sorted.
        # Full equality and digest checks remain in the base and process collectors.
        binding_helper['install'](namespace, observations)
        original_collect = namespace['collect']

        def collect(*args, **kwargs):
            result = original_collect(*args, **kwargs)
            # This digest now uses a defined order for validated mount entries.
            # Name that format explicitly; never mix it with the old raw-order hash.
            result['databaseBindingFormat'] = BINDING_FORMAT
            return result

        namespace['collect'] = collect
        sources = entry['held_sources'](pack)
        projector = sources['compatibility-composition-paths.py']
        require(len(projector) == PROJECTOR_SIZE and hashlib.sha256(projector).hexdigest() == PROJECTOR_SHA)
        transport = sys.modules['review11_transport']
        original_classify = transport.WorkerTransport.classify

        def classify(worker, snapshot):
            nonlocal pending
            result = original_classify(worker, snapshot)
            require(pending is None)
            pending = summary['summarize'](snapshot, result, projector)
            return result

        transport.WorkerTransport.classify = classify
        return namespace

    entry['configure'] = configure
    returned = diagnostic['diagnose'](entry)
    complete = type(returned) is int and returned == 0 and pending is not None
    output = {
        'status': 'GENERATION_UNKNOWN_REASONS_OBSERVED' if complete else 'GENERATION_UNKNOWN_REASONS_UNAVAILABLE',
        'observationCompleted': complete,
        'originalClassificationUnchanged': True,
        'postClassificationBindingsRechecked': complete,
        'bindingComparisonFormat': BINDING_FORMAT,
        'bindingObservations': observations,
        'automaticRetry': False,
        'databaseWrites': 0,
        'servicesChanged': False,
        'rawDatabaseRowsEmitted': False,
        'rolloutReady': False,
    }
    if complete:
        output['generationProjection'] = pending
    print(json.dumps(output, sort_keys=True, indent=2))
    return returned if type(returned) is int and returned != 0 else 0 if complete else 1


def main():
    try:
        entry = load_uploaded(V3_NAME, V3_SIZE, V3_SHA)
        diagnostic = load_uploaded(DIAG_NAME, DIAG_SIZE, DIAG_SHA)
        return observe(entry, diagnostic, load_summary(), load_binding())
    except Exception:
        print(json.dumps({'status': 'GENERATION_UNKNOWN_REASONS_STOPPED',
                          'rawDatabaseRowsEmitted': False, 'rolloutReady': False}))
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
