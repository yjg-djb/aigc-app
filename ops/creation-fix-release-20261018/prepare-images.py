"""Seal the creation-fix release image build: the live engine image plus the three reviewed fix files. The API image
is not built here (the switch takes the already built store-photos API image). Local only: never connects to the
host, builds or deploys.

Engine parent: the live composition engine image (source be287b5e). Exactly three engine files are replaced; the
build first proves the parent still holds their be287b5e text. The release commit's engine app tree must differ
from be287b5e in exactly these files, so nothing else rides along.
"""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[2]
HERE = 'ops/creation-fix-release-20261018/'
AGENT_PARENT = 'sha256:08656fe13077471d475fbb31a518987682ed40c052b856173cc18c86b7ef3109'
AGENT_PARENT_COMMIT = 'be287b5ebc3cb6f32a39d543696b9330679c9f4c'
REPLACED = ('app/agents/image.py', 'app/agents/image_composition.py', 'app/composition/finish.py')
ENGINE = 'ido-ai-engine/backend/'
FILENAME = 'creation-fix-images-20261018-v1.tar.gz'


def require(ok, code='CREATION_FIX_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def resolve(commit):
    value = git('rev-parse', '--verify', commit + '^{commit}').decode().strip()
    require(re.fullmatch('[a-f0-9]{40}', value) is not None, 'CREATION_FIX_COMMIT')
    return value


def tree(commit, prefix):
    names = [n for n in git('ls-tree', '-r', '--name-only', commit, '--', prefix).decode().split('\n') if n]
    require(all(n.startswith(prefix) and '..' not in n and '\\' not in n for n in names), 'CREATION_FIX_TREE_PATH')
    return {n: git('show', commit + ':' + n) for n in names}


def tar_bytes(contents):
    """Deterministic gzip tar: sorted members, root-owned 0644 files, zero mtimes."""
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w', format=tarfile.USTAR_FORMAT) as archive:
        for name, raw in sorted(contents.items()):
            info = tarfile.TarInfo(name); info.size, info.mode, info.mtime, info.uid, info.gid = len(raw), 0o644, 0, 0, 0
            info.uname = info.gname = ''; archive.addfile(info, io.BytesIO(raw))
    return gzip.compress(buffer.getvalue(), compresslevel=9, mtime=0)


def agent_context(commit):
    verifier = git('show', commit + ':' + HERE + 'verify-agent-overlay.py').decode()
    parent_tree = tree(AGENT_PARENT_COMMIT, ENGINE + 'app/')
    successor_tree = tree(commit, ENGINE + 'app/')
    require(set(parent_tree) == set(successor_tree), 'CREATION_FIX_AGENT_FILE_SET')
    changed = sorted(n.removeprefix(ENGINE) for n in successor_tree if parent_tree[n] != successor_tree[n])
    require(changed == sorted(REPLACED), 'CREATION_FIX_AGENT_SCOPE')
    pins = {}
    for name in REPLACED:
        before, after = parent_tree[ENGINE + name], successor_tree[ENGINE + name]
        require(b'\r' not in before, 'CREATION_FIX_AGENT_LINE_ENDINGS')
        # The live image may hold a file with CRLF line endings (observed 2026-10-17 for one display file).
        pins[name] = dict(parent=[sha(before), sha(before.replace(b'\n', b'\r\n'))], successor=sha(after))
    for key, value in dict(FILES=pins, SOURCE_COMMIT=commit).items():
        marker = key + ' = None'; require(verifier.count(marker) == 1, 'CREATION_FIX_AGENT_VERIFIER'); verifier = verifier.replace(marker, key + ' = ' + repr(value), 1)
    compile(verifier, 'verify-creation-fix-agent.py', 'exec')
    alias = 'ido-creation-fix-agent-parent:' + AGENT_PARENT[7:]
    labels = {'io.ido.creation-fix-release.source-commit': commit, 'io.ido.creation-fix-release.parent-image': AGENT_PARENT,
              'io.ido.creation-fix-release.engine-files': str(len(pins))}
    dockerfile = (f'FROM {alias}\nUSER root\nCOPY --chown=1000:1000 verify-creation-fix-agent.py /app/verify-creation-fix-agent.py\n'
                  'USER 1000:1000\nRUN python -I -B /app/verify-creation-fix-agent.py parent\nUSER root\n')
    for name in sorted(pins): dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile += 'USER 1000:1000\nRUN python -I -B /app/verify-creation-fix-agent.py successor\n'
    dockerfile += 'LABEL ' + ' '.join(k + '="' + v + '"' for k, v in labels.items()) + '\n'
    files = {'payload/' + n: successor_tree[ENGINE + n] for n in pins}
    files['verify-creation-fix-agent.py'] = verifier.encode(); files['Dockerfile'] = dockerfile.encode()
    return files, dict(parentImage=AGENT_PARENT, parentAlias=alias, labels=labels, files=pins)


def assemble(commit):
    commit = resolve(commit)
    agent, agent_scope = agent_context(commit)
    files = {'agent/' + n: b for n, b in agent.items()}
    inputs = canonical(dict(format='ido-creation-fix-image-inputs-v1', sourceCommit=commit, agent=agent_scope,
        files={n: pin(b) for n, b in sorted(files.items())}))
    files['inputs.json'] = inputs
    return files, agent_scope


def export(commit, destination):
    commit = resolve(commit)
    files, agent_scope = assemble(commit)
    contents = {'context/' + n: b for n, b in files.items()}
    contents['build-images.py'] = git('show', commit + ':' + HERE + 'build-images.py')
    require(len(contents) <= 100 and sum(map(len, contents.values())) <= 8000000, 'CREATION_FIX_ARCHIVE_LIMITS')
    packed = tar_bytes(contents); inputs_sha = sha(files['inputs.json'])
    unit = 'ido-creation-fix-images-' + commit[:12]; directory = '/var/tmp/' + unit
    launcher = git('show', commit + ':' + HERE + 'launch-template.py').decode()
    for key, value in dict(ARCHIVE='/home/ecs-user/' + FILENAME, ARCHIVE_SHA=sha(packed), ARCHIVE_BYTES=len(packed), UNIT=unit, INPUTS_SHA=inputs_sha).items():
        marker = key + ' = None'; require(launcher.count(marker) == 1); launcher = launcher.replace(marker, key + ' = ' + repr(value))
    compile(launcher, 'creation-fix-image-launcher', 'exec')
    command = ('# 将 ' + FILENAME + ' 上传到 /home/ecs-user/，在 ido-staging-app-01 整段执行一次。\n'
               '# 本步只构建一个新镜像（AI 引擎，修复创作失败），并在离线容器里自检；不切换服务、不写数据库、不调用付费模型、不构建 APP。\n'
               "sudo -n python3 -I -B - <<'IDO_CREATION_FIX_IMAGES'\n" + launcher + "\nIDO_CREATION_FIX_IMAGES\n")
    progress = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                f'sudo -n tail -n 8 {directory}/progress.log\n')
    report = dict(sourceCommit=commit, archive=FILENAME, archiveSha256=sha(packed), archiveBytes=len(packed), inputsSha256=inputs_sha, unit=unit,
        receipt=directory + '/receipt.json', agent=dict(parentImage=AGENT_PARENT, files=sorted(agent_scope['files'])),
        api='not built here (switch uses the store-photos API image)', serverExecuted=False, servicesChanged=False, databaseWrites=0, mobileBuilds=0)
    out = Path(destination); out.mkdir(parents=True, exist_ok=True)
    for name, raw in {FILENAME: packed, '01构建镜像.txt': command.encode(), '02查看镜像结果.txt': progress.encode(),
                      'image-handoff.json': (json.dumps(report, indent=2, ensure_ascii=False) + '\n').encode()}.items():
        path = out / name; require(not path.exists() or path.read_bytes() == raw, 'CREATION_FIX_EXPORT_EXISTS'); path.write_bytes(raw)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('commit'); parser.add_argument('destination')
    args = parser.parse_args(); print(json.dumps(export(args.commit, args.destination), ensure_ascii=False))
