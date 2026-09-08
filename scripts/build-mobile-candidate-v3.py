"""Build an independently pinned candidate archive with separately reviewed local tooling."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile
import uuid

ROOT = Path(__file__).resolve().parents[1]
BASE = 'sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df'
LOCKS = {
    'package.runtime.json': '36c6b352adca6c2c26114ea0d8070bee28ccce9e15c1e776bee848321553d91e',
    'package-lock.runtime.json': '02690a442e05edf0406f6bf4801d2559a994e203f2c1aff9615a1f0a7797a90a',
    'runtime-dependency-policy.json': '28e2a8365ed19bdb3ede9d30f8e7306ec8e54ba90a6d6291d2778a70c23113b0',
}
ENV = {k: v for k, v in os.environ.items() if k.lower() in {
    'path', 'systemroot', 'windir', 'comspec', 'pathext', 'temp', 'tmp', 'userprofile',
    'appdata', 'localappdata', 'home', 'programfiles', 'programdata', 'programw6432'}}

def digest(data):
    return hashlib.sha256(data).hexdigest()

def require(value, code):
    if not value:
        raise ValueError(code)

def run(args, cwd=None, timeout=45):
    return subprocess.run(args, cwd=cwd, env=ENV, check=True, capture_output=True, timeout=timeout).stdout

def safe_path(value):
    require(isinstance(value, str) and '\\' not in value and ':' not in value, 'ARCHIVE_PATH_INVALID')
    path = PurePosixPath(value)
    require(not path.is_absolute() and all(p not in ('', '.', '..') for p in value.split('/')), 'ARCHIVE_PATH_INVALID')
    require(value.startswith(('server/', 'tests/contract/')) or value in
            ['ops/staging/app-gateway/' + name for name in LOCKS], 'ARCHIVE_PATH_NOT_APPROVED')
    return value

def validate_tooling(commit):
    require(re.fullmatch('[a-f0-9]{40}', commit), 'TOOLS_COMMIT_INVALID')
    files = ['scripts/build-mobile-candidate-v3.py', 'ops/mobile-candidate/Dockerfile-v3', 'ops/mobile-candidate/verify-image-v3.mjs']
    result = []
    for name in files:
        content = (ROOT / name).read_bytes()
        blob = run(['git', '--no-replace-objects', '-c', 'safe.directory=' + ROOT.as_posix(), 'cat-file', 'blob', commit + ':' + name], ROOT)
        require(content.replace(b'\r\n', b'\n') == blob.replace(b'\r\n', b'\n'), 'TOOLING_BLOB_MISMATCH')
        result.append({'path': name, 'sha256': digest(content), 'commitBlobSha256': digest(blob)})
    return result

def validate_source(assembly_path, commit, archive_sha):
    require(re.fullmatch('[a-f0-9]{40}', commit) and re.fullmatch('[a-f0-9]{64}', archive_sha), 'PIN_INVALID')
    assembly = json.loads(assembly_path.read_text(encoding='utf-8'))
    source = Path(assembly['candidateDirectory']).resolve()
    require(assembly['candidateCommit'] == commit and assembly['workingTreeDirty'] is False, 'ASSEMBLY_COMMIT_INVALID')
    git = ['git', '--no-replace-objects', '-c', 'safe.directory=' + source.as_posix()]
    require(run(git + ['rev-parse', 'HEAD'], source).decode().strip() == commit, 'SOURCE_HEAD_CHANGED')
    require(not run(git + ['status', '--porcelain=v1', '--untracked-files=all'], source).strip(), 'SOURCE_DIRTY')
    archive = assembly_path.parent / 'candidate-runtime-source.tar.gz'
    raw = archive.read_bytes()
    require(digest(raw) == archive_sha == assembly['archive']['sha256'] and len(raw) == assembly['archive']['bytes'], 'ARCHIVE_PIN_MISMATCH')
    entries = assembly['archive']['entries']
    expected = {safe_path(e['path']): e for e in entries}
    require(len(expected) == len(entries) and len(entries) > 0, 'DUPLICATE_ENTRY')
    result = {}
    directories = {str(parent) for name in expected for parent in PurePosixPath(name).parents if str(parent) != '.'}
    with tarfile.open(archive, 'r:gz') as tar:
        for item in tar.getmembers():
            if item.isdir():
                require(item.name in directories, 'ARCHIVE_DIRECTORY_INVALID')
                continue
            name = safe_path(item.name)
            require(item.isfile() and not item.issym() and not item.islnk() and name not in result, 'ARCHIVE_TYPE_INVALID')
            require(name in expected and item.size <= 10_000_000, 'ARCHIVE_ENTRY_INVALID')
            content = tar.extractfile(item).read()
            require(len(content) == expected[name]['bytes'] and digest(content) == expected[name]['sha256'], 'ARCHIVE_ENTRY_HASH_MISMATCH')
            require(not (source / name).is_symlink() and (source / name).read_bytes() == content, 'SOURCE_FILE_CHANGED')
            # Status alone can be hidden by skip-worktree; replacement refs must not rewrite the pin.
            require(run(git + ['cat-file', 'blob', commit + ':' + name], source) == content, 'COMMIT_BLOB_MISMATCH')
            result[name] = content
    require(set(result) == set(expected), 'ARCHIVE_SET_MISMATCH')
    for name, pinned in LOCKS.items():
        require(digest(result['ops/staging/app-gateway/' + name]) == pinned, 'RUNTIME_LOCK_CHANGED')
    return result

def build(args):
    tooling = validate_tooling(args.tools_commit)
    require(re.fullmatch(r'\d{4}_[a-z0-9_]+', args.schema), 'SCHEMA_INVALID')
    files = validate_source(Path(args.assembly).resolve(), args.commit, args.archive_sha256)
    endpoint = json.loads(run([args.docker, 'context', 'inspect', '--format', '{{json .Endpoints.docker.Host}}']))
    require(endpoint in ('npipe:////./pipe/dockerDesktopLinuxEngine', 'npipe:////./pipe/docker_engine', 'unix:///var/run/docker.sock'), 'DOCKER_NOT_LOCAL')
    docker = [args.docker, '--host', endpoint]
    base = json.loads(run(docker + ['image', 'inspect', BASE]))[0]
    require(base['Id'] == BASE and base['Os'] == 'linux' and base['Architecture'] == 'amd64', 'BASE_IMAGE_MISMATCH')
    execution = uuid.uuid4().hex
    directory = ROOT / '.tmp' / 'mobile-candidate-v3' / execution
    context = directory / 'context'
    context.mkdir(parents=True, exist_ok=False)
    for name, content in files.items():
        destination = context / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(content)
    mapped = {'ops/staging/app-gateway/' + n: target for n, target in zip(LOCKS, ['package.json', 'package-lock.json', 'runtime-dependency-policy.json'])}
    manifest = {'sourceCommit': args.commit, 'archiveSha256': args.archive_sha256, 'schema': args.schema,
                'files': [{'path': mapped.get(n, n), 'bytes': len(b), 'sha256': digest(b)} for n, b in sorted(files.items())]}
    manifest_bytes = (json.dumps(manifest, indent=2) + '\n').encode()
    (context / 'source-files.json').write_bytes(manifest_bytes)
    for name, origin in [('Dockerfile', 'Dockerfile-v3'), ('verify-image.mjs', 'verify-image-v3.mjs')]:
        (context / name).write_bytes((ROOT / 'ops/mobile-candidate' / origin).read_bytes())
    inputs = [{'path': p.relative_to(context).as_posix(), 'sha256': digest(p.read_bytes())} for p in sorted(context.rglob('*')) if p.is_file()]
    input_sha = digest(json.dumps(inputs, sort_keys=True).encode())
    tag = 'ido-mobile-api-candidate:a4-' + execution
    pins = {'CANDIDATE_RELEASE_SHA': args.commit, 'CANDIDATE_ARCHIVE_SHA256': args.archive_sha256,
            'CANDIDATE_MANIFEST_SHA256': digest(manifest_bytes), 'CANDIDATE_BUILD_INPUT_SHA256': input_sha, 'CANDIDATE_SCHEMA': args.schema}
    command = docker + ['build', '--platform', 'linux/amd64', '--pull=false', '--provenance=false', '--progress=plain', '--tag', tag]
    for key, value in pins.items():
        command += ['--build-arg', key + '=' + value]
    completed = subprocess.run(command + [str(context)], env=ENV, capture_output=True, timeout=600)
    (directory / 'build.log').write_bytes(completed.stdout + completed.stderr)
    require(completed.returncode == 0, 'IMAGE_BUILD_FAILED: ' + str(directory / 'build.log'))
    image = json.loads(run(docker + ['image', 'inspect', tag]))[0]
    labels = image['Config']['Labels']
    for label, key in {'org.opencontainers.image.revision': 'CANDIDATE_RELEASE_SHA', 'io.ido.candidate.archive': 'CANDIDATE_ARCHIVE_SHA256',
                       'io.ido.candidate.manifest': 'CANDIDATE_MANIFEST_SHA256', 'io.ido.candidate.build-input': 'CANDIDATE_BUILD_INPUT_SHA256',
                       'io.ido.candidate.schema': 'CANDIDATE_SCHEMA'}.items():
        require(labels.get(label) == pins[key], 'IMAGE_LABEL_MISMATCH')
    require(image['Config']['User'] == '1000:1000' and image['Os'] == 'linux' and image['Architecture'] == 'amd64', 'IMAGE_RUNTIME_MISMATCH')
    require(validate_source(Path(args.assembly).resolve(), args.commit, args.archive_sha256) == files, 'SOURCE_CHANGED_DURING_BUILD')
    require(all(digest((context / e['path']).read_bytes()) == e['sha256'] for e in inputs), 'BUILD_CONTEXT_CHANGED')
    require(validate_tooling(args.tools_commit) == tooling, 'TOOLING_CHANGED_DURING_BUILD')
    report = {'status': 'built-contract-tested', 'scope': 'local-candidate-v3-image-only', 'id': execution, 'imageId': image['Id'],
              'tag': tag, 'sourceCommit': args.commit, 'archiveSha256': args.archive_sha256, 'manifestSha256': digest(manifest_bytes),
              'buildInputSha256': input_sha, 'schema': args.schema, 'sourceFilesVerified': len(files), 'deploymentReady': False,
              'remotePushed': False, 'toolsCommit': args.tools_commit, 'tooling': tooling, 'reportPath': str(directory / 'image.json')}
    (directory / 'image.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report))

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--assembly', required=True)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--archive-sha256', required=True)
    parser.add_argument('--schema', required=True)
    parser.add_argument('--tools-commit', required=True)
    parser.add_argument('--docker', default='docker')
    build(parser.parse_args())
