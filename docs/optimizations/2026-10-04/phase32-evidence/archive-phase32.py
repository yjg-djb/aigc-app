"""Archive completed local verification after the separate source commit."""
import collections
import hashlib
import json
import pathlib
import shutil
import subprocess

root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
docs = root / 'docs/optimizations/2026-10-04'
evidence = docs / 'phase32-evidence'
baseline = 'dbe7b318369894035b4783a317ddf9698a9e3e58'
def git(*args): return subprocess.check_output(['git', *args], cwd=root, text=True, encoding='utf-8').strip()
def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name, value): (evidence / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
source = git('rev-parse', 'HEAD')
assert git('rev-parse', 'HEAD^') == baseline
assert git('rev-parse', 'checkpoint/uiux-42-phase32-20261005^{commit}') == baseline
files = git('diff-tree', '--no-commit-id', '--name-only', '-r', source).splitlines()
assert len(files) == 13 and len([p for p in files if p.startswith('server/')]) == 4
assert not any(p.startswith('apps/mobile/') for p in files)
assert not git('diff', '--name-only', source, '--', *files)
for item in read(stage/'baseline-provenance.json')['source']:
    assert git('rev-parse',baseline+':'+item['path']) == item['gitBlob']
assert not evidence.exists()
for name in ['root-types', 'mobile-types', 'full-lint', 'architecture', 'mobile-guardrails', 'staging-binding',
             'root-unit-final', 'content-units', 'mobile-contracts', 'mobile-lifecycle', 'root-test-types-complete']:
    meta = read(stage / (name + '.json'))
    assert meta['exitCode'] == 0 and sha(stage / meta['rawLog']) == meta['sha256'], name
for name, count in [('root-unit-final',66), ('content-units',23), ('mobile-lifecycle',75)]:
    assert f'{count} passed' in (stage / (name + '.txt')).read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts.txt').read_text(encoding='utf-8')
assert read(stage/'content-mutation-receipt-verification.json')['passedCounts']['total'] == 159
assert read(stage/'source-lint-complete.json')['errors'] == 0
assert read(stage/'source-lint-complete.json')['warnings'] == 0
hashes = read(stage/'final-source-hashes.json')
assert set(files) == set(hashes)
assert all(sha(root/name) == value for name,value in hashes.items())
current, previous = read(stage/'lint-results.json'), read(docs/'phase31-evidence/lint-results.json')
key = lambda item: (item['file'], item['ruleId'], item['severity'], item['message'])
assert collections.Counter(map(key,current['diagnostics'])) == collections.Counter(map(key,previous['diagnostics']))
assert (current['files'], current['errors'], current['warnings']) == (2264,0,101)
evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        name = path.name + '.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name
        shutil.copyfile(path, evidence/name)
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json', {'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase32-20261005',
    'files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'schema':'Explicit independently versioned content_mutation_receipts overlay; historical migrations unchanged, no startup/request installation.',
    'notPerformed':['consumer UI changes','mobile production changes','native SDK/config/dependency changes','build','OTA','deployment','live generation/publication/payment/refund','automation/reminder']})
write('lint-comparison.json',{'baseline':'phase31-evidence/lint-results.json','files':2264,'errors':0,'warnings':101,'added':[],'removed':[],
    'note':'Full run and final 13-file target lint. Later changes were test fixtures only; final strict checks and relevant PG reruns passed.'})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':1263,'newChecksIncluded':60,
    'breakdown':[{'suite':'Node mobile contracts','passed':940},{'suite':'mobile lifecycle','files':4,'passed':75},
        {'suite':'mobile repository unit','files':6,'passed':23},{'suite':'content and current HTTP unit','files':8,'passed':66,'newIncluded':12},
        {'suite':'isolated PostgreSQL including actual HTTP','files':8,'passed':159,'parts':[48,13,8,8,8,46,4,24],'newIncluded':48}],
    'deduplication':'940 + 75 + 23 + 66 + 159 = 1263. New 60 included. Schema smoke, staged runs, repeated final checks and earlier phases are not added.',
    'baseline':'Three actual PostgreSQL behavior failures and one existing conflict control passed. Provenance captured before phases30/31; the four relevant source blobs were unchanged at this checkpoint.',
    'types':'Root/mobile, new PG and all changed unit/PG fixtures strict/noUnchecked passed; six old integration fixture diagnostics corrected without weakening checks.',
    'guards':'528 server modules; mobile guardrails and staging binding passed. Two existing mobile size warnings remain.',
    'limitations':['Local isolated synthetic PostgreSQL and HTTP, no live or real-device acceptance.',
        'Original receipt relies on a trusted repository serializer for the complete DTO, not a second independent SQL DTO decoder.',
        'Legacy original events without receipts return explicit recovery-unavailable; no mutable-row backfill.',
        'Date fix preserves driver milliseconds, not PostgreSQL microseconds or same-millisecond ordering.',
        'The existing draft API JSON-byte and PostgreSQL pg_column_size limits have different overhead; no historical constraint change.',
        'Explicit overlay installation and deployment pairing still required. No private AI-to-public bridge or restart-persistent mobile recovery.'],
    'retainedFailures':['Two schema syntax smoke failures followed by successful installation/read-only verification/reinstallation.',
        'Initial PG asset fixture lacked id; draft boundary fixture initially confused JSON size with pg_column_size; both corrected with real database evidence.',
        'Four first regression runners changed synthetic username as well as database path; failed before business cases, then corrected and rerun.',
        'Existing service fake adapted to mandatory publishRequest. Existing AI safety fixture proved stale at checkpoint; corrected input and stronger assertions, production policy unchanged.',
        'Expanded standalone checking found six old integration fixture type errors; corrected and relevant PG rerun. All raw evidence retained.']})
