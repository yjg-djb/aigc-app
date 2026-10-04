"""Archive existing phase31 evidence after its source commit; no checks or deployment."""
import collections
import hashlib
import json
import pathlib
import shutil
import subprocess

root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
docs = root / 'docs/optimizations/2026-10-04'
evidence = docs / 'phase31-evidence'
baseline = '81053606fdd6afa235b39059cf93d0fec34c7bfc'
def git(*args): return subprocess.check_output(['git', *args], cwd=root, text=True, encoding='utf-8').strip()
def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name, value): (evidence / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
source = git('rev-parse', 'HEAD')
assert git('rev-parse', 'HEAD^') == baseline
assert git('rev-parse', 'checkpoint/uiux-42-phase31-20261005^{commit}') == baseline
files = git('diff-tree', '--no-commit-id', '--name-only', '-r', source).splitlines()
assert len(files) == 18 and not any(p.startswith('apps/mobile/') for p in files)
assert not git('diff', '--name-only', source, '--', *files)
assert not evidence.exists()
for name in ['root-types-final', 'full-lint', 'architecture', 'mobile-guardrails', 'staging-binding']:
    meta = read(stage / (name + '.json'))
    assert meta['exitCode'] == 0 and sha(stage / meta['rawLog']) == meta['sha256']
for name in ['node-units-first', 'node-strict-final', 'node-lint-final',
             'person-photo-review-recovery-postgres.test-final', 'agent-safety-review-postgres.test-final',
             'agent-company-assets-postgres.test-final', 'try-on-work-order-postgres.test-final',
             'designer-purchase-source-postgres.test-final']:
    assert read(stage / (name + '.json'))['exitCode'] == 0, name
assert '408 passed' in (stage / 'node-units-first.log').read_text(encoding='utf-8')
assert '70 passed' in (stage / 'python-actual-final-tests.log').read_text(encoding='utf-8')
for name in ['node-image-validation-verification.json', 'python-actual-verification.json']:
    assert (stage / name).is_file()
http = read(stage / 'image-validation-http-handshake.json')
assert http['passed'] is True and len(http['results']) == 8 and all(r['passed'] for r in http['results'])
current = read(stage / 'lint-results.json')
previous = read(docs / 'phase30-evidence/lint-results-final.json')
key = lambda item: (item['file'], item['ruleId'], item['severity'], item['message'])
assert collections.Counter(map(key, current['diagnostics'])) == collections.Counter(map(key, previous['diagnostics']))
assert (current['files'], current['errors'], current['warnings']) == (2260, 0, 101)
plan_path, night_path = docs / 'full-app-optimization-plan.md', docs / 'overnight-2026-10-05.md'
plan, night = plan_path.read_text(encoding='utf-8'), night_path.read_text(encoding='utf-8')
heading = '第三十批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading) == 1 and '\n\n后续顺序：' in night and '| 31 |' not in night
evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json', '.txt', '.log', '.py', '.mjs', '.md', '.mts'}:
        name = path.name + '.evidence' if path.suffix in {'.mts', '.mjs'} else path.name
        shutil.copyfile(path, evidence / name)
fixtures = stage / 'image-validation-http-fixtures'
if fixtures.exists():
    (evidence / fixtures.name).mkdir()
    for path in fixtures.iterdir():
        assert path.is_file() and path.stat().st_size < 100_000
        shutil.copyfile(path, evidence / fixtures.name / path.name)
(evidence / '.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n', encoding='utf-8')
write('change-scope.json', {'sourceCommit': source, 'baselineCommit': baseline, 'checkpoint': 'checkpoint/uiux-42-phase31-20261005',
    'files': [{'path': p, 'sha256': sha(root / p), 'gitBlob': git('rev-parse', source + ':' + p)} for p in files],
    'unchanged': ['consumer APP UI and all mobile production', 'native SDK/dependency/config', 'schema', 'existing pure Pillow decoder'],
    'notPerformed': ['binary build', 'OTA', 'deployment', 'live moderation/generation', 'live payment/refund', 'real-device acceptance', 'automation/reminder']})
write('lint-comparison.json', {'baseline': 'phase30-evidence/lint-results-final.json', 'files': 2260, 'errors': 0, 'warnings': 101, 'added': [], 'removed': [],
    'note': 'Full run plus final 13-file target lint; the only intervening TypeScript change adds explicit types to a test fixture, with no runtime behavior change.'})
write('validation-results.json', {'sourceCommit': source, 'uniquePassingChecks': 794, 'newChecksIncluded': 119,
    'breakdown': [{'suite': 'Node unit', 'files': 18, 'passed': 408, 'newIncluded': 67, 'log': 'node-units-first.log'},
                  {'suite': 'Python actual ASGI/owner and existing Pillow decoder', 'passed': 70, 'newIncluded': 44, 'log': 'python-actual-final-tests.log'},
                  {'suite': 'existing isolated PostgreSQL integration', 'files': 5, 'passed': 308, 'parts': [24, 9, 24, 10, 241]},
                  {'suite': 'actual Node-to-Python loopback HTTP assertions', 'passed': 8, 'newIncluded': 8, 'log': 'image-validation-http-handshake.log'}],
    'deduplication': '408 + 70 + 308 + 8 = 794. The 8 loopback assertions are separately scripted integration checks, not pytest/Vitest cases. Staged/focused/earlier repeated runs are not added. Counts are not added across phases.',
    'baseline': '14 selected old Node service/resources behavior failures; additional later cases were not all run red. No missing-module failures counted.',
    'types': {'root': 'passed final', 'newNodeTestsStrictNoUnchecked': 'passed', 'pythonMypy': '5 files passed'},
    'lint': {'eslintFiles': 2260, 'eslintErrors': 0, 'existingWarnings': 101, 'newWarnings': 0, 'targetErrors': 0, 'pythonRuff': '5 files passed'},
    'guards': {'mobile': 'passed with two existing size warnings', 'stagingBinding': 'passed', 'serverArchitecture': '527 modules passed'},
    'review': 'Root reviewed actual service/adapter/HTTP helper/Python owner-route-lifespan; Python and Node reviewers independently cross-checked protocol and source gates. No remaining blocker.',
    'retainedFailures': ['Old Node baseline Vitest red outputs saved before a Windows GBK console-tail encoding error; metadata retains actual test exit.',
                         'Three missing fixture parameter types failed initial root and standalone checks; fixed with explicit types, not any or disabled checks.',
                         'Actual Python import classification differed from staging; four Ruff import group findings repaired and rechecked. Earlier staging failures retained.'],
    'limitations': ['Local synthetic identity/storage/reviewer and isolated PostgreSQL; no live provider or device acceptance.',
                    'Loopback proves actual Node adapter/Python protocol and decoder lifecycle; it is not a real-device photo flow.',
                    'Decoder concurrency is per Python worker, and HTTP timeout cannot kill a native decoder thread. Permit is held until actual completion.',
                    'Existing already-available historical photos are not automatically redecoded.',
                    'Publishing before the first approved-object PUT and review_unknown are separate recovery limits.',
                    'Native gallery admission, signed direct upload, voice, video and payment real-device acceptance remain open.']})
report = f'''# IDO 4.2：第三十一批——照片先完整解码，再进入保存和审核

实施日期：2026-10-05。仅服务端、测试和本地验证；源码 `{source}`。

## 用大白话说，本轮做了什么

1. **图片看起来像 PNG／JPEG／WebP 还不够。** 后台现在实际解码，核对原文件摘要、大小、格式、单帧与像素上限，拦住文件头正确但内容损坏的图片。
2. **检查失败不冒充上传成功。** 检查服务超时、缺失、忙或凭证错误时明确失败，不退回旧的仅看文件头方式；解码成功后还会重查账号、原照片及可上传状态。
3. **取消和超时不会把后台拖满。** 每个 Python worker 最多同时保留两份读取／解码任务，没有无限排队；客户端取消后，仍在解码的任务直到真正结束才释放名额。服务关闭拒绝新任务并等待已开始的解码退出。

消费者 APP 的组件、JSX、样式、布局和全部移动生产文件均未改；未新增依赖、原生 SDK、配置或数据库 schema。没有构建安装包、OTA、部署、真实审核／生成或支付退款，没有提醒或自动化。

## 具体接线及生效前置

新增受现有服务凭证保护的 Python 二进制接口 `POST /api/v1/media/image-validation`，复用项目已有 Pillow verify／load，不重新编码图片。限定 7,000,000 字节、16,777,216 像素、单帧、原 SHA-256；正文和解码等待各有 10 秒上限。令牌未配置也不会因为开发模式而免认证。

Node typed adapter 通过现有 Creative Agent transport 发原字节，逐字段核对七项回执，精确的内容拒绝才报图片损坏。二进制分支保留原 JSON 调用行为，仍有超时、取消、禁止重定向及有限响应读取。照片服务在隔离区上传、首次审核申请、原允许审核恢复和已写对象的发布恢复四处加入解码检查；原来源绑定、账号／撤销／过期及数据库 CAS 继续约束结果。资源检查用现有合法 2×2 PNG 走同一接口，不调用内容审核商。

**未来部署应先更新 Python，再更新启用该能力的 Node 服务。** 新 Node 的启动资源检查发现缺少此接口会失败，不会悄悄放行。此处只记录配套顺序，本轮未操作服务器，也不能据此认为线上已经生效。无需新环境变量或把服务凭证交给 APP。

线程限制是每 worker 的限制，不是整个集群统一限额；超时不能强杀 Pillow 的本地解码线程。历史已经 available 的图片不会逐次读取时重新解码。已进入 publishing 但从未发出首次对象写入、以及 review_unknown 的其他恢复断点仍保留。原生相册、签名直传、语音、视频和主包支付准入没有因此完成。

## 验证及回退

活动树 `C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；基线 `{baseline}`；检查点 `checkpoint/uiux-42-phase31-20261005`。源码精确 18 文件（9 生产、9 测试／夹具），不含构建输出。

- **794 项独立本地验证通过**：18 份 Node 单元 408 项、Python 70 项、5 套隔离 PG 回归 308 项，以及 8 项实际 Node→Python 本地 HTTP 检查。新增 119 项包含在内：Node 67、Python 44、独立通信检查 8；重复验证和跨批数量不累加。
- 原 Node 服务／资源检查的 14 个选定行为用例先真实失败；扩展用例不冒充全部先跑红。旧安全审核测试 PNG 实际有 CRC 错误，本轮替换为仓库已存在的合法 73 字节 PNG，并保留所有原审核／存储断言。
- 真正的本地 HTTP 检查使用实际 adapter、Uvicorn、api_router、owner 和 Pillow：三种格式、精确 2×2 预检、损坏 422、错令牌拒绝、客户端断开仍占用真实解码名额、关闭期间拒新并排空；进程正常退出、active=0、端口关闭。客户端取消与服务端观察到的 499 分别记录，不宣称客户端收到已断连接的响应。
- PG 回归分别为照片恢复 24、安全审核 9、公司素材 24、工作单 10、创作购买来源 241。合成账号、隔离库和原容器清理记录随附；未调用实际审核提供者或个人图片。
- 根完整类型、新 Node 测试 strict／noUnchecked、Python 5 文件 strict mypy／Ruff、移动守卫、绑定及 527 模块架构检查通过。全量 lint 2,260 文件、0 错误／101 既有警告，无新增警告。初次夹具参数类型与 Python 导入排序失败修复后通过，所有原始日志保留。

证据见 [phase31-evidence/validation-results.json](phase31-evidence/validation-results.json)，原始日志、命令及逐文件 SHA-256 随附。本地接口验证不等同于手机相册、真实服务或发布包验收。回退先审查 `git revert {source}`；Python 可独立保留内部校验接口，Node 回退会恢复旧解码前置行为，须按部署目标复核，不能以回退作为上线绕过检查的方案。

## 下一步

补作品原回执：保存“当时那次操作”的结果，后续发布、撤回和审核不会把它覆盖；当前作品状态仍另行读取。数据库变更只做本地实现和隔离测试，不自动安装到服务器。随后继续计划中有条件的恢复与媒体任务，APP 布局和安装包限制继续保留。
'''
(docs / 'implementation-phase31.md').write_text(report, encoding='utf-8')
paragraph = f'第三十一批 F12 已把现有 Python 完整图片解码接入本人照片四处准入，并以真实本地 Node→Python HTTP 验证格式、损坏、认证、取消与资源排空。见[第三十一批实施记录](implementation-phase31.md)，源码 `{source}`。794 项独立本地验证（含 8 项通信检查）通过，新增 119 项已包含；类型与门禁通过，lint 2,260 文件、0 错误／101 既有警告。部署需先配套 Python 再 Node；本批未部署、未构建、未改 APP UI／SDK，历史 available 图片、原生相册和其他恢复断点仍保留。'
plan = plan.replace(heading, paragraph + '\n\n第三十一批后的继续顺序（每批均用大白话解释结果和下一步）：')
start = plan.index('2. 第二十八批支付原编号恢复')
end = plan.index('\n3. 媒体基础后', start)
plan = plan[:start] + '2. 第二十八至三十一批已完成本地支付原编号、照片审核恢复、公开发布操作与列表恢复、完整图片解码接线。下一批补公开作品不可变原回执与原请求缺省字段的同事务重放，另窄修日期丢失毫秒；不放宽手机权威校验。F09 私有 AI→公开发布桥仍未完成。原生准入、匹配服务／手机及真实支付退款仍未关单；未知退款继续原 recheck，不续用过期例外。' + plan[end:]
plan = plan.replace('最新全量lint为2,254文件', '最新全量lint为2,260文件')
plan_path.write_text(plan, encoding='utf-8')
night = night.replace('\n\n后续顺序：', f'\n| 31 | 照片实际完整解码后才放行，损坏、超时和取消有明确结果 | 794 项（含 8 项真实本地通信检查）；类型／架构通过；0 lint 错误、101 既有警告 | `{source}`，[记录](implementation-phase31.md) |\n\n后续顺序：')
night = night.replace('后续顺序：完整图片解码接线 → 公开作品不可变原回执与服务端时间精度', '后续顺序：公开作品不可变原回执与服务端时间精度')
night_path.write_text(night, encoding='utf-8')
manifest = [sha(p) + '  ' + p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name != 'SHA256SUMS.txt']
(evidence / 'SHA256SUMS.txt').write_text('\n'.join(manifest) + '\n', encoding='utf-8')
print(json.dumps({'source': source, 'uniqueChecks': 794, 'newChecks': 119, 'evidenceFiles': len(manifest) + 1}))
