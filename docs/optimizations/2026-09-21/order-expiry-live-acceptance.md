# 半小时未支付自动取消：候选服务器上线完成

2026-09-21，本次主线已完成服务器切换及只读验收。服务为 staging.fcztcx.com 的 mobile-candidate；不代表整个 APP、0138 定制购买或手机发布全部验收完成。

## 实际部署

- 用户明确授权新的最多30分钟恢复维护窗口，以及必要修正的上传、安装和执行。恢复窗口源码提交 `4d7bcfc38a28e82b4628beee3ee58c0cc30c63f0`，通过 SSH 标准输入在内存执行。原维护时钟保留，新窗口单独写入 `order-expiry-recovery-window-20260921-v1.json`；原审核有效期和各阶段时间预留均未延长或降低，未新增收费审核。
- 固定业务源码 `7b4a76a12a5a825b362c9db66dc986a0ec499c84`；实际 API 镜像 `sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e`。已有镜像归档 SHA256 `6da78a6f277f03b89089334b6c743340062b18355b5754a19b028d4602349491`，本轮未重建。
- 运行时清单 `426b0e8e90f0421c72b4cdf6e3374133b62970816ced53728016c0b4bcf3f4e5`；工具清单 `e48cd57c2fe9927e6b67eacb148c8e3e5179a22a896abb37edad45d641077163`。工具归档 SHA256 `132a3e95db67c7e89b0d4d475083586521b21b76c2b7fd29efa8ff055d4a45ef`。
- 数据库仍为 `0123_management_account_domains`，完整账本和独立 Agent 表/触发器核验通过，没有升级业务数据库。
- 原 Progress 锁保护恢复流程；revision 从229推进到235，`orderExpirySwitch.stage=complete`，phase=opened，runtime=ready，入口开放。一次性启动凭证保留，旧运行时未重新启动。随后再次执行完成状态的只读核验返回 candidate-ready，API RestartCount=0。

## 备份与恢复

沿用原目录 `/var/lib/ido-order-expiry-backup-v1/0ea8617785d04ef4a68248599e0a4886` 和已有加密备份，没有重新导出替换原备份。恢复到新的隔离容器后，源库、恢复库及再次读取源库完全一致：

| 数据库 | 表数 | 行数 | 全表指纹 |
| --- | ---: | ---: | --- |
| app | 178 | 785 | 472c922c349f3c069dcbd0b2a8dc4319149cef728e017e6d33ebbabf993ab93a |
| identity | 100 | 3102 | ecc7db2c267951e6941c5248fcd851130324d58465f9abab471e307fc509c390 |

使用已验证的177个非账本表投影补齐 columns.json、receipt.json。临时维护数据库关闭后，再验证原备份边界并写入 order-expiry-backup-complete.json。原备份意图、隔离恢复意图及原维护记录均保留。

## 线上验收

Host 核验六个容器、实际镜像及归属、systemd 单元、数据库结构、审核与预算保留情况、三个身份 issuer、管理页面及入口鉴权，全部通过。本机经公网另行确认：

- API readiness 200：releaseSha与固定源码一致，schemaCompatible=true，alipay.workerReady=true。
- Agent readiness 200，PostgreSQL 依赖正常。
- 未登录 account 返回401，管理页面返回200。

只读事务汇总：订单总数2；超时未支付0；符合自动取消条件的积压0；已超时取消订单2；对应生命周期记录2；重复超时取消记录0；超时释放库存流水3；超时取消订单中应释放却未释放的现存规格行0；pending支付0。

上述是当前线上存量汇总，不宣称这两笔订单都由本轮启动首次取消。自动后台取消、pending支付不阻断、库存只释放一次、已付/未到期保护及迟到付款隔离，已有[固定镜像隔离验收](./order-expiry-image-acceptance.md)。本轮没有制造线上测试订单，也没有等待一笔新订单真实经过30分钟。

## 回退与后续边界

部署前 Git 检查点为 `checkpoint/expiry-deployment-before-20260921`（117095d8a）。源码修正可按检查点审查并用 revert 回退；Git 不恢复数据库、远端文件或服务状态。原镜像、工具目录、维护记录和上述加密备份保留。不得直接重启受旧审核时效限制的历史启动器；如需线上回退，应先关闭入口、停止写入、核对最新数据及兼容配置，并制定明确恢复方案，不能直接把旧备份覆盖到已恢复写入的库。

本条订单到期主线收尾。0138 定制购买部署、真实店铺登录与已付款订单的生产图下载、支付宝正式准入和真机/Release验收仍是独立未完成项。本轮未构建 APK、IPA 或 EAS 安装包。