report = f'''# IDO 4.2：第三十二批——作品操作保留当时的真实回执

实施日期：2026-10-05。源码 `{source}`；消费者 APP 生产文件未改。

## 用大白话说，本轮做了什么

1. 保存、发布或撤回作品后，服务器保留当时那次操作的结果。以后作品状态变化，重试原请求仍返回原结果，当前状态另外读取。
2. 重试保留原内容和原编号。第一次省略的字段在同一笔数据库事务中确定，后来的改名、下架或审核不会把原请求变成另一笔操作。
3. 旧记录缺少完整回执时明确提示无法恢复，不拿现在的作品状态冒充当时结果；账号停用、归属变化和同编号不同内容仍会被拒绝。
4. 修复服务端日期转换丢失毫秒的问题，保留手机已有的严格状态检查。

没有改 APP 布局、组件、样式或任何移动生产文件；没有更改依赖、SDK 或原生配置，也没有构建安装包、OTA、部署或真实发布／交易。没有设置提醒或自动化。

## 实现与生效前置

新增必需的 `publishRequest` 仓储入口捕获不可变原请求；原六参 `publish` 接口保持兼容。原操作锁、当前有效账号、作品归属、首次默认补全及政策检查、写入、原事件和回执在同一事务中核对。回执绑定 actor、action、key、target、request intent、原事件 fingerprint 和完整原事件快照；事件时间规范为 UTC 微秒文本，避免会话时区变化误判。重放不重新套用当前发布政策，但仍检查当前账号和作品归属。

`content_mutation_receipts` 是独立版本 1 扩展。`installContentMutationReceiptSchema` 仅供显式受控安装；请求仅执行 `verifyContentMutationReceiptSchema`，缺失或结构／权限漂移返回 503，历史迁移和启动流程均未修改。当前 service 仍先同步身份资料，因此“写入前验证”指作品、原事件及回执业务写入，不能泛称没有任何 profile 写入。

回执禁止任意更新和直接删除；单独删除原事件不能抹掉幂等证明。仅在原作品或原账号真正删除的级联路径中允许清除，且不把 RLS 隐藏误认成对象已不存在。受信仓储的唯一 serializer 负责完整 DTO；数据库独立核对原事件、核心状态、payload 和精确键集合，不声称能防任意超级用户 DDL 或任意 SQL 攻击者伪造所有 DTO 字段。

未来应在受控环境显式安装并只读核对扩展，再配套部署服务。本轮没有操作线上数据库。旧事件没有完整回执会返回 `CONTENT_MUTATION_RECEIPT_UNAVAILABLE`，不会自动补造或换编号；仍需以只读详情核对现状。日期修复仅保留驱动已有毫秒，不解决同毫秒同版本的审核顺序。手机恢复仍为内存状态，私有 AI 成果转公开发布桥仍未完成。

## 验证及回退

活动树 `C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；基线 `{baseline}`；检查点 `checkpoint/uiux-42-phase32-20261005`。源码 13 文件：4 个服务端实现，9 个测试／夹具。

- **1,263 项独立本地测试通过**：940 项移动契约、75 项移动生命周期、23 项移动仓储单元、66 项内容／HTTP 单元，以及 159 项真实本机 PostgreSQL／HTTP。新增 60 项已包含（12 个原请求单元、48 个 PG／HTTP），不累加重复运行或前几批数量。
- 原版数据库先复现保存后发布、发布后撤回、撤回后再发布三种错误重放；同键冲突控制项通过。最终覆盖省略默认、同键并发、当前权限、legacy、回滚、原事件篡改、账号／作品级联、RLS 隐藏、时区和毫秒，以及真实 typed client 丢回包→原键重放→另读新版。
- 另 111 项 PG 回归为内容 13、店铺／平台联合 8、平台监管 8、公开主页 8、账号 46、通知 4、身份同步 24。测试仅用合成账号与独立临时库；临时库已删除，原容器恢复停止。
- 根与移动类型检查、相关测试 strict／noUnchecked、528 模块架构和移动守卫通过。全量 lint 2,264 文件、0 错误／101 既有警告，最终 13 文件目标检查 0 错误／0 警告。
- 两轮数据库脚本语法失败、边界夹具和连接 runner 错误均保留。一个既有 AI 审核夹具在 checkpoint 原版同样失败，本轮改为明确触发原审核规则的输入并强化无外部调用断言，未改策略。扩大类型检查发现的 6 项旧 PG 夹具错误也已修正并重跑相关数据库测试。

草稿大小回归精确验证 PostgreSQL `pg_column_size(payload)=65536`；JSON 请求字节和数据库存储开销并不完全相同，不把这次测试写成所有 64 KiB JSON 都可入库。原历史大小约束未改。

证据见 [phase32-evidence/validation-results.json](phase32-evidence/validation-results.json)，包含原始命令、失败与通过日志、源码及 SHA-256 清单。本地通过不等同线上生效或真机验收。

回退代码前先审查 `git revert {source}`。数据库扩展应保留，不能靠删除回执解除冲突；若回退到旧写路径，应暂停相关写入并评估兼容，因为旧代码产生的新事件没有原回执，再升级时会按 legacy 明确拒绝恢复。本轮未执行任何部署或数据库回退。

## 下一步

检查评论、点赞和关注的同类恢复：已经收到操作成功回执、只是后续查询失败时，重试只查询；结果曾经不确定时，后来的拒绝不能丢掉原编号。随后继续草稿初始化期间的输入保护等已有计划内任务，保持 APP 呈现和安装包限制。
'''
(docs/'implementation-phase32.md').write_text(report,encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第三十一批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 32 |' not in night
paragraph=f'第三十二批 F08/F09 已完成作品保存／发布／撤回的不可变原回执、原请求默认值在同一事务重放与日期毫秒窄修。见[第三十二批实施记录](implementation-phase32.md)，源码 `{source}`。1,263 项独立本地测试通过，新增 60 项包含其中；类型与门禁通过，lint 2,264 文件、0 错误／101 既有警告。独立回执扩展只在隔离库安装验证，尚未线上安装；legacy 无回执明确无法恢复，私有 AI→公开桥和手机重启恢复仍未完成。未改 APP UI／SDK，未构建、部署或真实发布。'
plan=plan.replace(heading,paragraph+'\n\n第三十二批后的继续顺序（每批均用大白话解释结果和下一步）：')
start=plan.index('2. 第二十八至三十一批已完成')
end=plan.index('\n3. 媒体基础后',start)
plan=plan[:start]+'2. 第二十八至三十二批已完成本地支付原编号、照片审核恢复、公开发布与列表恢复、完整图片解码和不可变原回执。下一批处理公开评论／点赞／关注的弱网重试，再核对草稿加载期间的输入保护。F09 私有 AI→公开发布桥、进程重启恢复及真实服务／手机验证继续保留；未知退款沿原 recheck，不续用过期支付宝例外。'+plan[end:]
plan=plan.replace('最新全量lint为2,260文件','最新全量lint为2,264文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 32 | 保存、发布和撤回重试保留当时结果，最新作品状态另查，原编号不能被后来改动冲掉 | 1,263 项（含新增 60）；类型／架构通过；0 lint 错误、101 既有警告 | `{source}`，[记录](implementation-phase32.md) |\n\n后续顺序：')
night=night.replace('后续顺序：公开作品不可变原回执与服务端时间精度 → 计划中其他有条件的任务。','后续顺序：公开评论／点赞／关注的弱网恢复 → 草稿加载期间的输入保护 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':1263,'newChecks':60,'evidenceFiles':len(manifest)+1}))
