"""Sealed saved-work preparation only; storage evidence is required before activation."""
import base64
import hashlib
import json
import re
import signal
import sys
import types
import zlib
from pathlib import Path

SEALED = None
PARENT_OPERATION = 'workspace-draft-race-switch-20261002-v1'


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode('ascii')


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def module(raw, name):
    value = types.ModuleType(name)
    value.__file__ = '/verified-memory/' + name
    exec(compile(raw, value.__file__, 'exec'), value.__dict__)  # noqa: S102 - sealed bytes
    return value


def unpack():
    result = {}
    for name, item in SEALED.items():
        raw = zlib.decompress(base64.b64decode(item['data']))
        require(sha(raw) == item['sha256'], 'SEALED_SOURCE_CHANGED')
        result[name] = raw
    return result


def verify_parent(common, update):
    receipt = {'runtime': 'after', 'manifestSha256': update.MANIFEST, 'servicesHealthy': True,
        'admissionOpen': True, 'schema': {'present': True, 'automaticDatabaseRestore': False},
        'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False}
    path = Path('/var/lib/ido-ai-deployment-' + update.ID) / PARENT_OPERATION / 'complete.json'
    require(common.read(path, mode=0o400) == canonical(receipt), 'SAVED_WORK_PARENT_INCOMPLETE')
    require(sha(common.read(Path(update.BEFORE) / 'ai-deployment-manifest.json')) == update.MANIFEST,
            'SAVED_WORK_PARENT_CHANGED')


def main(mode='prepare'):
    try:
        # Refuse activation before unpacking, reading credentials or contacting Docker.
        require(mode in ('prepare', 'check'), 'SAVED_WORK_AUDIT_REQUIRED_BEFORE_ACTIVATION')
        def interrupted(_number, _frame):
            raise InterruptedError('SAVED_WORK_PREPARATION_INTERRUPTED')
        for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(number, interrupted)
        parts = unpack()
        delivery = module(parts['saved-work-delivery.py'], 'saved_delivery')
        result = delivery.prepare(parts, module, verify_parent, mode)
        print(json.dumps(result, sort_keys=True), flush=True)
        return 0
    except BaseException as error:  # noqa: BLE001 - no raw private host errors
        code = str(error)
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = type(error).__name__
        print(json.dumps({'status': 'saved-work-preparation-not-completed', 'code': code,
                          'automaticRetry': False, 'preserveEvidence': True}), flush=True)
        return 1


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1] if len(sys.argv) == 2 else 'prepare' if len(sys.argv) == 1 else 'invalid'))
