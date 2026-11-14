"""Sealed lifecycle details; partial observations never authorize mutation."""
import base64
import gzip
import hashlib
import io
import json
import os
import re
import socket
import sys
import types

MODULES = __MODULE_BUNDLE__
OUTPUT_FD = globals().get('_DETAIL_OUTPUT_FD', 1)
OUTPUT_LIMIT = 262144


class Refused(ValueError):
    pass


def require(ok, code):
    if ok is not True:
        raise Refused(code)


def load_modules():
    require(set(MODULES) == {'metadata', 'lifecycle', 'detail'}, 'DETAIL_MODULE_SET')
    raw = {}
    for role, value in MODULES.items():
        require(type(value) is dict and set(value) == {'bytes', 'sha256', 'gzipBase64'}
            and type(value['bytes']) is int and 0 < value['bytes'] <= 100000
            and type(value['sha256']) is str and re.fullmatch(r'[a-f0-9]{64}', value['sha256']) is not None
            and type(value['gzipBase64']) is str and len(value['gzipBase64']) <= 150000, 'DETAIL_MODULE_SHAPE')
        compressed = base64.b64decode(value['gzipBase64'], validate=True)
        require(len(compressed) <= 100000, 'DETAIL_MODULE_LIMIT')
        with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
            content = stream.read(value['bytes'] + 1)
        require(len(content) == value['bytes'] and hashlib.sha256(content).hexdigest() == value['sha256'], 'DETAIL_MODULE_DIGEST_MISMATCH')
        raw[role] = content
    modules = {}
    for role, content in raw.items():
        module = types.ModuleType('sealed_lifecycle_' + role)
        module.__file__ = '/ido-sealed-lifecycle/' + role + '.py'
        exec(compile(content, module.__file__, 'exec'), module.__dict__)
        modules[role] = module
    return modules


def refused(code):
    return dict(format='ido-launch0149-lifecycle-detail-v1', status='lifecycle-detail-refused', code=code,
        authorityAuthenticated=False, writerQuiescenceVerified=False, lockAcquired=False,
        continuouslyProtected=False, buildReady=False, deploymentReady=False,
        servicesChanged=False, databaseWrites=0, credentialFilesRead=False)


def collect():
    try:
        require(sys.argv[1:] == ['collect'], 'DETAIL_ARGUMENTS')
        require(sys.platform == 'linux' and os.geteuid() == 0 and os.getegid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'DETAIL_WRONG_HOST')
        modules = load_modules()
        result = modules['detail'].observe(modules['metadata'], modules['lifecycle'])
        require(type(result) is dict and result.get('format') == 'ido-launch0149-lifecycle-detail-v1'
            and result.get('status') in ('lifecycle-detail-observed', 'lifecycle-detail-with-blockers'), 'DETAIL_RESULT_SHAPE')
        for key in ('authorityAuthenticated','writerQuiescenceVerified','lockAcquired','continuouslyProtected',
                    'buildReady','deploymentReady','servicesChanged','credentialFilesRead'):
            require(result.get(key) is False, 'DETAIL_RESULT_BOUNDARY')
        require(type(result.get('databaseWrites')) is int and result['databaseWrites'] == 0, 'DETAIL_RESULT_BOUNDARY')
        result['modulePins'] = {role:{'bytes':value['bytes'],'sha256':value['sha256']} for role,value in MODULES.items()}
        return (0 if result['status'] == 'lifecycle-detail-observed' else 1), result
    except BaseException as error:
        code = str(error) if type(error) is Refused and re.fullmatch(r'DETAIL_[A-Z0-9_]{1,100}', str(error)) else 'DETAIL_WRAPPER_FAILED'
        return 1, refused(code)


def emit(code, report):
    try:
        raw = (json.dumps(report,sort_keys=True,separators=(',',':'),allow_nan=False) + '\n').encode()
        require(len(raw) <= OUTPUT_LIMIT, 'DETAIL_OUTPUT_LIMIT')
    except BaseException:
        code = 1
        raw = (json.dumps(refused('DETAIL_OUTPUT_LIMIT'),sort_keys=True) + '\n').encode()
    pending = memoryview(raw)
    while pending:
        size = os.write(OUTPUT_FD,pending)
        if size <= 0:
            raise SystemExit(2)
        pending = pending[size:]
    return code


if __name__ == '__main__':
    code, report = collect()
    sys.exit(emit(code,report))
