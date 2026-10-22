"""Export committed reason and binding diagnostics without connecting to a server."""
import argparse
import ast
import base64
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[2]
OPS = 'ops/creation-review11-release-20261021/'
NAME = 'creation-review11-unknown-reasons-v2.py'


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def blob(commit, path):
    if not re.fullmatch('[a-f0-9]{40}', commit):
        raise ValueError('INVALID_TOOL_COMMIT')
    return subprocess.check_output(['git', 'show', commit + ':' + path], cwd=ROOT)


def assemble(template, summary, binding):
    text = template.decode()
    for marker, source in (('SUMMARY_SOURCE', summary), ('BINDING_SOURCE', binding)):
        compile(source, 'held-helper', 'exec')
        if not 0 < len(source) < 20000:
            raise ValueError('HELPER_SIZE')
        held = {**pin(source), 'data': base64.b64encode(source).decode()}
        pattern = re.compile(r'^' + marker + r' = None(?=\r?$)', re.MULTILINE)
        if len(pattern.findall(text)) != 1:
            raise ValueError('TEMPLATE_MARKER')
        text = pattern.sub(lambda _: marker + ' = ' + repr(held), text, count=1)
        tree = ast.parse(text)
        values = [ast.literal_eval(node.value) for node in tree.body
                  if isinstance(node, ast.Assign)
                  and any(isinstance(target, ast.Name) and target.id == marker
                          for target in node.targets)]
        if values != [held]:
            raise ValueError('HELPER_ASSIGNMENT')
    compile(text, 'sealed-unknown-diagnostic', 'exec')
    return text.encode()


def command(raw):
    return f'''sudo -n /usr/bin/python3 -I -B - <<'IDO_REVIEW11_UNKNOWN_REASONS_V2'
import hashlib,os,stat
path='/home/ecs-user/{NAME}'
fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
with os.fdopen(fd,'rb') as stream:
    info=os.fstat(stream.fileno())
    if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or info.st_size!={len(raw)}:
        raise SystemExit('UNKNOWN_REASON_UPLOAD_FILE')
    raw=stream.read({len(raw)+1})
if hashlib.sha256(raw).hexdigest()!='{pin(raw)['sha256']}':
    raise SystemExit('UNKNOWN_REASON_UPLOAD_CHANGED')
exec(compile(raw,'verified-unknown-reasons','exec'),{{'__name__':'__main__'}})
IDO_REVIEW11_UNKNOWN_REASONS_V2
'''.encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('commit')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if args.output.exists():
        raise ValueError('OUTPUT_EXISTS')
    if blob(args.commit, OPS + Path(__file__).name) != Path(__file__).read_bytes():
        raise ValueError('EXPORTER_NOT_COMMITTED')
    sources = {name: blob(args.commit, OPS + name) for name in (
        'process-unknown-diagnostic-v2.py', 'reason_summary.py', 'binding-order-observation.py')}
    raw = assemble(*sources.values())
    cmd = command(raw)
    manifest = {
        'format': 'ido-review11-unknown-reasons-delivery-v2', 'toolCommit': args.commit,
        'script': {'filename': NAME, **pin(raw)},
        'command': {'filename': '01检查并查看原因.txt', **pin(cmd)},
        'sources': {name: pin(data) for name, data in sources.items()},
        'bindingComparisonFormat': 'ido-review11-validated-mount-order-v1',
        'serverExecuted': False, 'rolloutReady': False,
        'reusedUploads': [
            {'filename': 'creation-review11-process-observation-v3.py', 'bytes': 370389,
             'sha256': 'f828a769f538835aa08c5e99f4cbfd3fe08a85591bec06c40e885ce278c35fb7'},
            {'filename': 'creation-review11-classifier-diagnostic-v1.py', 'bytes': 14004,
             'sha256': 'cbeb5ea3790767325284622a1d83741ecd07a0f52bb9fd0eeaa57bad9d7b7a2c'},
        ],
    }
    readme = '''# 第11轮：修正目录排列误判，再查看21条设计的未识别原因

本步骤属于交接计划中“多品类工艺优化”的上线前兼容检查：确认现有设计能否被新旧版本正确读取。目前新版镜像已准备，尚未上线，21条生成记录的具体未识别原因仍未查明。

最近一次检查的三个步骤已运行成功，临时容器已清理，但最后的数据库/文件绑定复核拒绝了结果。截图不足以证明服务器配置真的变化。本地已证明旧工具会把两个相同挂载条目的排列变化当成内容变化。

## 操作

只上传本目录的 `creation-review11-unknown-reasons-v2.py` 到服务器 `/home/ecs-user/`，保持文件名。在 `ido-staging-app-01` 的 Linux Bash 终端完整粘贴 `01检查并查看原因.txt`。之前上传的v3检查文件和classifier diagnostic v1继续复用，不用删除或重新上传。

## 本次修复

先执行原有挂载内容验证，再分别按目标目录排列两个mounts和configuredMounts条目。所有条目的字段和值、容器身份、启动时间、重启计数、网络、卷和文件检查均保留。完整对象的前后比较和摘要比较仍执行；新版回执用 `databaseBindingFormat` 明确摘要采用的排列规则，不能将其与旧版未排序摘要直接比较。

同一次运行会显示固定字段名差异，以及是否仅有排列变化，不显示实际配置或设计内容。没有自动重试。完整流程成功后才输出生成记录原因；任何真实变化或其他失败仍会拒绝，不能把早先算出的原因当成有效结果。

读取一次数据库快照，运行并清理最多三个断网临时检查容器。不会修改数据库、替换线上服务、处理付款、调用付费模型或构建手机安装包。原设计分类和unknown阻断不变，rolloutReady仍为false。

本地验证只使用合成数据及固定公开源码。若再次失败，请发回末尾 `GENERATION_UNKNOWN_REASONS_UNAVAILABLE` 和 `bindingObservations`；若成功，发回 `GENERATION_UNKNOWN_REASONS_OBSERVED` 及 `generationProjection`。无需反复运行旧命令。
'''.encode()
    args.output.mkdir(parents=True)
    files = {NAME: raw, '01检查并查看原因.txt': cmd, 'README.md': readme,
             '.gitattributes': b'* -text\n',
             'manifest.json': (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode()}
    for name, data in files.items():
        (args.output / name).write_bytes(data)
    print(json.dumps({'output': str(args.output), 'script': pin(raw), 'rolloutReady': False}))


if __name__ == '__main__':
    main()
