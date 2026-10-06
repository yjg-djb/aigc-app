"""Stage exact timing runtime, archive verified recovery, then one detached update."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import socket
import stat
import subprocess
import sys
import tempfile
import types

SOURCE_COMMIT = None
HELPER_SOURCE = None
RETURN_SOURCE = None
ARCHIVE_SOURCE = None
SOURCE_ARCHIVE = None
RUNTIME_MANIFEST = None
RETURN_SHA = '06bba45cf47b9e9a91d21fa69cff5745f6c9ceeb3d9c857171b768ff8ce83653'


def require(ok, code='PURCHASE_TIMING_UPDATE_REFUSED'):
    if ok is not True: raise ValueError(code)


def module(name, raw):
    value = types.ModuleType(name); value.__file__ = __file__
    exec(compile(raw, name, 'exec'), value.__dict__)
    return value


def stage_runtime(current, report):
    """Only public files. All bytes are pinned before any stop or DB operation."""
    root, verify = current.stage()
    path = root/'host/ops/designer-orders/purchase-host-inputs.py'
    inputs = module('timing_host_inputs', ''); inputs.__file__ = str(path)
    exec(compile(path.read_bytes(), str(path), 'exec'), inputs.__dict__)
    receipt = inputs.read_receipt()
    require(inputs.D.receipt_image(receipt, inputs.RECEIPT_SHA) == inputs.IMAGE)
    payload = Path(__file__).parent/'runtime'
    manifest_raw = (payload/'ai-deployment-manifest.json').read_bytes()
    require(hashlib.sha256(manifest_raw).hexdigest() == RUNTIME_MANIFEST == inputs.MANIFEST)
    manifest = json.loads(manifest_raw)
    target = Path(inputs.D.AFTER)
    require(manifest['destination'] == str(target))
    files = {'ai-deployment-manifest.json': manifest_raw}
    for name, pin in manifest['files'].items():
        relative = PurePosixPath(name)
        require(not relative.is_absolute() and relative.as_posix() == name and '..' not in relative.parts
                and '\\' not in name and ':' not in name)
        raw = (payload/name).read_bytes()
        require(pin == dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest()))
        files[name] = raw
    require(len(files) == 90)
    common = inputs.L.load_common(inputs.R.ROOT/'operations/deployment-common.py')
    common.target()
    expected = inputs.D.derive(lambda n: common.read(inputs.R.ROOT/n),
        lambda n: files['management-web/'+n], receipt, inputs.RECEIPT_SHA)
    require(files == expected, 'PURCHASE_TIMING_RUNTIME_DERIVATION_CHANGED')
    parent, image = common.inspect('image', inputs.D.PARENT_IMAGE), common.inspect('image', inputs.IMAGE)
    require(parent['Id'] == inputs.D.PARENT_IMAGE and image['Id'] == inputs.IMAGE)
    inputs.I.verify_successor(parent, image, {'imageManifestSha256': inputs.D.IMAGE_MANIFEST})
    for directory in (target.parent, *target.parent.parents): current.directory(directory)
    directories = {'admission'}
    for name in files:
        directories.update(str(p) for p in PurePosixPath(name).parents if str(p) != '.')
    if not os.path.lexists(target):
        staged = Path(tempfile.mkdtemp(prefix='.purchase-timing-stage-', dir=target.parent))
        staged.chmod(0o755)
        for name in sorted(directories, key=lambda n:(n.count('/'), n)):
            (staged/name).mkdir(mode=0o755)
        for name, raw in files.items():
            with (staged/name).open('xb') as stream:
                stream.write(raw); stream.flush(); os.fsync(stream.fileno())
            (staged/name).chmod(0o444)
        for name in sorted(directories, reverse=True): common.fsync_directory(staged/name)
        common.fsync_directory(staged)
        subprocess.run(['/usr/bin/mv', '-T', '--no-clobber', str(staged), str(target)], check=True, timeout=20)
        require(not staged.exists(), 'PURCHASE_TIMING_TARGET_APPEARED')
        common.fsync_directory(target.parent)
    require({p.relative_to(target).as_posix() for p in target.rglob('*')} == set(files)|directories)
    for name in ['', *sorted(directories), *sorted(files)]:
        path = target/name; info = path.lstat(); regular = name in files
        require(info.st_uid == info.st_gid == 0 and stat.S_IMODE(info.st_mode) == (0o444 if regular else 0o755))
        require(stat.S_ISREG(info.st_mode) if regular else stat.S_ISDIR(info.st_mode))
        if regular: require(info.st_nlink == 1 and path.read_bytes() == files[name])
    require(verify() is True)
    report('timing-runtime-staged-and-image-verified')


def run():
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    require(sys.argv[1:] == ['update-timing-after-source-return'])
    require(hashlib.sha256(RETURN_SOURCE.encode()).hexdigest() == RETURN_SHA)
    helper = module('timing_update_helper', HELPER_SOURCE)
    previous = module('verified_source_return', RETURN_SOURCE)
    _, current = helper.sources()
    require(helper.SOURCE_COMMIT == current.SOURCE_COMMIT == SOURCE_COMMIT)
    def prepare(report):
        report('verify-timing-runtime-and-image-before-stop')
        stage_runtime(current, report)
        root, verify, base, recovery = previous.prepare()
        _, next_verify = current.stage()
        def verified():
            require(verify() is True and next_verify() is True)
            return True
        common = base.I.L.load_common(base.I.R.ROOT/'operations/deployment-common.py')
        common.target()
        context = base.I.HostInputs(common, verified)
        try:
            archive = module('source_return_archive', SOURCE_ARCHIVE)
            mechanics = module('archive_mechanics', ARCHIVE_SOURCE)
            archiver = archive.archive_class(mechanics)(context, recovery, str(root/'frozen/maintenance'), report)
            return context, archiver, current
        except BaseException:
            context.close(); raise
    helper.prepare = prepare
    sys.argv = ['timing-update', 'update-after-unstarted-return']
    return helper.run()


if __name__ == '__main__': sys.exit(run())
