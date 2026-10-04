"""Archive already executed phase30 evidence. Run only after the source commit.

This script performs no tests, builds, deployment, network or Git mutation.
Its output is documentation and byte-for-byte copies of existing local evidence.
"""

import collections
import hashlib
import json
import pathlib
import re
import shutil
import subprocess


root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).resolve().parent
docs = root / 'docs/optimizations/2026-10-04'
evidence = docs / 'phase30-evidence'
source = 'c27c4d7261ce187402face5dd02214b3aca55192'
baseline = '70b35e514b3e8579a7c5a5de8893d5e84511c2f1'
checkpoint = 'checkpoint/uiux-42-phase30-20261005'
expected_files = {
    'apps/mobile/scripts/mobile-contracts.test.mjs',
    'apps/mobile/scripts/profile-presentation.test.mjs',
    'apps/mobile/src/features/publication/useOwnedContentMutationController.ts',
    'apps/mobile/src/features/publication/useOwnedContentPublications.ts',
    'apps/mobile/tests/owned-publication-lifecycle.test.tsx',
    'apps/mobile/tests/owned-publication-mutation-recovery.test.tsx',
}


def git(*args):
    return subprocess.check_output(['git', *args], cwd=root, text=True, encoding='utf-8').strip()


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(name, value):
    (evidence / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


# All provenance/count/anchor checks precede documentation writes.
assert git('rev-parse', 'HEAD') == source, 'Source HEAD changed; do not archive another revision.'
assert git('rev-parse', 'HEAD^') == baseline
assert git('rev-parse', checkpoint + '^{commit}') == baseline
files = git('diff-tree', '--no-commit-id', '--name-only', '-r', source).splitlines()
assert len(files) == 6 and set(files) == expected_files
assert not git('diff', '--name-only', source, '--', *sorted(expected_files)), 'Uncommitted source changes.'
assert not evidence.exists(), 'Refuse to overwrite an existing archive.'
assert not (docs / 'implementation-phase30.md').exists()

final_names = [
    'mobile-contracts-final', 'mobile-lifecycle-final', 'content-units',
    'root-types-final', 'mobile-types-final', 'mobile-guardrails-final',
    'staging-binding', 'architecture', 'full-lint-final',
]
executions = {}
for name in final_names:
    metadata = read(stage / (name + '.json'))
    assert metadata['kind'] == 'execution_metadata' and metadata['exitCode'] == 0, name
    raw = stage / metadata['rawLog']
    assert raw.is_file() and raw.stat().st_size == metadata['rawBytes'], name
    assert digest(raw) == metadata['sha256'].lower(), name
    executions[name] = metadata

node_log = (stage / 'mobile-contracts-final.txt').read_text(encoding='utf-8-sig')
assert re.search(r'\btests 940\b', node_log) and re.search(r'\bpass 940\b', node_log)
assert re.search(r'\bfail 0\b', node_log)
assert 'Tests  158 passed (158)' in (stage / 'mobile-lifecycle-final.txt').read_text(encoding='utf-8-sig')
assert 'Tests  13 passed (13)' in (stage / 'content-units.txt').read_text(encoding='utf-8-sig')
focused = read(stage / 'owned-publication-verification.json')
assert focused['summary']['newUniqueTests'] == 50
assert focused['summary']['listTests'] == 20 and focused['summary']['mutationTests'] == 30
for name in ['owned-publication-final-50.log', 'owned-publication-types-pagination-final.log', 'owned-publication-lint-pagination-final.log']:
    run = next(item for item in focused['runs'] if item['rawLog'] == name)
    assert run['exitCode'] == 0, name
for item in focused['hashes']:
    path = root / item['file'] if item['file'] in expected_files else stage / item['file']
    assert path.stat().st_size == item['bytes'] and digest(path) == item['sha256'].lower(), item['file']

current = read(stage / 'lint-results-final.json')
previous = read(docs / 'phase29-evidence/lint-results.json')
assert (current['files'], current['errors'], current['warnings']) == (2254, 0, 101)
assert (previous['files'], previous['errors'], previous['warnings']) == (2252, 0, 102)
key = lambda item: (item['file'], item['ruleId'], item['severity'], item['message'])
before = collections.Counter(map(key, previous['diagnostics']))
after = collections.Counter(map(key, current['diagnostics']))
added, removed = after - before, before - after
assert not added and sum(removed.values()) == 1
removed_key = next(iter(removed))
assert removed_key[:3] == ('apps/mobile/src/features/publication/useOwnedContentPublications.ts', 'react-hooks/set-state-in-effect', 1)

plan_path = docs / 'full-app-optimization-plan.md'
plan = plan_path.read_text(encoding='utf-8')
heading = '第二十九批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading) == 1
next_start = '2. 第二十八批支付原编号恢复、第二十九批照片已完成审核恢复'
assert plan.count(next_start) == 1
assert plan.count('最新全量lint为2,252文件、0错误／102警告') == 1
night_path = docs / 'overnight-2026-10-05.md'
night = night_path.read_text(encoding='utf-8')
marker = '\n\n后续顺序：'
assert night.count(marker) == 1 and '| 30 |' not in night
old_next = '后续顺序：发布原操作与列表恢复 → 完整图片解码接线及计划中其他有条件的任务。'
assert night.count(old_next) == 1

evidence.mkdir()
copied = []
# Include every raw/metadata file, including failed and superseded executions.
for path in sorted(stage.rglob('*')):
    if path.is_file() and path.suffix in {'.json', '.log', '.txt'}:
        relative = path.relative_to(stage)
        destination = evidence / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, destination)
        assert digest(path) == digest(destination)
        copied.append(relative.as_posix())
