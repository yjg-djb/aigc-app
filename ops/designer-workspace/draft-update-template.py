"""One fixed API update: verified cached-image build, inherited switch and bounded recovery."""
import base64
import hashlib
import json
import os
import re
import signal
import socket
import sys
import types
import zlib
from pathlib import Path, PurePosixPath

PARTS = None
DELIVERY_SHA = None
SOURCE = 'c5adc5ad10e8ad91a755fcc2563b615a563183b0'
BASE_SOURCE = 'fc06ed76c98b7c72bf79a0f83b9e37302a7f4a10'
ID = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = '/srv/ido-mobile-candidate-v1/designer-workspace-20261001-v1'
AFTER = '/srv/ido-mobile-candidate-v1/workspace-drafts-20261001-v1'
MANIFEST = '77862e3991a1729f660327248db0657849f4b92aa72fd13d15eb52abd63139b0'
TEMPLATE = 'e28801e2ff51b8ac32f021d6e355c3163a702ac830380b5564f3ff0e89771f48'
IMAGES = {
 'api': 'sha256:7c06e9ebbfc4758b529ae6634d74611dc1a777b3fbc1dcb2fef8c7fd0f7a4e89',
 'agent': 'sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c',
}
AGENT_SOURCE = '10905c01259115560bdbbef504c2ee669dee1717'
BUILD_ROOT = Path('/srv/ido-mobile-candidate-v1/workspace-drafts-images-20261001-v1')
OPERATION = 'workspace-drafts-switch-20261001-v1'
NO_DDL = b'-- Existing workspace schema must already match; no DDL permitted.\n'


def require(ok, code='DRAFT_UPDATE_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def module(raw, name):
    value = types.ModuleType(name)
    value.__file__ = '/verified-memory/' + name
    exec(compile(raw, value.__file__, 'exec'), value.__dict__)  # noqa: S102 - sealed committed sources
    return value


def unpack():
    result = {}
    for name, item in PARTS.items():
        raw = zlib.decompress(base64.b64decode(item['data']))
        require(sha(raw) == item['sha256'], 'SEALED_SOURCE_CHANGED')
        result[name] = raw
    return result


def builder(parts):
    value = module(parts['offline-build.py'], 'draft_builder')
    value.PARENTS = {'api': (IMAGES['api'], BASE_SOURCE, SOURCE)}
    original = value.proof
    # Both the already-live parent and this successor contain the same 522-file inventory/schema operator.
    value.proof = lambda role, image, source, new: original(role, image, source, True)
    return value


def protected_directory(path):
    for candidate in [path, *path.parents]:
        info = candidate.lstat()
        require(candidate.is_dir() and not candidate.is_symlink()
                and info.st_uid == 0 and not info.st_mode & 0o022, 'BUILD_DIRECTORY_PROTECTION')


def live_parents(value):
    fmt = ('{"image":{{json .Image}},"running":{{json .State.Running}},'
        '"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},'
        '"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}}')
    for role, image in IMAGES.items():
        state = json.loads(value.docker(['inspect', '--type', 'container', '--format', fmt,
            'ido-mobile-candidate-v1-' + ID + '-' + role]).stdout)
        require(state == {'image': image, 'running': True, 'deployment': ID, 'role': role}, 'LIVE_PARENT_CHANGED')


def configure_derive(value, image):
    require(type(image) is str and re.fullmatch('sha256:[a-f0-9]{64}', image) is not None
            and image != IMAGES['api'], 'NEW_API_IMAGE_REQUIRED')
    value.BEFORE, value.AFTER, value.PARENT, value.OLD_TEMPLATE = BEFORE, AFTER, MANIFEST, TEMPLATE
    value.SOURCE, value.OPERATION = SOURCE, OPERATION
    value.OLD_IMAGES, value.BASES = IMAGES.copy(), IMAGES.copy()
    value.IMAGES = {**IMAGES, 'api': image}
    value.IMAGE_SOURCES = {'api': SOURCE, 'agent': AGENT_SOURCE}
    original = value.derive
    def derive(read):
        files = original(read)
        manifest = json.loads(files['ai-deployment-manifest.json'])
        manifest['workspaceDelivery'].pop('additiveSchema')
        manifest['workspaceDelivery'].update(schemaChanged=False, updatedRoles=['api'])
        files['ai-deployment-manifest.json'] = value.canonical(manifest)
        return files
    value.derive = derive


def configure_switch(value):
    original_scope, original_configure = value.scope, value.configure
    value.scope = lambda *args: {**original_scope(*args), 'additiveSchema': False,
                                'schemaChanged': False, 'updatedRoles': ['api']}
    def configure(flow):
        original_configure(flow)
        flow.FOLDER = OPERATION
    value.configure = configure


def configure_database(value):
    original_status = value.status
    def status(host):
        require(original_status(host) is True, 'EXISTING_WORKSPACE_SCHEMA_REQUIRED')
        return True
    value.status = status
    def install(host, sql):
        require(sql == NO_DDL, 'DDL_NOT_PERMITTED')
        host.guard()
        status(host)
        require(callable(value.BACKUP), 'BACKUP_MODULE_REQUIRED')
        value.BACKUP(host)
        host.live_database()
        status(host)
        host.record('schema-verified', {'checksum': value.CHECKSUM, 'alreadyPresent': True,
            'schemaChanged': False, 'historicalMigrationsRewritten': False})
    value.install = install


def control(parts, image):
    value = module(parts['control.py'], 'draft_control')
    value.unpack = lambda: {name.removeprefix('runtime/'): raw for name, raw in parts.items() if name.startswith('runtime/')}
    original = value.module
    def load(name, raw, path):
        result = original(name, raw, path)
        if path.name == 'derive-runtime.py':
            configure_derive(result, image)
        elif path.name == 'rollout-switch.py':
            configure_switch(result)
        elif path.name == 'rollout-database.py':
            configure_database(result)
        return result
    value.module = load
    return value


def build(parts):
    value = builder(parts)
    live_parents(value)
    helper = module(parts['runtime/stage-support.py'], 'draft_stage')
    require(sha(helper.safe_read(Path(BEFORE) / 'ai-deployment-manifest.json', protected=True)) == MANIFEST,
            'LIVE_RUNTIME_MANIFEST_CHANGED')
    protected_directory(BUILD_ROOT.parent)
    require(not BUILD_ROOT.exists() and not BUILD_ROOT.is_symlink(), 'BUILD_ALREADY_ATTEMPTED_PRESERVE_RECEIPTS')
    BUILD_ROOT.mkdir(mode=0o700)
    root = BUILD_ROOT / 'source'
    for key, raw in parts.items():
        if not key.startswith('build/'):
            continue
        name = key.removeprefix('build/')
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name and str(path) == name,
                'BUILD_SOURCE_PATH')
        target = root / name
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with target.open('xb') as stream:
            stream.write(raw)
        target.chmod(0o444)
    delivery = value.verify_delivery(root, DELIVERY_SHA)
    return value.build(root, delivery, 'api')['image']


