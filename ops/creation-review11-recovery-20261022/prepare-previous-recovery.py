"""Export an independently committed previous-only recovery, retaining original pins."""
import argparse
import ast
import base64
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess

HERE = 'ops/creation-review11-recovery-20261022/'
PRIVATE = '/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867'
FILENAME = 'creation-review11-previous-recovery-v1.json.gz'
ORIGINAL = {'path': PRIVATE + '/creation-review11-controller-20261022-6bec579a3f0e/run.py',
            'bytes': 1047342, 'sha256': '9d9a38c7350fc28ee378454b2e2a648f7b38bb5b89fa9898405680a287ce24ec'}


def need(ok):
    if ok is not True:
        raise ValueError('PREVIOUS_RECOVERY_EXPORT_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pin(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def literal(raw, name):
    rows = [ast.literal_eval(n.value) for n in ast.parse(raw).body if isinstance(n, ast.Assign)
            and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name) and n.targets[0].id == name]
    need(len(rows) == 1)
    return rows[0]


def seal(raw, name, value):
    need(literal(raw, name) is None)
    pattern = re.compile(rb'^' + name.encode() + rb' = None(?=\r?$)', re.M)
    need(len(pattern.findall(raw)) == 1)
    result = pattern.sub(lambda _: name.encode() + b' = ' + repr(value).encode('ascii'), raw)
    need(literal(result, name) == value)
    compile(result, 'sealed-previous-recovery', 'exec')
    return result


READ = '''import base64,gzip,hashlib,io,json,os,stat
def need(ok):
    if ok is not True:raise SystemExit('RECOVERY_UPLOAD_REFUSED')
def sig(m):return (m.st_dev,m.st_ino,m.st_mode,m.st_uid,m.st_gid,m.st_nlink,m.st_size,m.st_mtime_ns,m.st_ctime_ns)
def read(path,pin,root=False):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    with os.fdopen(fd,'rb') as stream:
        m=os.fstat(stream.fileno())
        need(stat.S_ISREG(m.st_mode) and m.st_nlink==1 and m.st_size==pin['bytes'])
        if root:need(m.st_uid==m.st_gid==0 and stat.S_IMODE(m.st_mode)==0o400)
        raw=stream.read(pin['bytes']+1)
        need(sig(m)==sig(os.fstat(stream.fileno())) and sig(m)==sig(os.stat(path,follow_symlinks=False)))
    need(len(raw)==pin['bytes'] and hashlib.sha256(raw).hexdigest()==pin['sha256'])
    return raw
'''


def shell(body, label):
    body = 'import json,sys\ndef execute():\n' + ''.join('    ' + s + '\n' for s in body.splitlines()) + '''try:
    execute()
except BaseException:
    print(json.dumps({'status':'previous-recovery-command-refused','automaticRetry':False,'rolloutReady':False}))
    raise SystemExit(1)
'''
    compile(body, 'bootstrap', 'exec')
    return ("sudo -n /usr/bin/python3 -I -B - <<'" + label + "'\n" + body + label + '\n').encode('ascii')