for name in ['run-check.py', 'prepare-runner.py', 'archive-phase30.py', 'staged-mobile.config.ts', 'proposed-scope.md']:
    path = stage / name
    assert path.is_file(), name
    destination_name = name + '.evidence' if name.endswith('.ts') else name
    shutil.copyfile(path, evidence / destination_name)
    copied.append(destination_name)
(evidence / '.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n', encoding='utf-8')
write('archive-provenance.json', {
    'kind': 'archive_of_existing_execution_evidence', 'sourceCommit': source,
    'stage': str(stage), 'copiedFiles': copied,
    'note': 'No tests are run by this script. All earlier failures and superseded final-named logs are retained. proposed-scope.md is historical planning, not the final scope.',
})
write('lint-comparison.json', {
    'baseline': 'phase29-evidence/lint-results.json', 'current': 'lint-results-final.json',
    'comparison': 'file/rule/severity/message, line ignored',
    'baselineFiles': 2252, 'currentFiles': 2254, 'errors': 0, 'warnings': 101,
    'added': [], 'removed': [dict(zip(['file', 'ruleId', 'severity', 'message'], removed_key))],
    'note': 'One existing hook set-state-in-effect warning removed; no configuration/rule relaxation and no new warnings.',
})
write('change-scope.json', {
    'sourceCommit': source, 'baselineCommit': baseline, 'checkpoint': checkpoint,
    'files': [{'path': path, 'workingTreeSha256': digest(root / path), 'gitBlob': git('rev-parse', source + ':' + path)} for path in files],
    'unchanged': ['APP components/JSX/styles/layout/presentation', 'public feed production hook', 'shared authority helper/decoder', 'server production/schema', 'dependencies/native SDKs/configuration'],
    'notPerformed': ['build', 'OTA', 'deployment', 'real publication or private-media copy', 'real provider/payment/refund', 'PostgreSQL run', 'real-device acceptance', 'automation/reminder'],
})
write('validation-results.json', {
    'sourceCommit': source, 'baselineCommit': baseline, 'uniquePassingTests': 1111,
    'newTestsIncluded': 50, 'newTestBreakdown': {'publicationList': 20, 'publicationMutation': 30},
    'breakdown': [
        {'suite': 'mobile Node source/contracts aggregate', 'passed': 940, 'rawLog': 'mobile-contracts-final.txt'},
        {'suite': 'mobile lifecycle integration', 'files': 7, 'passed': 158, 'newIncluded': 50, 'rawLog': 'mobile-lifecycle-final.txt'},
        {'suite': 'owned-content repository/authority/continuity units', 'files': 4, 'passed': 13, 'rawLog': 'content-units.txt'},
    ],
    'deduplication': '940 + 158 + 13 = 1111. Focused 50, earlier repeated runs and seven source-contract registrations (six distinct titles) are subsets, not additions. Counts are not added across phases.',
    'baseline': {'passed': 2, 'failed': 15, 'rawLog': 'owned-publication-baseline-protocol-corrected.log', 'provenance': 'owned-publication-baseline-verification.json', 'note': 'Only the corrected 17-case baseline is the principal original-behavior reproduction. Early runner/protocol-fixture failures are separately retained; later expanded cases were not all run red.'},
    'implementationRegression': {'failed': 1, 'skipped': 19, 'rawLog': 'owned-publication-memory-pagination-red.log', 'note': 'New in-memory protection incorrectly broadened a 20-item server page to 40. Fixed by limiting old memory to returned IDs and keeping only current-first-GET additions; original duplicate/cursor guard unchanged.'},
    'types': {'root': 'root-types-final.json', 'mobile': 'mobile-types-final.json', 'newTestsStrictNoUnchecked': 'owned-publication-verification.json', 'allPassed': True},
    'lint': {'files': 2254, 'errors': 0, 'warnings': 101, 'addedWarnings': 0, 'removedExistingWarnings': 1, 'targetErrors': 0, 'targetWarnings': 0},
    'guards': {'mobile': 'passed with two existing size warnings', 'stagingBinding': 'passed', 'serverArchitecture': 'passed'},
    'executions': {name: name + '.json' for name in executions},
    'review': {'reviewers': ['root', 'aftersales_contract_audit', 'aftersales_lifecycle_review'], 'result': 'No remaining blocker in final two hooks; independent reviewer confirmed final pagination repair. Reviewer read-only checks are not test executions.'},
    'retainedFailures': [
        'Initial React linked-runner/protocol-fixture failures are not claimed as valid behavior red evidence.',
        'Intermediate lint immutability/test-hook naming/render-global assignment and strict test narrowing errors are retained and fixed without suppression.',
        'The first 940-contract run had 937 passes and three stale source-form assertions. git-show baseline evidence proves these already disagreed with unchanged UI/feed source; equivalent semantic guards replaced them, without changing UI.',
    ],
    'limitations': focused['limitations'][:-1],
})

