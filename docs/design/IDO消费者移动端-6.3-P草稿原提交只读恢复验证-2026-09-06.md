# 6.3-P 草稿原提交只读恢复验证

本阶段补上“创建响应丢失、尚未取得草稿编号”的只读恢复路径。服务端已有 `0071_ai_design_session_create_authority` 的账号级不可变创建回执，因此无需新增表或迁移即可通过原创建幂等键查到对应草稿。

## 合同与实现

- 新增认证 GET `/api/ai/design/sessions/by-idempotency/:key`，返回 `{ idempotencyKey, session }`。服务端校验 UUID，按认证账号及原键查询；其他账号或缺失记录均返回相同的 `AI_DESIGN_SESSION_NOT_FOUND` / 404。
- PostgreSQL 使用一次参数化 SELECT，连接创建回执与草稿并同时匹配两侧账号。核对当前模板、制造约束、原回执快照及请求指纹；不匹配失败关闭。内存实现同样核对账号与原指纹，并返回隔离副本。
- 此 GET 不初始化账号/钱包，不创建或更新草稿，不进入 Provider 或积分准入，不使用写锁。全局 `AI_REAL_USER_TRAFFIC_DISABLED` 和历史静态 demo 读取限制继续生效。
- 移动端沿单一 typed API 校验读取状态、服务端 Request ID、原键及原输入；只有完整匹配的 GET 才解除待确认创建。以 `creation-lookup-verified` 区别于 POST 回执验证，可读取原草稿已合法推进的版本。
- 未确认创建页面新增“读取这次保存结果”。只有仍持有创建命令时可使用；404、503、响应绑定错误、账号变化或迟到结果均不能分配新键或自动转为 POST。同键重试仍是另一个明确操作。

## 验证

新增服务端 7 项单元测试和移动端 19 项合同。完整根测试 **1668 通过 / 175 个数据库用例在无数据库模式下跳过**；完整移动端合同 **505/505**。根与移动端类型、App API 合同、架构、runtime lock、guardrails、配置、构建、bundle/media budget 均通过。全仓 ESLint **0 错误、45 警告**，未禁用规则。

首次全量类型检查发现新测试夹具缺少必需 `guide` 方法及宽泛会话结果访问需收窄；已补齐并单独重跑类型、目标单元测试、lint 通过。保留首次结果与最终修正证据，没有把失败日志改成成功。最终检查索引为 `.tmp/verification-6.3-P/results-final.json`，修正记录为 `final-corrections.json`。

实际页面/hook 的 **13 个合成场景**、**30 个布局**通过，包括未知创建只经一次 GET 完成核对、404 继续保留原键、迟到查询不进入新账号；覆盖 320/375/430/768 宽度及 100%/135%/200% 字体。人工查看 375 px/200% 未确认创建页面。日志为 `ui/report.json` 和 `layouts/report.json`。浏览器替身不是真机证据。

### 独占 PostgreSQL 实测

先只读核实固定清单、本机 Docker npipe、已有 PostgreSQL 16 镜像，随后运行既定 `node scripts/verify-postgres-isolated.ts --run`。**16 套 / 175 项全部通过，0 skip、0 error**。在原设计会话原子创建场景中补充原键读取、同键跨账号分离、其他账号/缺失键 404，以及更新说明后读取当前版本；未修改固定套件清单或弱化数量检查。

报告：`.tmp/postgres-verification/2b3350fc-ea75-4939-b769-1c587e8594bb/report.json`。运行源为 O 提交 `58b9024` 加 P 工作区代码，运行器校验源指纹未漂移。仅本轮独占容器和独立数据库参与执行；容器已删除并验证不存在，报告 `deploymentReady=false`。

## 尚未完成与边界

原命令仍在页面内存中；进程终止后没有可靠保存的原键，因此本阶段不代表冷启动恢复或“我的草稿”列表完成。下一批补充账号内已有草稿的有界查询与恢复入口，继续不新增未批准的原生持久化依赖。

没有部署、新增迁移、修改依赖/Expo/native/SDK 或开启真实能力。`AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=false`；真实 AI、支付/退款、媒体及发布保持关闭。原始 50 个 CB-03 WIP、固定分支及 CB-03 未放行结论不变。本次 PostgreSQL 通过不能替代 `RECOVERY_RPO_RTO_NOT_ACCEPTED` 的剩余验收。
