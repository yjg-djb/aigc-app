# 真实备份上的管理后台升级验证

2026-09-13 22:57:38（北京时间），已在测试服务器完成 a510a52 镜像加载和真实 APP 加密备份的隔离试升。没有切换在线服务，没有迁移在线数据库，没有创建管理 realm 或 `ido-platform-admin`。

## 实际执行

- 重验已获授权上传的 83,542,762 字节 API 镜像归档，SHA-256 为 `19dac10c7badd4320b08b0b365ed420c5f999ccc926de311941fdd060daeabf8`，然后在原服务器 Docker 中加载。
- 加载后镜像为 `sha256:addae3c782c690b80f7a1cb4468e750e58733593f9a966bfa588803ce1e19563`；在无网络、只读容器中重新核对 429 个源码文件及固定升级计划。源码仍为 `a510a52c08cd51b2e69dc367523cf200d86aea96`。
- 从已验证备份 `901df73a6f874215be2659fb93153cd8` 恢复 APP 副本。密钥只在服务器通过 systemd-creds 解封；备份明文、密钥、原始用户记录均未下载或输出。
- 副本使用原 PostgreSQL 镜像、Docker network=none、tmpfs、无宿主挂载/持久卷/公开端口。数据库只监听该隔离网络空间的回环地址；迁移辅助容器只能加入该副本的网络空间。
- 使用候选镜像自带的 `scripts/management-app-upgrade.mjs`，实际执行 `--rehearse`、`--apply` 和再次 `--apply`。没有另写简化 SQL 代替正式迁移代码。

## 结果

| 检查 | 结果 |
| --- | --- |
| 恢复源数据 | 176 张表、502 行，与已验证备份整体指纹一致 |
| 试升后回滚 | 回到完整 0121，所有表数据指纹与原备份一致 |
| 提交升级 | 只应用 `0122_platform_supervision`、`0123_management_account_domains` |
| 原业务数据保留 | 除迁移账本外，175 张表的 381 行原字段数据指纹完全一致 |
| 身份隔离 | 原 profiles 全部为 consumer；management_accounts 为零，没有自动转换账号 |
| 重复升级 | 返回 already_current、applied=[]，再次比对全部数据指纹无变化 |
| 临时资源 | 本轮数据库副本和所有迁移辅助容器已清理 |
| 在线服务 | 全局部署进度仍为 revision 197 / opened，APP HTTPS ready，仍为 77dca4f / 0121 |

升级后副本为 178 张表、505 行；新增两行迁移账本和一行平台监管配置。原字段比对显式投影原列，避免新增 `profiles.account_domain` 默认值影响对旧数据是否改变的判断。

计划 SHA-256：`9fba03c7e97083b4ab479584dbe458139df237bd1b60e2471f0a9e4e1a0940cf`。
原业务数据指纹：`467dafe1debbaf6378579a1259dbe2f576f5890e37f73ce4c1996d0e079abfae`。

服务器回执：`/var/lib/ido-management-backups/1594928bda524c27a36368ef6fa7c3aa/receipt.json`。
脱敏回执副本见 [验收数据](./ADMIN-restored-upgrade-rehearsal.json)。本机额外 HTTPS 复核已保存至 `.tmp/management-check/restored-upgrade-receipt-a510a52.json`。

## 代码和验证

`ops/management/rehearse-restored-upgrade.py` 使用固定主机、上传归档、镜像、备份和计划摘要。与其他部署共用现有 flock。辅助容器启动和清理前检查所有权、固定镜像、网络、挂载、权限及资源限制。

`backup-rehearsal.py` 增加仅适用于 APP 临时恢复副本的升级回调；默认备份验证仍只启用 Unix socket。回调失败时也先检查归属，再清理本轮副本。没有新增恢复在线数据库的接口。

10 项 Python 测试通过，覆盖加密绑定/篡改、输出限制、错误网络和真实卷拒绝、失败升级后的临时副本清理及原字段投影。服务器上的真实迁移执行与指纹比较是本轮主要验收依据。

## 仍待完成

这次证明候选升级代码可用于现有数据结构，不能代替正式切换。当前旧切换程序绑定旧版 schema/进度，通用 deploy.py 主入口仍明确拒绝直接激活；必须补齐绑定当前 revision 197 的管理切换及恢复执行器，包含停止写入后的最终双库备份、0123 升级、两个独立 realm、首个平台身份与业务岗位、受管服务切换和 HTTPS/APP 回读验收。

原有一笔未付款测试记录仍处于 pending/query dead_letter。上一轮已取得验签有效的“交易不存在”证据，本轮没有再次查单或直接修改支付状态。30 分钟取消逻辑仍在已加载的新镜像中，尚未在在线 API 启用。未知支付结果需要审计收尾，不能用数据库清零替代。
