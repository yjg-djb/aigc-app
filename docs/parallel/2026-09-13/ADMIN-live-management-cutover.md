# 管理服务真实切换与入口验收

完成时间：2026-09-14（北京时间）。本记录取代旧文档中“0123 未部署、两个 realm 未导入、管理网页仅本地预览”的状态；**不表示首个管理员或登录后的业务联调已完成**。

## 当前真实状态

- HTTPS 管理入口：`https://staging.fcztcx.com/manage/`。店铺与平台分别为 `/manage/store`、`/manage/platform`。
- 运行目录：`/srv/ido-mobile-candidate-v1/management-20260913-v2`。
- API 源码：`a510a52c08cd51b2e69dc367523cf200d86aea96`，镜像 `sha256:addae3c782c690b80f7a1cb4468e750e58733593f9a966bfa588803ce1e19563`。
- 完整账本 123 项，schema `0123_management_account_domains`，账本摘要 `d32b1572d10abf8d002824148d194a2d19a78e458f3a31d328e38a261a71c049`。
- 全局进度 revision **214 / opened**，规范 JSON 摘要 `6e19a20f6518fdb89447d090740fa686d3dec6ad07c00106f39e1f1ba2fefe30`。
- consumer 保留原 issuer；新增 `ido-store`、`ido-platform` 两个独立身份目录。APP 用户 4，管理账号 0，管理技术投影 0，未把旧用户转换成管理员。
- 六个受管服务 ready；APP、agent 和支付宝 worker 验收通过。没有构建手机安装包，没有新增计费审核或模型调用。最近单独授权的图片审核已在前一轮消耗，总量仍 11/18。

运行清单摘要 `d814700ff464f393686a180b83a0bd6765cc3c3ee8230eef6f293a73909fb150`；安装器摘要 `24f0e324591576f8eebf5c5cab9b4ccedef35b4aa62e11e2703f360896a97c43`。

固定切换器：`/srv/ido-mobile-candidate-v1/management-switch-20260913-v2/switch-management-runtime.py`，delivery 摘要 `546197ecc00b05110d8942b5a98b7799cffb50f887e007515b5d8ff8494b4d0d`。`apply` 的启动意图已经执行，**不得重复 apply**；只读检查使用 `check`。之前安装但未应用的 control v1 已由 v2 取代。

## 停写入后的最终备份及升级

全局维护锁覆盖：关闭 admission → 停止全部受管服务 → 独占原数据库卷的隔离维护容器 → 双库备份及恢复验证 → canonical 升级演练回滚 → 应用 0122/0123 → 原数据投影核对 → 清理维护容器 → 切换 supervisor → 新服务启动 → HTTPS 验收 → 开放 admission。

最终双库备份目录：`/var/lib/ido-management-cutover-v1/2118d25c4a744d9bb2dc722318b187db`，仅服务器 root 访问。AES-GCM 密钥通过 systemd 主机密钥封装，未传出服务器。

| 备份 | 加密字节数 | 加密文件 SHA-256 | 恢复核对 |
| --- | ---: | --- | --- |
| APP | 1,214,325 | `f292f6afe50ab0c22b5ca9ac888daf50e00dcb32d75439f5fd8f07b567b3ad2a` | 176 表、503 行，一致 |
| 身份目录 | 249,186 | `9993f9c9d411e1fba1cd1d4fc30814d2d045237ebfa019813e9ac143a5ca84f6` | 100 表、1596 行，一致 |

升级前后原有业务列的 175 表、382 行摘要一致：`fac430661b05e633ed1e986eabf97bbcc0727fc136a525a0d7c8578e7d675359`。当前基线相较较早的在线备份多了已批准的审核记录，不能继续用旧在线备份计数作最终切换依据。

在实际切换前，还用旧加密备份的隔离副本验证了新维护入口的 inspect/rehearse/apply/repeat，回执位于 `/var/lib/ido-management-backups/3cc48942e618465da05645aeb56d3834/driver-receipt.json`。这是无真实卷、无外网的演练，不替代上述最终备份。