def read_image(parts):
    protected_directory(BUILD_ROOT)
    value = builder(parts)
    value.verify_delivery(BUILD_ROOT / 'source', DELIVERY_SHA)
    path = BUILD_ROOT / 'api-build-receipt.json'
    info = path.lstat()
    require(info.st_uid == 0 and not info.st_mode & 0o022, 'BUILD_RECEIPT_PROTECTION')
    receipt = json.loads(value.read(path))
    require(receipt['status'] == 'workspace-image-built-not-deployed' and receipt['role'] == 'api'
        and receipt['sourceCommit'] == SOURCE and receipt['parentImage'] == IMAGES['api'], 'BUILD_RECEIPT_MISMATCH')
    image = receipt['image']
    require(type(image) is str and re.fullmatch('sha256:[a-f0-9]{64}', image) is not None, 'BUILD_RECEIPT_IMAGE')
    return image


def run(parts, mode, consent=None):
    require(mode in ('all', 'build', 'stage', 'check', 'apply', 'cleanup'), 'MODE_INVALID')
    require(mode in ('apply', 'cleanup') or consent is None, 'UNEXPECTED_SCOPE')
    image = build(parts) if mode in ('all', 'build') else read_image(parts)
    if mode == 'build':
        return {'status': 'workspace-drafts-image-ready-not-deployed', 'apiImage': image}
    if mode != 'all':
        return control(parts, image).run(mode, consent)
    # All is authorization for this one sealed source/parent change, never an arbitrary image update.
    for step in ('stage', 'check'):
        result = control(parts, image).run(step, None)
        print(json.dumps(result, sort_keys=True), flush=True)
    plan = result['scope']
    require(plan['images'] == {**IMAGES, 'api': image} and plan['sourceCommit'] == SOURCE
        and plan['beforeManifest'] == MANIFEST and plan['updatedRoles'] == ['api']
        and plan['schemaChanged'] is False and plan['additiveSchema'] is False, 'UPDATE_SCOPE_CHANGED')
    result = control(parts, image).run('apply', sha(canonical(plan)))
    print(json.dumps(result, sort_keys=True), flush=True)
    require(result['status'] == 'workspace-live', 'UPDATE_NOT_LIVE_PRESERVE_RECOVERY_RECEIPT')
    return {**result, 'status': 'workspace-drafts-live', 'sourceCommit': SOURCE, 'schemaChanged': False}


if __name__ == '__main__':
    try:
        def interrupted(_signal, _frame):
            raise RuntimeError('OPERATOR_INTERRUPTED')
        for name in ('SIGTERM', 'SIGHUP'):
            if hasattr(signal, name):
                signal.signal(getattr(signal, name), interrupted)
        require(sys.platform == 'linux' and os.geteuid() == 0
                and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'WRONG_HOST')
        require(len(sys.argv) in (2, 3), 'MODE_REQUIRED')
        print(json.dumps(run(unpack(), sys.argv[1], sys.argv[2] if len(sys.argv) == 3 else None), sort_keys=True))
    except BaseException as error:  # noqa: BLE001 - redact provider/host errors at the operator boundary
        code = str(error)
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = type(error).__name__
        print('DRAFT_UPDATE_STOPPED: ' + code + '; preserve output and files; do not repeat all/apply blindly.', file=sys.stderr)
        raise SystemExit(1) from None
