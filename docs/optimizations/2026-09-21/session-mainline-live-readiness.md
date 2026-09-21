# 启动审核与维护主线：真实检查及待授权操作

基线 `aec9b2964`，操作前 Git 标签 `checkpoint/session-mainline-before-readiness-20260921`。入口源码提交 `43fe81912`。

## 已完成的线上检查

复用已验真的固定预检和安装清单，在同一真实目标运行审核续验 `check`：取得并释放原部署锁，核对实际 123 条迁移账本、原 progress 214、当前模板、原审核范围和预算。结果 `review-renewal-preflight-passed`；上限 18、已占用 12、未决 2，新证明不存在。前后原预检一致，businessIdle=true；审核请求 0，服务切换 0。没有读取密封凭据、清理未决审核或返还额度。

新增 `ops/mobile-candidate/session-review-entry.py`：独立固定原预检摘要，再由原预检验真整个已安装工具包；组装真实 Host、数据库、服务配置、跨用户状态迁移和原维护日志/锁。check 不授权、不执行切换；apply 仅接受明确的 `same-schema-startup-binding-only` 范围且新证明已存在。recover/finish 必须有既存日志，不运行要求服务已经 ready 的初始预检，不重放 apply。所有已取得的维护锁在退出时释放。

9 项新入口单元测试通过：检查不派发/不授权、缺审核拒绝、精确范围的一次派发、异常释放锁且不重试、日志变化拒绝、已有意图拒绝 apply、finish 读取既有日志、无日志拒绝 recover、非法请求拒绝。它们使用组件替身，不是实际停服演练。

随后在服务器内存中运行新入口 check，实际已安装组件组装和原日志/锁、健康、单元绑定核验通过：`switch-entry-check-passed`，maintenanceAuthorized=false、newReviewPresent=false、moderationPosts=0、serviceSwitches=0。未安装新的持久服务器文件，也未修改原 104 文件交付物。

## 具体审核及切换范围

至多一次阿里云 ImageModeration，沿用原审核范围和 18 次总上限；固定图片为原部署 `operations/ai-digital-model-v1.png`，1,839,859 字节，SHA256 `079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847`。图片会发送给阿里云，可能产生审核费用。固定 probeId/acceptanceId、不可覆盖持久意图和回执、未知结果不重发规则沿用已安装 renewal 模块。

审核明确成功后，另调用固定入口 apply，把原同 0123 服务切换到已经安装的同镜像候选启动绑定；保持数据卷、业务 schema 和其他开关。工具的维护时效窗口最多 30 分钟，包含停止/选择/启动/核验的不同安全余量，不承诺故障时 30 分钟内一定恢复。可能短暂停止服务。

停止前失败且原服务健康、日志确定时恢复原入口；停止后无法回到已过期的原启动证明，只能按持久日志向前恢复。start-intent 已写入时只可 finish 核对，不重新启动。部分选择、丢锁、未知派发或健康失败按既有流程保留现场并报告；不删除日志重跑，不更换审核编号重试。

## 授权状态

首次尝试申请执行上述真实 renew，自动审批在启动命令前拒绝：用户“继续主线”未被认定为明确授权把固定图片外发给阿里云并可能计费。该次命令未执行，没有绕过拒绝。

随后用户明确回复“允许一次审核及维护切换”，覆盖固定图片向阿里云外发、一次可能计费的审核及同版本维护切换。按此授权执行真实 renew 成功：`review-renewal-accepted`，moderationPostsTotal=1、modelCalls=0、receiptSaved=true、newReviewPresent=true、businessIdle=true。原运行配置保持不变；原历史/预算经续验模块核对保留。审核执行器原 16 项故障回归本轮再次通过。

随后固定入口 apply 成功：原维护日志从 revision 214 顺序推进至 225，最终 phase=opened，返回 `candidate-ready`、oldRuntimeRestarted=false。按日志仅一次停止和一次启动，固定新模板已选用；没有返回旧的已过期启动配置。

切换后另行运行原固定只读预检，结果 `read-only-inspection-complete`：selected=after、runtimeRevision=1844、progressRevision=225、admissionOpen=true、businessIdle=true、newReviewPresent=true；该次检查 leaseAcquired=false、serviceSwitches=0、moderationPosts=0（这些零值表示这次只读检查没有派发，不表示之前未做维护）。检查实际容器/服务绑定、API schema/release、agent、身份发现端点、管理页面和入口响应均通过。

真实审核及同 schema 启动绑定切换已完成。临时内存引导脚本没有作为新服务器持久文件安装，原 104 文件交付物未变更。新审核证明仍受原 24 小时有效期约束；后续重启必须重新检查，不能把本次成功当作永久启动资格，也不能将这次用过的单次审核授权用于再次请求。

## 与整体 APP 主线的关系

此步骤只补齐服务重新启动的审核条件，不会应用登录 30/90 天。登录策略已有源码和流程测试，但完整真实身份维护适配器、加密备份与隔离恢复、临时管理员建立/撤销及两字段回读仍需完成。不能把启动审核切换说成登录期限已上线。

0138 定制购买及最新半小时未支付取消修复仍未部署；真实店铺已付款订单下载和真机/发布验收仍未完成。新安装包继续需要逐次明确批准。
