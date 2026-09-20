"""Prepare deterministic public server files locally; never upload or install.

This is a source delivery archive, not a mobile binary/package build.
"""
import argparse
import base64
import hashlib
import importlib.util
import io
import json
from pathlib import Path, PurePosixPath
import tarfile

ROOT = Path(__file__).resolve().parents[1] / 'ops/mobile-candidate'
BASE = '/srv/ido-mobile-candidate-v1'


def require(value):
    if value is not True:
        raise ValueError('SESSION_DELIVERY_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def prepare(snapshot, common):
    derive, verifier, preflight = (load(name) for name in
        ('derive-session-review-runtime', 'session-review-installation', 'session-review-preflight'))
    old = json.loads(snapshot)
    require(type(old) is dict)
    runtime = derive.derive(lambda name: base64.b64decode(old[name], validate=True))
    manifest_raw = (ROOT / verifier.MANIFEST).read_bytes()
    require(sha(manifest_raw) == verifier.MANIFEST_PIN == preflight.MANIFEST_PIN)
    require(sha(runtime[derive.MANIFEST]) == '8913f216239d98a23c3c7c8db24c7b7be0e9941f8956311b2ae9cfbf6a857378')
    tool_manifest = json.loads(manifest_raw)
    tools = {}
    for name, expected in tool_manifest['files'].items():
        require(PurePosixPath(name).name == name and '\\' not in name)
        raw = common if name == 'deployment-common.py' else (ROOT / name).read_bytes()
        require(expected == {'bytes': len(raw), 'sha256': sha(raw)})
        tools[name] = raw
    require(len(runtime) == 82 and len(tools) == 18)
    tools[verifier.MANIFEST] = manifest_raw
    delivery_raw = (ROOT / 'session-review-preflight-delivery.json').read_bytes()
    delivery = json.loads(delivery_raw)
    require(delivery['maintenanceAuthorized'] is False and delivery['toolsManifestSha256'] == verifier.MANIFEST_PIN
            and delivery['toolsDirectory'] == verifier.ROOT.as_posix()
            and delivery['bootstrapDirectory'] == preflight.VERIFIER.parent.as_posix())
    bootstrap = {'session-review-preflight-delivery.json': delivery_raw}
    require(set(delivery['bootstrapFiles']) == {'session-review-preflight.py', 'session-review-installation.py'})
    for name, expected in delivery['bootstrapFiles'].items():
        raw = (ROOT / name).read_bytes()
        require(expected == {'bytes': len(raw), 'sha256': sha(raw), 'mode': '0444'})
        bootstrap[name] = raw
    require(sha(bootstrap['session-review-installation.py']) == preflight.VERIFIER_PIN)
    files = {}
    for directory, contents in [(derive.AFTER, runtime), (verifier.ROOT.as_posix(), tools),
                                (preflight.VERIFIER.parent.as_posix(), bootstrap)]:
        require(str(PurePosixPath(directory).parent) == BASE)
        for name, raw in contents.items():
            path = PurePosixPath(name)
            require(not path.is_absolute() and '..' not in path.parts and '\\' not in name and str(path) == name)
            destination = PurePosixPath(directory).name + '/' + name
            require(destination not in files)
            files[destination] = raw
    require(len(files) == 104)
    directories = {str(parent) for name in files for parent in PurePosixPath(name).parents if str(parent) != '.'}
    directories.add(PurePosixPath(derive.AFTER).name + '/admission')  # Empty, closed entry.
    require(not directories.intersection(files))
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode='w', format=tarfile.USTAR_FORMAT) as tar:
        for name in sorted(directories):
            member = tarfile.TarInfo(name + '/')
            member.type, member.mode, member.mtime = tarfile.DIRTYPE, 0o755, 0
            tar.addfile(member)
        for name, raw in sorted(files.items()):
            member = tarfile.TarInfo(name)
            member.size, member.mode, member.mtime = len(raw), 0o444, 0
            tar.addfile(member, io.BytesIO(raw))
    raw = archive.getvalue()
    record = {'format': 'ido-session-source-delivery-v1', 'targetBase': BASE, 'archiveSha256': sha(raw),
              'archiveBytes': len(raw), 'directories': sorted(directories),
              'files': {name: {'bytes': len(value), 'sha256': sha(value), 'mode': '0444'} for name, value in sorted(files.items())},
              'runtimeFiles': 82, 'toolFilesIncludingManifest': 19, 'bootstrapFiles': 3,
              'serviceOperations': [], 'moderationPosts': 0, 'mobileBuild': False,
              'installed': False, 'maintenanceAuthorized': False}
    return raw, record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--snapshot', type=Path, required=True)
    parser.add_argument('--common', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    raw, record = prepare(args.snapshot.read_bytes(), args.common.read_bytes())
    args.output.mkdir(parents=False, exist_ok=False)
    (args.output / 'payload.tar').write_bytes(raw)
    (args.output / 'delivery.json').write_text(json.dumps(record, sort_keys=True, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(json.dumps({'status': 'prepared-locally-not-installed', 'files': len(record['files']),
                      'archiveSha256': record['archiveSha256'], 'archiveBytes': len(raw)}))


if __name__ == '__main__':
    main()
