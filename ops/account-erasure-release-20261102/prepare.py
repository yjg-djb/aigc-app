"""Export a committed erasure API/worker overlay. Never reads dirty source or connects to a host."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile

SOURCE = 'c4cc1b176faaa4e981a14fd0e4e09d2ab2fa7e64'
PARENT_COMMIT = 'bbab3e4ee295290f2bc84965ce304dd3ecf48ac9'
PARENT_IMAGE = 'sha256:4cc7ca22631edc7346cebe6213fcaeaa435e5e14bb421f1606b2fe2a803942fe'
HERE = 'ops/account-erasure-release-20261102/'
ARCHIVE = 'account-erasure-images-20261102-v1.tar.gz'


def require(ok, code):
    if not ok:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pin(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()


def git(repo, *args, data=None):
    return subprocess.check_output(['git', *args], cwd=repo, input=data)


def tree(repo, commit, prefix):
    rows = []
    for entry in git(repo, 'ls-tree', '-r', '-z', commit, '--', prefix).split(b'\0'):
        if not entry:
            continue
        header, name = entry.split(b'\t', 1)
        mode, kind, oid = header.split()
        name = name.decode('utf8')
        require(mode in (b'100644', b'100755') and kind == b'blob', 'EXPORT_SOURCE_TYPE')
        require(name.startswith(prefix) and not any(x in name for x in ('..', '\\', ':')), 'EXPORT_SOURCE_PATH')
        rows.append((name, oid))
    data = git(repo, 'cat-file', '--batch', data=b''.join(oid + b'\n' for _, oid in rows))
    found, at = {}, 0
    for name, oid in rows:
        end = data.index(b'\n', at)
        actual, kind, length = data[at:end].split()
        size = int(length)
        at = end + 1
        require(actual == oid and kind == b'blob' and data[at+size:at+size+1] == b'\n', 'EXPORT_BLOB_CHANGED')
        found[name] = data[at:at+size]
        at += size + 1
    require(at == len(data), 'EXPORT_BLOB_TRAILING')
    return found


def archive(contents):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w', format=tarfile.GNU_FORMAT) as output:
        for name, raw in sorted(contents.items()):
            info = tarfile.TarInfo(name)
            info.size, info.mode, info.mtime, info.uid, info.gid = len(raw), 0o644, 0, 0, 0
            output.addfile(info, io.BytesIO(raw))
    return gzip.compress(buffer.getvalue(), compresslevel=9, mtime=0)


def assemble(repo, tool_commit):
    require(re.fullmatch('[a-f0-9]{40}', tool_commit), 'EXPORT_TOOL_COMMIT')
    before, after = tree(repo, PARENT_COMMIT, 'server/'), tree(repo, SOURCE, 'server/')
    require(len(before) == 594 and before.keys() <= after.keys(), 'EXPORT_PARENT_OR_REMOVAL')
    # The running image's dependencies and bootstrap remain authoritative. In-progress
    # WeChat/payment and package edits in the shared worktree must never be included.
    for name in ('package.json', 'pnpm-lock.yaml', 'server/bootstrap.mjs'):
        require(git(repo, 'show', PARENT_COMMIT + ':' + name) == git(repo, 'show', SOURCE + ':' + name), 'EXPORT_DEPENDENCY_OR_BOOTSTRAP_CHANGE')
    changed = sorted(n for n in after if n not in before or before[n] != after[n])
    require(bool(changed), 'EXPORT_EMPTY_CHANGE')
    owned = tree(repo, SOURCE, 'ops/account-erasure-20261102/')
    files = {n: after[n] for n in changed}
    files.update(owned)
    files['verify-account-erasure-image.mjs'] = git(repo, 'show', tool_commit + ':' + HERE + 'verify-image.mjs')
    files['verify-account-erasure-bootstrap.mjs'] = git(repo, 'show', SOURCE + ':ops/checkout-direct/verify-bootstrap.mjs')
    manifest = {'format': 'ido-account-erasure-image-source-v1', 'sourceCommit': SOURCE,
        'toolCommit': tool_commit, 'parentImage': PARENT_IMAGE, 'parentSourceCommit': PARENT_COMMIT,
        'serverFiles': len(after), 'changed': changed, 'files': {n: pin(b) for n, b in sorted(after.items())},
        'supportFiles': {n: pin(b) for n, b in sorted(files.items()) if not n.startswith('server/')},
        'admissionDefault': 'closed', 'databaseInstallationRequired': True,
        'newDependencies': False, 'mobileBuild': False}
    raw_manifest = canonical(manifest)
    files['account-erasure-release-source.json'] = raw_manifest
    alias = 'ido-account-erasure-parent:' + PARENT_IMAGE[7:]
    labels = {'io.ido.account-erasure.source': SOURCE, 'io.ido.account-erasure.manifest': sha(raw_manifest),
              'io.ido.account-erasure.tools': tool_commit}
    dockerfile = f'FROM {alias}\nUSER root\nCOPY --chown=1000:1000 payload/ /app/\nUSER 1000:1000\n'
    # Verify exactly once in the bounded offline container after the build. No
    # duplicate Dockerfile RUN of the same inventory/startup checks.
    dockerfile += 'LABEL ' + ' '.join(k + '=' + json.dumps(v) for k, v in labels.items()) + '\n'
    context = {'payload/' + n: b for n, b in files.items()}
    context['Dockerfile'] = dockerfile.encode()
    inputs = canonical({'format': 'ido-account-erasure-image-build-v1', 'sourceCommit': SOURCE,
        'toolCommit': tool_commit, 'parentImage': PARENT_IMAGE, 'parentAlias': alias,
        'sourceManifestSha256': sha(raw_manifest), 'labels': labels,
        'files': {n: pin(b) for n, b in sorted(context.items())}})
    context['inputs.json'] = inputs
    contents = {'context/' + n: b for n, b in context.items()}
    contents['build.py'] = git(repo, 'show', tool_commit + ':' + HERE + 'build.py')
    return contents, inputs, manifest


def export(repo, tool_commit, destination):
    contents, inputs, manifest = assemble(repo, tool_commit)
    require(len(contents) <= 256 and sum(map(len, contents.values())) <= 32000000, 'EXPORT_SIZE')
    packed = archive(contents)
    unit = 'ido-account-erasure-images-' + tool_commit[:12]
    launcher = git(repo, 'show', tool_commit + ':' + HERE + 'launch.py').decode()
    for key, value in {'ARCHIVE': '/home/ecs-user/' + ARCHIVE, 'ARCHIVE_SHA': sha(packed),
                       'ARCHIVE_BYTES': len(packed), 'UNIT': unit, 'INPUTS_SHA': sha(inputs)}.items():
        require(launcher.count(key + ' = None') == 1, 'EXPORT_LAUNCHER_PLACEHOLDER')
        launcher = launcher.replace(key + ' = None', key + ' = ' + repr(value))
    compile(launcher, '<account-erasure-launch>', 'exec')
    command = "# 上传压缩包到 /home/ecs-user/ 后，在 ido-staging-app-01 整段执行一次。\n# 只构建服务端镜像并离线验证；不切服务、不安装数据库、不启动删除、不打 APP 包。\nsudo -n /usr/bin/python3 -I -B - <<'IDO_ACCOUNT_ERASURE_BUILD'\n" + launcher + '\nIDO_ACCOUNT_ERASURE_BUILD\n'
    directory = '/var/tmp/' + unit
    progress = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                f'sudo -n tail -n 12 {directory}/progress.log\n'
                f'sudo -n test ! -f {directory}/receipt.json || sudo -n cat {directory}/receipt.json\n')
    report = {'format': 'ido-account-erasure-build-delivery-v1', 'sourceCommit': SOURCE,
        'toolCommit': tool_commit, 'archive': ARCHIVE, **pin(packed), 'parentImage': PARENT_IMAGE,
        'serverFiles': manifest['serverFiles'], 'overlayServerFiles': len(manifest['changed']),
        'unit': unit, 'receipt': directory + '/receipt.json', 'serverExecuted': False,
        'databaseInstalled': False, 'workerEnabled': False, 'publicAdmissionEnabled': False,
        'legalPublished': False, 'mobileBuilds': 0}
    out = Path(destination)
    out.mkdir(parents=True, exist_ok=True)
    outputs = {ARCHIVE: packed, '04-构建注销服务镜像.txt': command.encode(),
               '05-查看镜像结果.txt': progress.encode(), 'build-delivery.json': (json.dumps(report, indent=2, ensure_ascii=False)+'\n').encode()}
    for name, raw in outputs.items():
        target = out / name
        require(not target.exists() or target.read_bytes() == raw, 'EXPORT_EXISTS_WITH_DIFFERENT_CONTENT')
        target.write_bytes(raw)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo', required=True)
    parser.add_argument('--tool-commit', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    print(json.dumps(export(args.repo, args.tool_commit, args.out), ensure_ascii=False))
