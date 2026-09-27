# 2026-09-27 诊断多行 JSON 修复与商标触发词证据

基线 `45fa66d330b11cd937d7e8c83d2472a09a279dd5`；检查点 `checkpoint/native-diagnostic-v3-before-20260927-45fa66d33`。

## 用户回传

用户截图 `codex-clipboard-0fd2d75a-6457-43f6-8fb5-04fbb3a66f56.png` 表明 v2 成功读取审核重建，三项耗时均为 `OUTPUT_INVALID`，汇总 `partial`。已结束，不需要等待或重跑上线。

同一测试的输出：

- `turn_ref=be5f59a484f0`，`created_at=2026-09-27T01:40:47.712118Z`。
- `userDecision=allow`，`compiledDecision=review`，`ruleIds=[safe-101]`。
- 触发字段 `$.creative_agent.creative.text`，247 字符，5 句。
- 触发词只有 `商标`；`explicitOriginal=true`，几何词为 `山峰`、`圆形`，`hasPrevious=false`。
- 字段独立审核亦为 `review`。尚未取得该词所处短句，不能假定它是正向要求或负向排除，也不能直接扩大审核放行范围。

## 已复现并修复的诊断错误

PostgreSQL `json_agg(record)` 在多条记录之间包含真实换行。旧 `evidence_lines()` 按物理行执行 `json.loads`，导致合法的完整文档被切断。此前空数组 SQL 验证未覆盖此情况。这是诊断实现缺陷，三条错误不能作为三项业务任务失败的证据。

v3 将单次 SQL 的完整 stdout 作为一个 JSON 文档解析，并核对 `kind`、记录类型和行数上限；Node 输出仍按其 JSON Lines 格式解析。空结果、单条、多条、空白与换行均受支持。截断 JSON、额外尾部文档、错误类型和超限结果仍报错，不伪造成功。

## 审核取证补充

新脚本只对上述测试的散列关联标识、已回传输入指纹和 `creative.text` 字段同时匹配时，输出“商标”前后至多 40 字符，各最多两处。其他请求不输出上下文。邮箱、网址、UUID 和长标识脱敏；截断会明确标记。由此核对否定语境，而不是直接输出整个设计说明。

审核政策与实际任务处理代码未修改。诊断保持固定历史时间窗、只读事务、查询超时、记录上限；不提交模型请求、不操作积分、不重启服务、不创建安装包。

## 验证

- Python 回归 8 项通过，增加多行聚合、空/单/多条、尾部异常和超限文档测试。
- 嵌入式短句提取函数 2 项测试通过，核对仅目标测试、仅指定字段、长度/条数与脱敏。
- 合成会话重建通过，非目标会话不输出短句。
- 本机隔离 PostgreSQL 16，应用实际 App/设计会话迁移和模型调用日志迁移；三项原始 SQL 语法与类型检查通过。
- 通过真实 PostgreSQL `json_agg(record)` 生成三种分类各两条合成记录，均重现 v2 的解析失败，v3 均保留两条完整记录及数值。缺表错误码测试保留。临时数据库容器已清理。
- `git diff --check` 通过。未获得新的线上时长，不将本机测试当成线上验收。

## 使用

上传文件 `ops/display-repair/native-followup-diagnostic-v3.py` 至 `/home/ecs-user/`，执行：

```bash
sudo python3 -I -B /home/ecs-user/native-followup-diagnostic-v3.py
```

文件 SHA-256：`a06a453fe2760214d78a85afd1534399784f2e66cf0e422e143dfd3d565f5abe`。

保留 v1/v2 文件作为交付记录，不需要重跑。继续等待实际字段语境与时长证据，不重复执行上线或出图。源码恢复使用对本轮提交的经审查 revert；本轮无远端业务状态变更。
