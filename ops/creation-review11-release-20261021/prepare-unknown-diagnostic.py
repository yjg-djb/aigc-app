"""Export a committed value-free unknown-reason diagnostic; no server connection."""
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
NAME = 'creation-review11-unknown-reasons-v1.py'


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def blob(commit, path):
    if not re.fullmatch('[a-f0-9]{40}', commit):
        raise ValueError('INVALID_TOOL_COMMIT')
    return subprocess.check_output(['git', 'show', commit + ':' + path], cwd=ROOT)


def assemble(template, summary):
    compile(summary, 'unknown-summary', 'exec')
    if not 0 < len(summary) < 20000:
        raise ValueError('SUMMARY_SIZE')
    held = {**pin(summary), 'data': base64.b64encode(summary).decode()}
    pattern = re.compile(r'^SUMMARY_SOURCE = None(?=\r?$)', re.MULTILINE)
    text = template.decode()
    if len(pattern.findall(text)) != 1:
        raise ValueError('TEMPLATE_MARKER')
    text = pattern.sub(lambda _: 'SUMMARY_SOURCE = ' + repr(held), text, count=1)
    tree = ast.parse(text)
    values = [ast.literal_eval(node.value) for node in tree.body
              if isinstance(node, ast.Assign)
              and any(isinstance(target, ast.Name) and target.id == 'SUMMARY_SOURCE'
                      for target in node.targets)]
    if values != [held]:
        raise ValueError('SUMMARY_ASSIGNMENT')
    compile(text, 'sealed-unknown-diagnostic', 'exec')
    return text.encode()


def command(raw):
    return f'''sudo -n /usr/bin/python3 -I -B - <<'IDO_REVIEW11_UNKNOWN_REASONS'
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
IDO_REVIEW11_UNKNOWN_REASONS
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
    template = blob(args.commit, OPS + 'process-unknown-diagnostic.py')
    summary = blob(args.commit, OPS + 'reason_summary.py')
    raw = assemble(template, summary)
    cmd = command(raw)
    manifest = {
        'format': 'ido-review11-unknown-reasons-delivery-v1', 'toolCommit': args.commit,
        'script': {'filename': NAME, **pin(raw)},
        'command': {'filename': '01查看未识别原因.txt', **pin(cmd)},
        'sources': {'process-unknown-diagnostic.py': pin(template), 'reason_summary.py': pin(summary)},
        'serverExecuted': False, 'rolloutReady': False,
        'reusedUploads': [
            {'filename': 'creation-review11-process-observation-v3.py', 'bytes': 370389,
             'sha256': 'f828a769f538835aa08c5e99f4cbfd3fe08a85591bec06c40e885ce278c35fb7'},
            {'filename': 'creation-review11-classifier-diagnostic-v1.py', 'bytes': 14004,
             'sha256': 'cbeb5ea3790767325284622a1d83741ecd07a0f52bb9fd0eeaa57bad9d7b7a2c'},
        ],
    }
    readme='''# 第11轮：解释生成记录为什么暂时无法判断

v3检查已完整执行，截图显示262条记录中有21条生成记录在提取设计参数阶段未被识别；具体原因未在原汇总中保存。这不等于数据损坏或已证明不兼容。

## 操作

只上传本目录的 `creation-review11-unknown-reasons-v1.py` 到服务器 `/home/ecs-user/`，保持文件名。再在 `ido-staging-app-01` 的 Bash 终端完整执行 `01查看未识别原因.txt`，将最后的 `GENERATION_UNKNOWN_REASONS_OBSERVED` 结果发回。

之前上传的v3检查文件和14004字节诊断文件会继续复用，不用重新上传或删除。三个文件均按固定大小和SHA256校验后使用。

## 这一步做什么

保留原v3只读查询、三个短时断网检查容器和清理，再用同一份内存快照及固定源码统计未识别原因。输出原因、源码校验位置、缺少的已知字段和额外字段数量，不显示用户设计、记录ID或实际额外字段名。

原检查结果及unknown阻断保持不变。主流程连同分类后的数据库和文件绑定复核全部成功后，才发布原因统计；失败时不会把此前缓存的统计作为有效结果。不会修改数据库、替换线上服务、取消订单、调用付费模型或构建安装包。

本地测试使用合成数据，真实21条记录的原因以用户执行结果为准。该诊断不是完整发布预检或上线许可，rolloutReady保持false。
'''.encode()
    args.output.mkdir(parents=True)
    files={NAME:raw,'01查看未识别原因.txt':cmd,'README.md':readme,
           '.gitattributes':b'* -text\n',
           'manifest.json':(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n').encode()}
    for name,data in files.items():
        (args.output/name).write_bytes(data)
    print(json.dumps({'output':str(args.output),'script':pin(raw),'rolloutReady':False}))


if __name__ == '__main__':
    main()
