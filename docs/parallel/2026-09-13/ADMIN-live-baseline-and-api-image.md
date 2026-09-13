# 真实服务器基线与后台接入 API 镜像

2026-09-13 20:36–20:48 CST。用户通过 Workbench 提供只读检查截图后，沿用已有 SSH 身份文件、固定 known_hosts、StrictHostKeyChecking=yes 和 ed25519 验证，直接 `hostname` 成功返回 `ido-staging-app-01`。未修改连接配置、安全组或服务器服务。

## 真实只读检查

- 六个候选容器正常运行，systemd `ido-mobile-candidate-v1.service` active/running。
- 真实挂载目录为 `/srv/ido-mobile-candidate-v1/alipay-ai-flow-20260913-v3`；不能使用旧配置中的早期 runtime 目录。
- 当前 API 镜像：`sha256:94971749994c8ef944491364cd951c048e3134943fb3c7de8f47c51cb347d187`；当前 Agent 镜像：`sha256:738cd158bb519eaca684daf6745db44d7165995f579d38df403e36ef8f44fc84`。
- 运行记录 phase=opened / revision=197，manifest SHA `42621ca16cab90f42dffc209cb01f3891f897e74ae89ef5181086d37e8572269`。读取前后均未构造租约或修改记录。
- APP 真实数据库通过显式 READ ONLY 事务读取：全部 121 条迁移 ID/checksum 与本地升级计划完全一致；4 个 profile、2 个 store，尚无 management_accounts 表。未读取用户资料或凭据。
- 真实身份数据库在目标三个 realm 名称范围内，仅存在现有 APP realm；`ido-store`、`ido-platform` 均不存在。因此之前公开 discovery 404 现在有了内部只读证据，不能再仅归因于代理路由。
- 身份维护记录仍为 handoff-required / current-api-start-diagnostic，但其 management 回执为 adminRevoked/clientRegistered/clientSafe/newAdminTokensRejected/oldAdminTokenRejected=true、handoffRequired=false，且 master 下临时 `alipay-recovery-*` 客户端数量为 0。旧任务的 failed 状态不能当作当前登录服务停机，也不能直接重跑旧恢复脚本或擅自改写记录。

完整只读账本摘要保存在忽略目录 `.tmp/management-check/live-upgrade-baseline.json`。任何后续维护前仍须重新检查基线、租约和运行记录，当前观察不是维护锁。

## 本地 API 候选

- 源码：`18d9f6852b599e57820dc44dcb0836362f8d1442`。
- 本地标签：`ido-management-api:18d9f6852b59`。
- 镜像 ID：`sha256:09ee3f55bd2a3a4b4381159afee0a866670f3559a9a21e2fd7300ce72845947a`。
- 来源清单 SHA：`1f18f1a08ee7c23e8138e7df23227275b9f5dd55afc5298163105ddb80be8a1d`。
- 上一节的真实 API 镜像作为已有本地基础层；独立检查确认全部原始底层保留，未安装或升级依赖。替换候选镜像内完整 server 目录，避免保留旧目录中的已删除服务文件。
- 429 个受 Git 管理的源码文件逐文件字节/hash 核对、完整源码集合检查和模块导入通过；新的升级计划与已验证的 0121→0123 摘要一致。
- 无网络、只读容器再次通过相同检查。该检查只验证源码、依赖导入和迁移计划；没有启动带真实数据库的 staging host，不作为候选容器完整业务联调的证据。
- 导入检查只在构建/验证进程使用 NODE_ENV=test、APP_RUNTIME_MODE=development，以免在无数据库的构建阶段启动业务连接。最终镜像保持 NODE_ENV=production、APP_RUNTIME_MODE=staging、1000:1000 用户，以及原有关闭的真实 AI 入口；release/schema 默认值已更新。
- 新镜像使用独立 management-source-manifest.json；继承基础层的历史 candidate 清单不能作为本次源码验收依据。

可复用准备脚本为 `scripts/prepare-management-api-image.mjs`：要求干净已提交源码、核对现有基础镜像标签的完整 ID，生成新的本地 Docker 上下文，不执行上传或部署。随后只能在核对基础镜像 ID 后以 `docker build --network=none --pull=false` 构建，并验证所得镜像的基础层及最终运行配置。构建上下文和回执在 `.tmp/management-check/api-image-18d9f6852b59/`、`.tmp/management-check/api-image-receipt.json`。

## 仍未执行

未上传本地候选镜像，未导入真实管理 realm、未新增真实管理员、未改反向代理、未停止服务、未应用线上 0122/0123、未切换 runtime；未构建 IPA/APK/EAS。后续须形成与 revision 197 对应的完整维护交付（双数据库备份、目录/代理/前端配置、当前 supervisor 派生与恢复检查），不能直接用 docker run 替换受 supervisor 管理的容器。
