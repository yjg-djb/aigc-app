"""Build the fixed creation API successor. No activation, schema or provider call."""
import base64
import hashlib
import json
import os
import re
import socket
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
    exec(compile(raw, value.__file__, 'exec'), value.__dict__)
    return value


def unpack():
    parts = {}
    for name, item in SEALED.items():
        raw = zlib.decompress(base64.b64decode(item['data'], validate=True))
        require(len(raw) == item['bytes'] and hashlib.sha256(raw).hexdigest() == item['sha256'],
                'SEALED_SOURCE_CHANGED')
        parts[name] = raw
    return parts


def controller(parts):
    update = module(parts['build.py'], 'creation_image_build')
    verify = module(parts['retention-proof.py'], 'creation_retention_proof').verify_proof
    inherited_builder = update.builder
    def builder(values):
        value = inherited_builder(values)
        def proof(role, image, source, new):
            require(role == 'api', 'API_ONLY')
            result = value.docker(['run', '--rm', '--pull=never', '--network=none', '--read-only',
                '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128',
                '--entrypoint', 'node', image, '/app/verify-api.mjs'])
            checked = verify(role, source, json.loads(result.stdout), retained=True)
            if new:
                require(checked.get('creationAdmissionVerified') is True, 'CREATION_ADMISSION_PROOF')
            return checked
        value.proof = proof
        return value
    update.builder = builder
    return update


def run(parts):
    update = controller(parts)
    image = update.build(parts)
    return {'status': 'creation-feedback-image-ready-not-deployed',
        'apiImage': image, 'parentImage': update.IMAGES['api'], 'sourceCommit': update.SOURCE,
        'runtimeManifest': update.MANIFEST, 'buildRoot': str(update.BUILD_ROOT),
        'runtimeSwitched': False, 'schemaChanged': False, 'databaseWrites': 0,
        'paidCalls': 0, 'mobileBuilds': 0, 'servicesRestarted': 0}


def main():
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0
                and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'WRONG_HOST')
        print(json.dumps(run(unpack()), sort_keys=True), flush=True)
        return 0
    except BaseException as error:
        code = str(error)
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = type(error).__name__
        print(json.dumps({'status': 'creation-feedback-image-not-completed', 'code': code,
            'automaticRetry': False, 'preserveEvidence': True}), flush=True)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
