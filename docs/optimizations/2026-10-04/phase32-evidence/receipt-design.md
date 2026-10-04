# Phase32 暂存设计：原始写入回执与原请求同事务绑定

本页最初为 nominal 暂存设计。当前四份 production 与一份纯单测已按 root 批准精确同步 actual（见 source-copy.json）；没有部署或线上安装。独立代理的第三轮本机隔离 schema smoke 通过，业务 PG／HTTP 由另一代理验证。本轮限定消费者 saveCreation／publish／withdraw；不修改 APP UI、共享移动解码或管理端审核行为。

## 接口与事务入口

保留 `ContentRepository.publish(userId,id,input:PublicationInput,key,fingerprint,decision)` 六参接口。新增必需的 `publishRequest(userId,id,request:PublicationRequest,key)`，由 HTTP service 实际调用，没有可选能力探测或旧行为 fallback。两者进入同一个 repository 事务核心，旧直接调用测试与调用方不必改签名。

`PublicationRequest` 是对 JSON 请求字段的不可变快照；省略／null 等已有默认语义在快照中保留，捕获只校验结构与大小，不读取当前作品，不先替换默认。service 只验证用户、路径 ID、头体 key，再提交快照。首次默认补全、静态与数据库发布政策、引用检查都在原 eventKey 锁内完成，已有回执重放跳过这些会随当前状态变化的业务判断。

每笔写事务：只读校验 overlay → 设置账号 → 原 eventKey advisory lock → 锁定并检查当前 active profile → 核对当前作品归属（草稿重放从原事件定位作品）→ 查原事件和 receipt。完整匹配则返回原 DTO/status，设置 replayed=true；存在原事件却无 receipt，明确 409 `CONTENT_MUTATION_RECEIPT_UNAVAILABLE`，不回填当前作品、不重跑。新操作才继续原业务写入，并在同事务插入原事件及原 DTO；任一失败整笔回滚。

receipt 同时存 **服务端自行计算的规范 request intent fingerprint** 与原 event fingerprint。旧 publish 调用的 caller fingerprint 只保留兼容核对，绝不独自作为请求字段证明。actor／action／key／target／原事件ID／intent／结果状态与版本都要精确一致。完整 event_snapshot 包含原事件全部字段，created_at 单独规范为 UTC 微秒字符串，避免会话 TimeZone 变化造成假冲突；原事件任何变化后重放拒绝。读原回执不要求当前作品仍处于原发布状态，但当前账号必须 active、作品仍属于账号。

legacy 原事件无 receipt 的判断先于新旧 event fingerprint 格式比较。无法恢复就是明确 UNAVAILABLE，不伪称能从旧事件证明原 body 一致，也不重新 normalize 后判断成功。

## 导出与 overlay

新文件 `server/storage/postgres/content-mutation-receipt-schema.ts`，导出：

- `contentMutationReceiptSql`、`contentMutationReceiptChecksum`。
- `verifyContentMutationReceiptSchema(tx: QueryExecutor): Promise<void>`：只读校验，不安装，异常统一 `CONTENT_MUTATION_RECEIPT_SCHEMA_REQUIRED`／503。
- `installContentMutationReceiptSchema(database: Database): Promise<void>`：仅显式调用，独立版本1 ledger，已有完整安装只验证；缺失才显式 DDL，部分／篡改拒绝修复。

独立 namespace `content_mutation_receipts`，`schema_version` 与 `receipts`。不追加 shared migrations，也不在 runtime／请求中安装。三个消费者写入口在任何业务变更前验证；列表、详情、审核、outbox 不依赖此 overlay。

receipt 用 source_event_key 唯一键；owner_id、creation_id、原 draft/publication event 二选一外键；action；原不可变 intent；自行计算的 request fingerprint；event fingerprint；原 HTTP status 与原 response_item。检查对象类型／大小、动作对应状态、事件种类，触发器验证插入时原 event 与 actor／target／action／fingerprint 绑定。

## 删除规则：保留现有父对象／账号级联清除

现有 `creation_projects.user_id ON DELETE CASCADE`，`content_creation_events` 对 owner／creation 级联，`content_publication_events.creation_id` 级联且 actor 删除置空。新 receipt 仅记录 consumer 自有作品动作：owner／creation／对应原 event 的 FK 均 `ON DELETE CASCADE`，不引入新的 RESTRICT，不将原账号删除改成永久保留。

UPDATE 一律拒绝。直接 DELETE receipt 在父对象仍存在时拒绝。DELETE 例外同时要求：处于级联触发器调用（depth>1），并且 **该行绑定的原 owner 或 creation 至少一个确实已不存在**。仅原 event 被直接删除不足以放行；其级联 receipt 删除将被拒绝并回滚，避免忘掉原幂等键后重做。不接受 caller 设置的 GUC、role 字符串或仅 depth 证明。

不存在判断必须绕开请求 RLS 的“不可见=不存在”混淆：guard 使用固定 `pg_catalog,public` search_path 的 SECURITY DEFINER、完整限定表名，关闭 row_security（若函数所有者不能安全观察而触发错误则拒绝），并校验函数所有者具备预期表可见性。撤销 PUBLIC 执行／schema／表权限，包括列 ACL。独立 runtime 命名角色可由运营显式授予 schema USAGE、ledger SELECT、receipt SELECT/INSERT，不强制与 migration owner 同角色；禁止 grant option、非owner修改ledger或执行guard、receipt UPDATE/DELETE/TRUNCATE/TRIGGER。安装器不自动造角色或授权。结构检查核对 ledger、唯一索引有效状态、函数正文／definer/config/owner、触发器及 FK 删除规则；不声称防任意超级用户 DDL。真实 PG 需证明其他账号 RLS 隐藏不能授权直接删除；删除真实 owner／creation 时可级联，单独删原 event 必须失败。

这个例外只维持既有父对象删除权，不新增一般业务删除入口。普通 direct receipt update/delete 必须拒绝；不靠禁用 trigger 完成测试。

## DTO 信任边界

原 DTO 全字段来自受信 repository 的唯一 `privateCreation` serializer；receipt 不可变后逐次返回原 DTO。数据库独立核对完整原事件、actor/target/action/version/核心状态/payload，以及精确 DTO 键集合。它不是第二份全 DTO 解码器，title/assets/timestamps 等由真实 repository/HTTP 测试证明；不声称抵抗有任意 SQL 写权限的 runtime 攻击者，不复制 JS 的宽容 String/fallback 逻辑为第二套 SQL serializer。

草稿已有 64 KiB 限制针对 payload 自身，新增快照对其 normalized envelope 用 128 KiB，不把合法满 64 KiB payload 因 wrapper 几十字节而误拒。原 payload 超一字节仍由 normalizeCreation 拒绝。

## 时间精度窄修

同文件 `iso` 对 Date 直接 `toISOString()`，其他输入保留原解析路径，避免 `Date→String→Date` 抹掉毫秒。只证明保存驱动已有毫秒；不声称保留 PG 微秒、不声称解决同毫秒同版本审核推进排序，不放宽移动同时间矛盾拒绝。

## 交付验证边界

root 持有原版 PostgreSQL 3 真红／1 控制绿，将覆盖缺省参数重放、原 DTO 与当前 GET 分离、相同原键并发／冲突、legacy 缺 receipt、事务回滚、inactive／失去归属、缺失／部分／篡改 overlay、原父级清除。此代理先暂存 production 与 context 纯单测；不运行 DB，不把静态设计当 PG 已通过。
