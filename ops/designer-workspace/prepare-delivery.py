"""Prepare fixed API + minimal Agent overlays from the two observed parent images."""
import copy
import gzip
import hashlib
import io
import json
import subprocess
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
API_BASE = '7fe4a77f5535d1bf018301d8f11d2cbf49194e34'
API = 'fc06ed76c98b7c72bf79a0f83b9e37302a7f4a10'
AGENT_BASE = '8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d'
AGENT = '10905c01259115560bdbbef504c2ee669dee1717'
SPECS = {
 'api': ('sha256:4bd765730726335c4ee44470c0d8b41908b0582b1ddeb11083722fe493e7f5fe', API_BASE, API,
         '.tmp/designer-flow-7fe4a77f5535/source/api', 'd68281fb85a3684614cfe8a3ee4a021419e235fab767cf4faae13e6e3218b551'),
 'agent': ('sha256:b7e3546f5391b9d898716d329771911dfd0e5f8fb7ca3b8a86cef12aff3e3626', AGENT_BASE, AGENT,
           '.tmp/designer-flow-8b4cbee5a2d2/source/agent', 'e1e332c8b7376b81743ff0791288d7f9db12a7eab7d5dc676e2e8208e269c224'),
}


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def blob(commit, name):
    mode = git('ls-tree', '-z', commit, '--', name)
    if not mode.startswith(b'100644 blob ') or mode.count(b'\0') != 1:
        raise ValueError('SOURCE_MODE_OR_PATH')
    return git('show', commit + ':' + name)


def package(tool_commit):
    files, roles = {}, {}
    if git('diff', '--name-only', API_BASE, API, '--', 'package.json', 'pnpm-lock.yaml').strip():
        raise ValueError('API_DEPENDENCIES_CHANGED')
    changed = git('diff', '--name-status', '--no-renames', API_BASE, API, '--', 'server', 'ops/designer-workspace').decode().splitlines()
    api_paths = []
    for row in changed:
        status, name = row.split('\t')
        if status not in ('A', 'M') or not name.startswith(('server/', 'ops/designer-workspace/')):
            raise ValueError('API_CHANGE_SCOPE')
        api_paths.append(name)
    if len(api_paths) != 27:
        raise ValueError('API_CHANGE_COUNT')
    agent_delta = git('diff', '--name-only', AGENT_BASE, AGENT, '--', 'ido-ai-engine/backend/app').decode().splitlines()
    if agent_delta != ['ido-ai-engine/backend/app/agents/presentation.py']:
        raise ValueError('AGENT_CHANGE_SCOPE')
    if git('diff', '--name-only', AGENT_BASE, AGENT, '--', 'ido-ai-engine/backend/pyproject.toml').strip():
        raise ValueError('AGENT_DEPENDENCIES_CHANGED')
    for role, (parent, baseline, source, folder, digest) in SPECS.items():
        original = (ROOT / folder / 'designer-flow-source.json').read_bytes()
        if pin(original)['sha256'] != digest:
            raise ValueError('OBSERVED_PARENT_MANIFEST')
        manifest = copy.deepcopy(json.loads(original))
        if manifest['sourceCommit'] != baseline or manifest['role'] != role:
            raise ValueError('PARENT_SOURCE')
        changes = ({name: blob(source, name) for name in api_paths} if role == 'api' else
                   {'app/agents/presentation.py': blob(source, agent_delta[0])})
        for name, raw in changes.items():
            files[role + '/' + name] = raw
            if name.startswith(('server/', 'app/')):
                manifest['patches'][name] = pin(raw)
        manifest['sourceCommit'] = source
        files[role + '/designer-flow-source.json'] = canonical(manifest)
        verifier = 'verify-api.mjs' if role == 'api' else 'verify-agent.py'
        verified = (ROOT / folder / verifier).read_bytes()
        expected = ('1a5f0e2edabc784dfe8f50810055ae49457eacff8f3404be612124f4cfdc2695' if role == 'api'
                    else '98ba6ac1e47cdf7a5dbb8d2c6e21d8a401d46f8ac4c78d777dee603662784dba')
        if pin(verified)['sha256'] != expected:
            raise ValueError('OBSERVED_VERIFIER')
        if role == 'api':
            extra = blob(tool_commit, 'ops/designer-workspace/verify-api-extra.mjs').decode()
            extra = extra.replace('__OPERATOR_SHA__', pin(changes['ops/designer-workspace/schema-operation.mjs'])['sha256'])
            text = verified.decode()
            if text.count('console.log(JSON.stringify(') != 1 or text.count('files: found.size, schemaChecksum:') != 1:
                raise ValueError('VERIFIER_INSERTION')
            text = text.replace('console.log(JSON.stringify(', extra + '\nconsole.log(JSON.stringify(')
            text = text.replace('files: found.size, schemaChecksum:',
                'files: found.size, workspaceSchemaChecksum: workspace.designerWorkspaceChecksum, workspaceOperatorVerified: true, schemaChecksum:')
            verified = text.encode()
        files[role + '/' + verifier] = verified
        tag = 'ido-workspace-' + role + '-base:' + source[:12]
        folders = 'COPY --chown=1000:1000 server /app/server\nCOPY --chown=1000:1000 ops /app/ops\n' if role == 'api' else 'COPY --chown=1000:1000 app /app/app\n'
        command = 'node /app/verify-api.mjs' if role == 'api' else 'python -B /app/verify-agent.py'
        files[role + '/Dockerfile'] = (f'FROM {tag}\nUSER root\n' + folders
            + f'COPY --chown=1000:1000 designer-flow-source.json {verifier} /app/\nUSER 1000:1000\nRUN {command}\n'
            + f'LABEL io.ido.designer-flow.source="{source}" io.ido.workspace.source="{source}" io.ido.workspace.parent="{parent}"\n').encode()
        roles[role] = {'parentImage': parent, 'baselineCommit': baseline, 'sourceCommit': source,
                       'baseTag': tag, 'productionChanges': len(changes)}
    files['offline-build.py'] = blob(tool_commit, 'ops/designer-workspace/offline-build.py')
    files['delivery.json'] = canonical({'format': 'ido-workspace-image-inputs-v1', 'toolCommit': tool_commit,
        'roles': roles, 'files': {n: pin(b) for n, b in sorted(files.items())},
        'databaseWrites': 0, 'paidCalls': 0, 'mobileBuilds': 0, 'runtimeSwitched': False})
    return files