report = f'''# IDO 4.2：第三十批——发布操作不丢原编号，旧请求不改新列表

实施日期：2026-10-05。按夜间连续优化计划推进；本批仅修改两个非可视发布 hook、两份新增测试和两份既有源码契约脚本。

## 用大白话说，本轮做了什么

1. **断网后继续核对原来那次发布或撤回。** 结果不明时保留原编号和原内容，不能被另一个操作或清空动作覆盖。已有核对通过的回执后，只查询结果，不再重发写入；回到前台也不会自动发布。
2. **换账号、离开页面后，旧按钮和旧回包不再借用新页面。** 请求必须属于当次已生效的账号和页面；旧读取、错误和收尾不能覆盖新状态或松开新操作的锁。
3. **列表刷新不会把刚核对的结果改旧，也不会挤乱分页。** 首次读取期间的新有效写入可以合并；以前记住的对象只保护服务本页返回对象的版本，不凭记忆扩张第一页。读取失败仍显示真实读取错误。

APP 组件、JSX、布局、样式、依赖、原生 SDK、配置、共享解码／权威校验及服务端均未改。没有构建安装包、OTA、部署、真实发布、生成、支付退款或外部调用，没有新建定时任务。

## 实现与保留边界

两个 hook 使用局部账号 owner、提交后生效且不可复活的生命周期及原 typed client／请求门禁，不新增全局状态系统。原操作的编号与内容捕获后保持不变；收到严格匹配原操作的回执后，重试只读权威状态。曾经结果不明时，后来的 403／409 不能单凭错误解除原编号。只有已经保留有效原回执，且同一次真实 GET 核对到合法推进的同对象权威状态，才接受最新状态并释放待决操作，同时保留已刷新／失败反馈。

列表仍遵守原游标连续性、跨页重复拒绝和 100 项上限。同版本审核／申诉／moderation 推进还要核对不可变字段及后续时间；同时间矛盾不放行。已有缓存只覆盖本页同 ID 的版本；只有本次首屏 GET 在途接纳的新权威对象可以补入该次结果。首次读取与写入交叠是两 hook 的组合契约，实际页面通常在列表 ready 后展示发布编辑器，本批没有新增 loading 状态的 UI 入口。

**这些恢复信息仍在内存中。** 本批不提供进程结束或完全新 hook 实例后的持久恢复，也不完成 F09 的私有 AI 作品转公开发布桥。服务端原幂等重放仍可能返回后来变化的作品，而非原时点不可变回执；原回执丢失且版本已推进时，客户端不会猜造原证明。服务端日期转换还可能丢失毫秒，导致同版本秒内推进难以区分；本批保留严格矛盾拒绝，原回执持久化与时间精度另批修复。

## 验证与证据

活动树 `C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；基线 `{baseline}`；检查点 `{checkpoint}`；源码 `{source}`，精确 6 个文件。

- **1,111 项独立相关测试通过**：940 项移动 Node 契约、7 份移动生命周期文件 158 项、4 份 repository／权威／连续性单元文件 13 项。新增 50 项（列表 20、操作 30）已包含在 158 内；定向重跑不叠加，不跨批累加。
- 正确协议夹具的原行为基线 **15 红／2 绿**。后续独立复核另发现本批实现的分页回归，40 次合成撤回后刷新第一页错误出现 40 项；独立用例先 **1 红**，修复后 50 项全绿。扩展测试不冒充全部先跑红。
- 第一次完整 Node 契约为 937 绿／3 红，均为既有源码形态断言与基线 UI／feed 不一致。保留 git-show 对照证据，更新等价账号门禁、仅公开分享和生命周期权威版本断言；没有为迎合测试修改 UI 或 feed。
- 根与移动完整类型、新增测试独立 strict／noUnchecked、移动守卫、staging binding 和服务架构检查通过。最终全量 lint **2,254 文件、0 错误／101 警告**；相对第二十九批仅移除发布列表 hook 原有一条 set-state-in-effect 警告，没有新增警告或关闭规则。6 个目标文件 lint 为 0／0。移动守卫保留两条既有尺寸警告。
- 早期 runner／协议夹具问题、中间类型／lint 失败、修复过程及旧名含 final 的失败日志全部保留，最终证据明确指定；所有本批新增用例使用真实 typed client／repository／解码／门禁和本地合成传输，不连接实际业务。StrictMode 证据结合已有效 owner 的 Suspense 隐藏恢复和账号变化，不夸称第一轮 effect 已就绪回调。

独立审查已确认最终分页修复，无剩余阻断。证据见 [phase30-evidence/validation-results.json](phase30-evidence/validation-results.json)，逐文件 SHA-256 清单随附。所有结论是本地代码验证，不代表线上服务生效或手机验收。回退先审查 `git revert {source}`，不自动改变外部业务状态。

## 下一步

把现有 Python 完整图片解码接入照片链路，拒绝只有合法文件头、实际已损坏的图片。之后独立补公开作品原回执与服务端时间精度；私有作品转公开发布、匹配服务与真机验收继续分开关单。APP 布局及安装包批准边界保留。
'''