def assemble(commit, reader):
    need(re.fullmatch('[a-f0-9]{40}', commit) is not None)
    names = ('recover-entry-template.py', 'recovery-launcher-template.py', 'recover-previous.py')
    sources = {name: reader(commit, HERE + name) for name in names}
    for name, raw in sources.items():
        need(type(raw) is bytes and 0 < len(raw) <= 512 * 1024)
        compile(raw, name, 'exec')
    need(literal(sources['recover-entry-template.py'], 'ORIGINAL_SHA') == ORIGINAL['sha256']
         and literal(sources['recover-entry-template.py'], 'ORIGINAL_BYTES') == ORIGINAL['bytes'])
    implementation = sources['recover-previous.py']
    pack = {'format': 'ido-review11-previous-recovery-v1', 'toolCommit': commit,
            'files': {'previous-runtime-recovery.py': {**pin(implementation),
                      'data': base64.b64encode(implementation).decode('ascii')}}}
    run = seal(sources['recover-entry-template.py'], 'PACK', pack)
    spec = {'toolCommit': commit, 'run': pin(run), 'original': ORIGINAL,
            'root': PRIVATE + '/creation-review11-previous-recovery-launcher-20261022-v1',
            'unit': 'ido-review11-previous-recovery-20261022-v1'}
    launcher = seal(sources['recovery-launcher-template.py'], 'SPEC', spec)
    archive = canonical({'format': 'ido-review11-previous-recovery-upload-v1',
                         'run.py': base64.b64encode(run).decode('ascii'),
                         'launcher.py': base64.b64encode(launcher).decode('ascii')})
    need(len(archive) <= 2 * 1024 * 1024)
    packed = bytearray(gzip.compress(archive, mtime=0))
    packed[9] = 255
    package = bytes(packed)
    body = READ + f"packed=read('/home/ecs-user/{FILENAME}',{pin(package)!r})\n"
    body += (f'with gzip.GzipFile(fileobj=io.BytesIO(packed)) as f:raw=f.read({len(archive)+1})\n'
             f'need(len(raw)=={len(archive)})\n'
             "p=json.loads(raw);need(type(p) is dict and set(p)=={'format','run.py','launcher.py'} and p['format']=='ido-review11-previous-recovery-upload-v1')\n"
             "parts={n:base64.b64decode(p[n],validate=True) for n in ('run.py','launcher.py')}\n")
    for name, raw in (('run.py', run), ('launcher.py', launcher)):
        body += f"need(len(parts[{name!r}])=={len(raw)} and hashlib.sha256(parts[{name!r}]).hexdigest()=={sha(raw)!r})\n"
    body += ("ns={'__name__':'verified_previous_recovery_launcher'}\n"
             "exec(compile(parts['launcher.py'],'verified-previous-recovery-launcher','exec'),ns)\n"
             "print(json.dumps(ns['start'](parts['run.py'],parts['launcher.py']),sort_keys=True))\n")
    status = READ + f"raw=read({spec['root']+'/launcher.py'!r},{pin(launcher)!r},True)\n"
    status += ("ns={'__name__':'verified_previous_recovery_launcher'}\n"
               "exec(compile(raw,'verified-previous-recovery-launcher','exec'),ns)\n"
               "print(json.dumps(ns['status'](raw),sort_keys=True,indent=2))\n")
    files = {FILENAME: package, '05-recover-previous.txt': shell(body, 'IDO_REVIEW11_RECOVER_PREVIOUS'),
             '06-recovery-status.txt': shell(status, 'IDO_REVIEW11_PREVIOUS_STATUS')}
    manifest = {'format': 'ido-review11-previous-recovery-delivery-v1', 'toolCommit': commit, 'originalEntry': ORIGINAL,
                'run': pin(run), 'launcher': pin(launcher), 'root': spec['root'], 'unit': spec['unit'],
                'sources': {name: {**pin(raw), 'source': commit + ':' + HERE + name} for name, raw in sources.items()},
                'files': {name: pin(raw) for name, raw in files.items()}, 'serverExecuted': False,
                'automaticRetry': False, 'rolloutReady': False}
    files['manifest.json'] = canonical(manifest) + b'\n'
    files['.gitattributes'] = b'* -text\n'
    files['00-先看这里.md'] = '''# 先恢复旧版业务

当前状态：R11 切换因为工具的脚本路径错误中断，业务入口已关闭。此包只恢复切换前的 R10，不继续发布 R11。

1. 把本目录唯一的 `.json.gz` 文件上传到服务器 `/home/ecs-user/`，文件名保持不变。
2. 打开 `05-recover-previous.txt`，完整复制到 `ecs-user@ido-staging-app-01` 的终端运行一次。
3. 打开 `06-recovery-status.txt`，复制执行查看结果。这条状态命令可以重复执行。

看到 `previous-recovery-launched` 只表示后台恢复已启动。须同时看到状态命令的 `previous-recovery-action-completed`、`returnCode: 0` 和 `previous-runtime-restored`，才表示工具已完成旧版恢复及健康检查。随后再检查实际页面能否打开和登录。

工具会重新核对原失败记录、旧版文件、数据卷和数据库身份，在业务停写时完成一次新的检查，释放临时维护容器，再启动原版本、开放入口、恢复原有定时清理。它不执行数据库备份回灌、不继续发布新版本、不调用付费模型、不构建手机安装包。

这次恢复只有一次启动机会。失败或终端断开后先执行状态命令；不要重复启动、改目录名或删除日志。所有原始失败记录保留。

本包有本地验证结果，但生成交付物不表示服务器已执行。PHP 漏洞是否适用属于单独的组件检查，不能用恢复成功代替安全核验。
'''.encode('utf-8')
    return files, manifest


def export(repo, commit, output):
    def reader(revision, path):
        need(re.fullmatch('[a-f0-9]{40}', revision) is not None and path.startswith(HERE))
        p = subprocess.run(['git', 'show', revision + ':' + path], cwd=repo,
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
        need(p.returncode == 0 and 0 < len(p.stdout) <= 512 * 1024)
        return p.stdout
    need(reader(commit, HERE + Path(__file__).name) == Path(__file__).read_bytes())
    files, manifest = assemble(commit, reader)
    output = Path(output).absolute()
    need(not output.exists() and all(not p.is_symlink() for p in (output, *output.parents)))
    output.mkdir(parents=True)
    for name, raw in files.items():
        with (output / name).open('xb') as stream:
            stream.write(raw)
    return manifest


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', type=Path, required=True)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    result = export(args.repo, args.commit, args.output)
    print(json.dumps({'status': 'previous-recovery-package-exported', 'toolCommit': result['toolCommit'],
                      'package': result['files'][FILENAME], 'serverExecuted': False}))
