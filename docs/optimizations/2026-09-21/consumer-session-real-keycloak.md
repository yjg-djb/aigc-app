# 登录期限：真实 Keycloak 隔离验收

基线 `1a9da46b2`；前置 Git 标签 `checkpoint/session-keycloak-before-20260921`。使用本机已有固定镜像：Keycloak `sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a`、PostgreSQL `sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94`、Node `sha256:ff75f81e9eef0002bbe3f50580e47e1d37a2d11f7ef044f0909afeef23bfdc97`，未拉取新镜像。

新增可重复入口 `scripts/rehearse-consumer-session-keycloak.py --local-synthetic` 与 Node 探测器。每次使用随机标签/名称、独立 internal 网络、无宿主端口/目录挂载、合成数据库和临时账号。PostgreSQL 数据为 tmpfs，Keycloak/Node 无生产卷。Node 共享该 Keycloak 网络命名空间，实际使用固定私有 HTTP transport；演练结束按精确容器 ID、标签及网络归属清理。

## 真实发现与修复

首次演练拒绝修改：真实 Keycloak 返回 realm 顶层 `clientSessionIdleTimeout=0`、`clientSessionMaxLifespan=0`，原 guard 将它们视为额外覆盖。该次写入 0，管理员撤销与数据库缺失验证成功，临时资源已清理。

[Keycloak 官方会话说明](https://www.keycloak.org/docs/latest/server_admin/#_timeouts)明确这两个 realm 设置为 0 时继承 SSO 期限。修复仅接受原字段缺省或数值 0，保持原值且纳入完整回读比较。非零值、字符串 "0"、负数、null、布尔、realm attributes 覆盖及所有单独客户端覆盖仍拒绝。没有把“任何覆盖都忽略”或删除字段作为通过手段，也没有修改已批准的两字段 PUT。

## 修复后的真实结果

用全新隔离数据库重跑：

- 真实服务账号 bootstrap、client_credentials 认证及四域/客户端完整双次读取成功。
- 只派发一次两字段 PUT；实际 Keycloak 回读通过原完整快照 guard，status=`real-keycloak-policy-readback-matched`。
- 实际 DELETE 临时管理员、新令牌申请明确 invalid_client、旧令牌不能访问管理接口均通过，handoffRequired=false。
- Node 进程内数据库不存在回调仍为夹具；外层随后通过真实 PostgreSQL 单独核对该临时账号条数为 0，databaseAdministratorAbsent=true，probeExitCode=0。
- 本次容器及网络全部移除。保留的本地导入 JSON/公开模块副本在忽略目录下，不含生产凭据或用户资料。

完整候选工具回归 122 项通过；变更 Node 源码和测试 ESLint、git diff --check 通过。20 项策略 guard 测试包含新增的默认零值保留及删除该字段仍拒绝的回归；不重复计算在 122 项以外。

## 尚未覆盖

真实 Keycloak/PostgreSQL 不等于线上维护：宿主部署锁/日志、私有容器绑定及管理员创建归属检查在本轮为隔离夹具，使用 start-dev 启动本地身份服务。真实数据库加密备份/隔离恢复和用户/角色/会话保全，当前线上配置是否匹配基线，以及完整停服/失败恢复接线仍需验收。

本轮没有连接线上、改线上登录期限、再次内容审核或构建安装包；线上 30/90 天尚未生效。
