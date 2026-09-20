# 首次身份同步并发与账号域保护

显式管理登记与首次店铺申请的后续并发修复见 [管理登记与店铺申请并发验收](management-registration-concurrency.md)。以下保留通用请求期同步阶段的范围说明。

本轮修复此前记录的 `profiles_identity_subject_idx` 首次同步竞态，并为通用资料同步补充身份及账号域检查。不修改数据库迁移、唯一索引或权限分配规则，不靠重试失败事务解决。

## 实际复现

修复前在本轮独有临时 PostgreSQL 中，对 30 个全新消费者身份分别并发执行 12 次 commerce.ensurePrincipal，实际出现 16 个 23505，约束均为 `profiles_identity_subject_idx`。`on conflict(id)` 只指定主键冲突处理，无法保证并发首次插入时另一唯一索引也不会报错。完整等待所有调用后，保留了这一测试作为回归。

同时发现十个请求期同步入口都可能在未登记的 store/platform principal 上插入默认 consumer 资料。十个拒绝测试在旧代码均失败。这里是仓储/受信任服务直接调用的保护缺口，不代表绕过现有 HTTP 管理身份校验的攻击验收。

## 实现

新增 `lockIdentityProfile`，在既有资料 upsert 的同一事务、任何资料/角色写入之前调用。账户 ID 和 issuer/subject 两种唯一身份分别使用带命名空间的事务 advisory lock，按固定顺序获取；十个入口共享相同锁规则，既串行同一账号的首次写入，也防止不同账号 ID 同时认领同一外部身份。事务结束自动释放，不增加重试或放宽唯一约束。

随后读取并锁定既有 profile。消费者可首次创建或补齐旧资料的空身份字段；已有非空 issuer/subject 不允许改绑，已有账号域不允许变化。store/platform 必须使用对应域派生的 ID，并已由专门流程建立同域资料；通用同步不自动创建管理身份。身份不符统一返回脱敏 `ACCOUNT_IDENTITY_CONFLICT`，不把账号合并或切换成别人的 ID。

覆盖 account、AI generation、commerce、after-sales、content、merchant catalog、product governance、payment、settlement、platform governance 十个同步入口，各自原有资料更新、角色同步和终态规则继续执行。兼容旧 schema 的域读取使用 `to_jsonb(profile)` 中可选的 account_domain，缺省视为 consumer；旧 schema 不因此获得创建管理身份的能力。

这是通用请求期同步合同。店铺申请/管理账号登记仍由各自显式写入流程负责，其独立并发登记行为不在本轮修改范围。管理授权、停用判断和超级管理员角色审批仍由原有授权层负责；资料存在本身不授予管理权限。身份改绑需要专门迁移流程，本补丁不自动修复历史不一致数据。

## 验证与夹具修正

- 新增独立 PostgreSQL 套件 24 项：30×12 首次并发、十入口混合首次并发、通过数据库锁等待实证第二仓储尚未进入 insert、十入口三域投影与改绑拒绝、十入口未登记管理身份拒绝、不同 ID 争用同一身份时只成功一个且不合并。
- 旧 account 套件 46 项通过，覆盖停用管理员不可自动恢复、资料/偏好、注销终态、行锁与幂等合同。
- 旧 management 实际 HTTP/PostgreSQL 联合套件 7 项通过，包含三个签名身份域隔离。
- 0138 订单文件定向 18 项通过，完整文件 172 项中跳过 154 项；覆盖组合 API、普通订单和平台取消后库存仅恢复一次。
- 8 文件单元 129 项及移动 API 载荷单元 5 项通过。共 229 个不同用例，其中真实 PostgreSQL 95 项；失败、测试内循环和重跑不重复计数。

新增行锁比旧 upsert 更早，原 account 并发测试首次仍在等待 insert 观察点，因此挂起并引发后续连接耗尽；观察点已移至实际行锁，完整 46 项重跑通过。没有扩大超时或弱化断言。

部分旧联合夹具先用 `https://synthetic.invalid` 建资料，随后换另一 issuer 登录，过去被静默覆盖。现在夹具支持明确 issuer，在建资料时就与 JWT 一致。管理夹具先准备 JWKS 地址，再建立消费者资料。原平台取消夹具曾用任意 ID 经通用同步建成 consumer；现改为真实派生 ID、platform profile 和 management_accounts 显式登记，并发取消仍自行执行请求期角色同步。这些夹具更正不是用预建普通账号来掩盖首次同步竞态，独立新套件仍从空资料验证并发创建。

修改过的 management 测试同时补齐旧的 authorize 端口、API runtime 联合返回收窄、JSON 响应类型和可空积分记录检查；移动载荷的 SQL 模拟夹具补充身份查询，仅是序列化合同测试，不作为数据库约束证据。

完整服务端 tsc、包含本轮所有改动测试的严格 tsc（未设置 skipLibCheck）、ESLint、459 模块架构、差异检查通过。本机沿用忽略目录的已安装 xml-builder 路径映射；涉及移动模块的测试运行使用临时内联转译配置避免本机缺失 Expo 基础 tsconfig，未改依赖、项目配置或移动端代码。

所有数据库为本轮独有 loopback/tmpfs 容器，随机测试库，外部服务合成。初次新套件缺少已有 Python task-store SQL 前置条件，补齐后才取得上述复现和验收证据。未读取或修改真实环境，无线上迁移、部署、重启、UI 或安装包构建；未重跑全量业务套件。
