"""Sealed, single-attempt activation of the observed restriction images."""
import base64
import ctypes
import hashlib
import json
import os
import re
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
                'RESTRICTION_SEALED_SOURCE_CHANGED')
        parts[name] = raw
    return parts


def main():
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'RESTRICTION_WRONG_HOST')
        import resource
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        require(ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) == 0, 'RESTRICTION_PROCESS_PROTECTION')
        def interrupted(_number, _frame):
            raise InterruptedError('RESTRICTION_INTERRUPTED')
        for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(number, interrupted)
        parts = unpack()
        value = types.ModuleType('restriction_activation')
        value.__file__ = '/verified-memory/restriction-activation.py'
        exec(compile(parts['activation.py'], value.__file__, 'exec'), value.__dict__)  # noqa: S102 - sealed own source
        print(json.dumps(value.run(parts), sort_keys=True), flush=True)
        return 0
    except BaseException as error:  # noqa: BLE001 - fixed codes only
        code = str(error)
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = type(error).__name__
        print(json.dumps({'status': 'restriction-activation-not-completed', 'code': code,
            'automaticRetry': False, 'preserveEvidence': True}), flush=True)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
