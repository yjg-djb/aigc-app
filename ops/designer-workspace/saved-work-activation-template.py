"""Sealed one-time server release. No command-line overrides or automatic retries."""
import base64
import hashlib
import json
import re
import signal
import sys
import types
import zlib

SEALED = None


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def module(raw, name):
    value = types.ModuleType(name)
    value.__file__ = '/verified-memory/' + name
    exec(compile(raw, value.__file__, 'exec'), value.__dict__)  # noqa: S102 - fixed sealed inputs
    return value


def unpack():
    require(set(SEALED) == {'preparation.py', 'activation.py', 'storage-review.json'},
            'SAVED_ACTIVATION_PARTS')
    parts = {}
    for name, part in SEALED.items():
        raw = zlib.decompress(base64.b64decode(part['data']))
        require(len(raw) == part['bytes'] and hashlib.sha256(raw).hexdigest() == part['sha256'],
                'SAVED_ACTIVATION_SOURCE_CHANGED')
        parts[name] = raw
    return parts


def main():
    try:
        require(len(sys.argv) == 1, 'SAVED_ACTIVATION_ARGUMENTS')
        def interrupted(_number, _frame):
            raise InterruptedError('SAVED_ACTIVATION_INTERRUPTED')
        for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(number, interrupted)
        parts = unpack()
        activation = module(parts['activation.py'], 'saved_activation')
        require(hashlib.sha256(parts['preparation.py']).hexdigest() == activation.PARENT_SHA,
                'SAVED_ACTIVATION_PREPARATION_CHANGED')
        activation.evidence(parts['storage-review.json'])
        prepared = module(parts['preparation.py'], 'saved_verified_preparation')
        print(json.dumps(activation.run(prepared, parts['storage-review.json']), sort_keys=True), flush=True)
        return 0
    except BaseException as error:  # noqa: BLE001 - prevent raw private host errors crossing boundary
        code = str(error)
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = type(error).__name__
        print(json.dumps({'status': 'saved-work-retention-not-completed', 'code': code,
            'automaticRetry': False, 'preserveEvidence': True}), flush=True)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
