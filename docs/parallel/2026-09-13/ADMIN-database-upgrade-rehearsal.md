# 当前 APP 数据库接入独立后台：升级与恢复演练

2026-09-13，承接 [真实身份验证](./ADMIN-real-identity-integration.md)。本轮只在本地隔离 PostgreSQL 执行迁移和恢复，没有触碰线上数据库。

## 升级工具

新增 `scripts/management-app-upgrade.mjs`，只支持已完整匹配的 `0121_display_try_on_v2_candidate` 到 `0123_management_account_domains`；原 `agent-app-upgrade.mjs` 的 0102→0116 行为保留，不可拿它执行本次升级。

当前计划 SHA-256：`9fba03c7e97083b4ab479584dbe458139df237bd1b60e2471f0a9e4e1a0940cf`。计划包含 121 条原始账本、123 条目标账本和两条新增迁移的完整 checksum。

```text
node scripts/management-app-upgrade.mjs --plan
node scripts/management-app-upgrade.mjs --inspect
node scripts/management-app-upgrade.mjs --rehearse --expected-plan <已核对的计划摘要>
node scripts/management-app-upgrade.mjs --apply --expected-plan <同一计划摘要>
```

无参数只输出离线计划，不读取 `.env`、不连接数据库。其余模式须提供 `APP_RUNTIME_MODE=staging`、`SKIP_LOCAL_ENV_FILE=true`、通过现有秘密管理加载的 `DATABASE_URL`，以及另行核对的 `MANAGEMENT_UPGRADE_EXPECTED_HOST`。数据库名限定为现有 `ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867`；主机不匹配、缺凭证、附加 query/hash 均拒绝。

演练或应用还要求 `MANAGEMENT_UPGRADE_WRITERS_STOPPED=true`。这是运维声明，**不能证明线上写入已经停止**；实际操作前必须由 Workbench 当前部署负责人持有原有维护租约，验证入口与 API/Agent/Python 等写入方已停止，完成并校验两数据库备份。不要仅设置环境变量就执行。

工具使用现有迁移 advisory lock、5 秒锁超时、60 秒语句超时以及一笔 DDL/账本事务。计划变化、历史 checksum 变化、部分迁移失败或未知后续账本均拒绝；演练主动回滚并重新检查原账本，应用重试只返回 already_current。

`--inspect` 仅输出状态和用户/店铺/旧平台角色数量，不输出用户记录。迁移不会复制身份凭证，不把原 APP 管理员或店铺 owner 转成管理账号。旧角色记录保留供审计；独立平台身份、岗位和店铺账号绑定仍须明确建立。

## 本地 PostgreSQL 证据

运行 `tests/integration/management-app-upgrade-postgres.test.ts`，7 组通过：

1. 只读检查及历史管理员数量，原数据不变。
2. 两条迁移演练后回滚，原 121 条账本及所有原始表数据不变，新管理表不存在。
3. 旧计划/损坏 checksum 拒绝，不自动修复。
4. 第二条迁移失败时第一条迁移的 DDL 和账本一并回滚。
5. 正式应用与重试；逐表使用原始列计算摘要，所有原记录不变。APP 用户仍为 consumer，旧店铺 owner 无独立后台访问权，management_accounts 不自动产生记录。
6. 未知 0124 账本拒绝；旧 0121 服务对已升级账本正确失败关闭。
7. 用真实 `pg_dump --format=custom` 备份本次随机测试库，经 `pg_restore --exit-on-error` 恢复到另一个新测试库；恢复后的全部原始记录摘要一致，旧 0121 账本检查通过。

备份只在进程内保存，清理时清空；两个随机测试库均在结束时删除，不删除既有测试 PostgreSQL 容器。不使用线上数据。测试覆盖本地业务数据库快照恢复，不等同生产异地备份、完整 Keycloak 恢复或在线零停机回退。

另有 3 项命令/计划/环境单元测试通过；服务端类型、409 个模块架构门禁及改动文件 ESLint 通过。实际 `--plan` 已运行，完整离线计划在忽略目录 `.tmp/management-check/management-upgrade-plan.json`。

## 线上交接

用户已确认使用阿里云 Workbench，并要求询问「IDO｜后续功能开发」（任务 `01a08173-d469-7ee1-aeea-c38cce9dfb4b`）。已向该任务询问既有入口、部署目录、最新状态和租约负责人，明确不要求其代为部署。当前任务两次浏览器 inventory 都报 `nodeRepl.fetch request failed`，未能读取 Workbench 页面；这不是服务器密码错误或服务不可用的证据。

拿到交接且恢复页面连接后，先核对最新 release/schema/部署租约，再决定是否仍适用本计划。不得把历史 Workbench revision、旧运行目录或旧 `config/mobile-staging-candidate.json` 当作当前服务器事实。独立身份目录导入、代理路由、真实用户登记、服务部署、手机验证仍未执行。