def archive(files):
    output = io.BytesIO()
    with (gzip.GzipFile(filename='', fileobj=output, mode='wb', mtime=0) as gz,
          tarfile.open(fileobj=gz, mode='w|', format=tarfile.USTAR_FORMAT) as tar):
        for name, raw in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.size, item.mode, item.mtime = len(raw), 0o444, 0
            tar.addfile(item, io.BytesIO(raw))
    return output.getvalue()


def main():
    if git('diff', '--name-only', 'HEAD').strip():
        raise ValueError('COMMIT_DELIVERY_TOOLS_FIRST')
    commit = git('rev-parse', 'HEAD').decode().strip()
    files = package(commit)
    raw = archive(files)
    folder = ROOT / '.tmp' / ('workspace-images-' + commit[:12])
    folder.mkdir()
    for name, data in files.items():
        path = folder / 'source' / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    target = folder / 'ido-workspace-images-20261001.tar.gz'
    target.write_bytes(raw)
    launcher = blob(commit, 'ops/designer-workspace/build-launcher.py').decode()
    launcher = launcher.replace('__ARCHIVE_SHA__', pin(raw)['sha256']).replace('__DELIVERY_SHA__', pin(files['delivery.json'])['sha256'])
    launch = folder / 'ido-workspace-build-20261001.py'
    launch.write_bytes(launcher.encode())
    record = {'status': 'offline-server-image-inputs-ready', 'toolCommit': commit,
        'archive': {'path': str(target), **pin(raw)}, 'launcher': {'path': str(launch), **pin(launcher.encode())},
        'deliverySha256': pin(files['delivery.json'])['sha256'], 'roles': json.loads(files['delivery.json'])['roles'],
        'imageBuilt': False, 'deployed': False, 'schemaInstalled': False, 'mobileBuilds': 0, 'paidCalls': 0}
    (folder / 'delivery-record.json').write_bytes(canonical(record))
    print(json.dumps(record))


if __name__ == '__main__':
    main()