phase_paragraph = f'第三十批 F08/F09 已补现有公开发布操作的原编号／原内容保留、有效回执后只读恢复，以及列表旧生命周期与分页保护。见[第三十批实施记录](implementation-phase30.md)，源码 `{source}`。1,111 项独立相关测试通过，包含新增 50 项；类型与门禁通过，lint 2,254 文件、0 错误／101 警告，仅移除该 hook 原有一条警告。仍为内存恢复；不可变服务端原回执、时间精度和私有 AI→公开发布桥分别待补。未改 APP UI、未构建／部署／真实发布。'
plan = plan.replace(heading, phase_paragraph + '\n\n第三十批后的继续顺序（每批均用大白话解释结果和下一步）：')
start = plan.index(next_start)
end = plan.index('\n3. 媒体基础后', start)
plan = plan[:start] + '2. 第二十八批支付原编号恢复、第二十九批照片已完成审核恢复、第三十批现有公开发布操作与列表恢复已完成本地代码项。下一批把现有 Python 完整图片解码接到照片流程，没有合法解码结果不放行；随后独立补公开作品不可变原回执与时间精度。F09 私有 AI→公开发布桥仍未完成。原生准入、匹配服务／手机及真实支付退款仍未关单；未知退款继续原 recheck，不续用过期例外。' + plan[end:]
plan = plan.replace('最新全量lint为2,252文件、0错误／102警告', '最新全量lint为2,254文件、0错误／101警告')
night = night.replace(marker, f'\n| 30 | 发布结果不明时保留原编号，已有回执只查询；旧账号请求不改新列表，刷新与分页不互相覆盖 | 1,111 项（含新增 50）；类型／架构通过；0 lint 错误、101 警告 | `{source}`，[记录](implementation-phase30.md) |' + marker)
night = night.replace(old_next, '后续顺序：完整图片解码接线 → 公开作品不可变原回执与服务端时间精度 → 计划中其他有条件的任务。本批发布恢复仍在内存中，不完成私有 AI 作品转公开发布桥。')
(docs / 'implementation-phase30.md').write_text(report, encoding='utf-8')
plan_path.write_text(plan, encoding='utf-8')
night_path.write_text(night, encoding='utf-8')
manifest = [digest(path) + '  ' + path.relative_to(evidence).as_posix() for path in sorted(evidence.rglob('*')) if path.is_file() and path.name != 'SHA256SUMS.txt']
(evidence / 'SHA256SUMS.txt').write_text('\n'.join(manifest) + '\n', encoding='utf-8')
print(json.dumps({'source': source, 'parent': baseline, 'sourceFiles': len(files), 'tests': 1111, 'newTests': 50, 'evidenceFiles': len(manifest) + 1, 'lintAdded': 0, 'lintRemoved': 1}, ensure_ascii=False))
