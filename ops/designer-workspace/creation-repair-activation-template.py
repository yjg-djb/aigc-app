"""Sealed, single-attempt activation of the observed creation-repair images."""
import base64
import ctypes
import hashlib
import json
import os
import signal
import socket
import sys
import types
import zlib

SEALED = None


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def unpack():
    parts = {}
    for name, item in SEALED.items():
        raw = zlib.decompress(base64.b64decode(item['data'], validate=True))
        require(len(raw) == item['bytes'] and hashlib.sha256(raw).hexdigest() == item['sha256'],
                'CREATION_REPAIR_SEALED_SOURCE_CHANGED')
        parts[name] = raw
    return parts


def main():
    value = None
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'CREATION_REPAIR_WRONG_HOST')
        import resource
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        require(ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) == 0, 'CREATION_REPAIR_PROCESS_PROTECTION')
        def interrupted(_number, _frame):
            raise InterruptedError('CREATION_REPAIR_INTERRUPTED')
        for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(number, interrupted)
        parts = unpack()
        value = types.ModuleType('creation-repair_activation')
        value.__file__ = '/verified-memory/creation-repair-activation.py'
        exec(compile(parts['activation.py'], value.__file__, 'exec'), value.__dict__)  # noqa: S102 - sealed own source
        print(json.dumps(value.run(parts), sort_keys=True), flush=True)
        return 0
    except BaseException as error:  # noqa: BLE001 - fixed codes only
        if value is not None and callable(getattr(value, 'failure', None)):
            receipt = value.failure(error)
        else:
            allowed = frozenset(('CREATION_REPAIR_SEALED_SOURCE_CHANGED', 'CREATION_REPAIR_WRONG_HOST',
                'CREATION_REPAIR_PROCESS_PROTECTION', 'CREATION_REPAIR_INTERRUPTED'))
            code = error.args[0] if isinstance(error, Exception) and len(error.args) == 1 else None
            receipt = {'status': 'creation-repair-activation-not-completed',
                'code': code if type(code) is str and code in allowed else 'CREATION_REPAIR_ACTIVATION_FAILED',
                'failedPhase': 'initialization', 'applyAttempted': False,
                'automaticRetry': False, 'preserveEvidence': True}
        print(json.dumps(receipt, sort_keys=True), flush=True)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
