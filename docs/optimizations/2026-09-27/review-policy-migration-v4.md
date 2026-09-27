# v4 绑定迁移与切换准备（4.1）

2026-09-27。续作目录 `C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`，基线和检查点 `checkpoint/review-policy-migration-before-20260927` 均为 `ff94e6c4144e19c119cc5dbdaf5e15e7c15457ed`。未改较旧主工作区；两处原有未跟踪缓存保留。

## 本次可审查成果

- `ops/review-policy/transition.py`：离线生成 SQL，不连接数据库。输入必须是暂停运营后的实时快照，以及明确的公开模型配置、schema 摘要、操作者、授权记录和唯一事件键。
- 同一事务锁定并核对设置、额度、四条绑定、provision 和 schema；只更新同一 scope 的额度摘要、image/vision 摘要，以及已存在的 provision 清单版本与摘要。审计写入同一事务。旧状态不符、任务未排空、锁超时、审计失败均整体回滚。
- 设置的限额、版本和时间戳保持原值；运营暂停/恢复必须由既有设置接口独立审计。策略迁移使用独立 `ai.policy.transition` 审计，不冒充运营设置修改。
- 不改 invocation 身份、回执、未决记录、已用计数或不可变月度账本；不新建 scope。反向迁移同样读取当前状态，保留切换后新增的使用量和记录。
- `ops/review-policy/switch.py`：可测试的受控切换核心，尚未接入生产 host adapter。授权摘要包含完整 SQL 计划和前后镜像/运行清单摘要/协议版本。关闭受理→排空→停 worker→核对暂停状态→迁移→选择对应运行时→健康和策略核对→开放。异常保持关闭；SQL 响应不明时只核对相同审计摘要及当前状态，不重发。
- `readback.py` / `readback.sql`：固定候选容器的只读核对材料，只输出白名单运行配置、绑定/清单快照和记录计数，不输出密钥或图片回执正文。

这些工具没有部署入口、SSH 凭据或默认执行数据库的命令。`switch.py` 的模拟 host 测试不能证明真实服务切换可用。

## 本地验证

本次专用 PostgreSQL 16 容器使用已有镜像、`--network none`，数据库 `review_policy_test`，仅合成数据。

- 10 项真实 PostgreSQL 测试：正反迁移、托管 provision 正反更新、审计外键失败时整体回滚、状态漂移、重复事件拒绝、排空要求、只读快照、不安全输入、锁冲突，以及切换后新增账本/回执/使用量在反向迁移后保留。
- 6 项切换控制契约测试：授权、执行顺序、重复开始、响应不明后审计核对、失败保持关闭，以及更换交付镜像后旧授权失效。
- Ruff 与 Git 补丁检查。

运行方式（在 ce29 根目录，使用既有 Python 测试环境；测试容器名称写死为本次独立容器，不能指向现网）：

```powershell
$env:PYTHONPATH = (Join-Path (Get-Location) 'ido-ai-engine/backend')
& .tmp/display-regression-venv/Scripts/python.exe -m unittest discover -s ops/review-policy -p 'test_*.py' -v
& .tmp/display-regression-venv/Scripts/python.exe -m ruff check ops/review-policy
```

## 启用前仍需完成

1. 本次 SSH 只读请求被自动审批拦截：要求用户明确授权访问该私有服务器的运行配置和数据库快照。未建立连接，不能把旧交接配置当作本次实时证据。已向用户请求本次只读授权；部署、构建和付费调用不包含在该请求内。
2. 获准后执行只读核对，补齐真实运行清单及其文件摘要、镜像、公开 origins 配置、schema、受理开关、API 队列及 Agent queued/running 任务状态。`readback.sql` 要求 0006 provision 表存在；缺表即停止，不自动建表，不忽略未知 schema。
3. 将已存在的受控主机开关、持久化单次执行 claim、所有受理入口、API 队列排空、服务停止确认、运行文件摘要验证和健康检查接入 `switch.py`。生产 host 必须在失败时抛错，不能返回假成功；必须验证实际数据库身份、清单与源码摘要。内核只检查 Agent 持久任务，不能代替 API 排空。
4. 绑定生产交付前必须核对完整源代码差异和运行清单；缺省 v3 不能被误读成 v4。本次未构建服务器镜像，也未得到部署授权。
5. 在上述材料齐备后形成具体切换/回退计划，再申请该次部署授权。安装包仍单独申请；服务启用后再做获准的同一山形 T 恤和模特复测。

## 回退与中断处理

- 未提交的迁移由 PostgreSQL 整体回滚。响应丢失时先查事件键、fingerprint 和绑定状态；状态不能确定就保持暂停，不自动重发。
- 已提交但新运行时健康失败：保持所有受理关闭，重新停 worker 并核对当前状态。用 `prepare` 的 `old_version=4,new_version=3`、新的事件键及当前快照生成反向计划，并绑定原运行镜像/清单。健康检查通过后再开放。
- 反向过程不恢复旧使用量、不覆盖旧快照、不整库回灌、不删除失败记录。原事件键不能再次使用。
- 源码恢复使用审查后的 revert。Git 不恢复服务器、额度、图片或数据库。

当前结果仅为本地迁移工具和切换核心验证；线上 v4、真实主机切换和手机整链验收均未完成。本阶段付费调用、现网数据库写入、部署、镜像构建和安装包构建均为 0。

源码阶段提交：`a134e9433`。16 项测试最终通过（38.431 秒）；Ruff 通过。