## 实际发现与修复

1. 原 supervisor 只接受单文件挂载，会拒绝完整管理 Web 目录。派生 runtime 现在验证只读、所属 edge 服务、每个文件的 TAR 类型、大小及摘要；文件篡改会拒绝启动。
2. 维护容器继承已固定数据库镜像自身的标签，校验必须同时保留这些标签及本次维护所有权；不能要求只有新加的三个标签。启动等待也区分尚未启动和已退出，权限或所有权错误不吞掉重试。
3. 新服务启动成功后，外层 Nginx 尚未将 `/manage` 转入候选 edge，首次公网验收失败（revision 211），admission 保持关闭。新增 `/manage` 和 `/manage/` 两条路由后经 `nginx -t`、热重载、后台及两个 realm discovery 验收，才执行 `finish` 开放服务。APP、原网站和其他代理路径未改。

Nginx 仅在 `/etc/nginx/sites-available/ido-staging` 增加一个 include。旧文件副本在 control v2 的 `nginx-site-before.conf`；旧摘要 `a281a700c9815ce02d1f9a5d33338a032f79f88132a286301da9d0912b16b8df`，现摘要 `c4d7e186bb2dec068a0e363204dd1a86b5925031389cd25458ab8998ffe5ec95`。新增片段 `/etc/nginx/ido-mobile-candidate/management-20260914-v1.conf` 摘要 `ae519bcda48d6abd0674a551674f891884915b63e8e2ec66b905a1124b0ac86d`，沿用已核验的上游 TLS、无重试、请求体限制及不含查询字符串的 access log 格式。管理 edge 校验原始路径，未套用只允许 `/mobile-candidate` 的旧 map。

## 验收与明确剩余事项

32 项本地 Python 验证通过；真实 HTTPS 对全部 35 个可公开的网页资源逐字节核对，7 个管理页面入口返回 HTML。未登录 consumer、merchant、admin 接口均返回 401；Keycloak admin/master、构建内部清单和缺失资源返回 404。真实回执：control v2 的 `live-acceptance.json`。

新版订单创建使用 30 分钟付款截止时间，后台订单到期处理已接入现有支付宝调度，worker 健康检查包含该周期各任务结果。未在真实库插入测试订单或强行改时间。本轮保留了一笔历史已取消但支付查询未确认的订单及其 dead-letter 审计；不能以直接 SQL 清除待确认支付来伪造渠道闭环。

尚未完成：

- 按已经批准的 `FIRST_PLATFORM_ACCOUNT.json` 在独立 platform realm 开通 `ido-platform-admin`，保持原定 subject。计划文件摘要仍 `e9b3dda6560c5cf8d31410398d6cd677fb27c83ae16859234a828ea57343ae2b`，没有密码。
- 真实 IdP 账号创建后，使用 `scripts/provision-platform-bootstrap.ts` 显式登记独立平台岗位，并由用户完成首次密码更改及动态码绑定。
- 带真实三域令牌的跨域拒绝、平台岗位/店铺绑定/停用，以及 APP 用户监管、额度、作品审核的真实登录业务回读与真机验收。当前公开 HTTP 验收不是这些业务测试的替代。

本地已有受控 Keycloak `bootstrap-admin service` 与隔离管理 API 的历史实现位于 `ops/mobile-candidate/identity-private-resources.py`，但它绑定旧支付宝维护任务，不能直接用于现在的 revision 214 或改写旧执行回执。需为本次账号开通准备独立、可审阅的维护操作；当前没有保留的临时 master 管理 client。

0123 已提交且重新开放服务，旧 0121 API 不兼容新账本。`recover-before-upgrade` 只允许未提交的 pending schema，现在必须拒绝。不得自动恢复旧备份覆盖开放后产生的数据；出现问题应保留数据并修复新版服务。
