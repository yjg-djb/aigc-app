# AI 额度账户链路发布（2026-11-10）

状态：2026-11-10 用户在服务器执行发布后，提供的输出截图显示 `quota-accounts-live`、退出码 0，`aiQuotaAccountsLive`、`servicesHealthy`、`admissionOpen` 均为 true。服务端发布成功，后台和 APP 业务验收待用户继续。证据见 [上线观察记录](observed-live.json) 和 [原始截图](evidence/user-server-success.png)。未直接操作服务器、未构建 APP。

业务源码 `4592d90035abd9f7f0361ad7dbf8b53b0c76caa0`。沿用当前已上线众筹修复基线，选择 16 个服务端文件及来源清单；源码范围与完整哈希见 scope.json。API 同父镜像、同层数重建，权限、完整镜像标签和全部文件树逐项校验。后台已上线的额度表单支持新的非空返回，本批无需网页构建。源码中的空状态文案调整留待下一批网页发布。

补齐新消费者建账和历史消费者账号同步、后台读写、创作额度/会话、生成预算与准入链路。已有余额、有效期、预留积分和计数保留。体验策略和默认权益不变；管理身份域隔离，注销账号不重建。数据库结构不变，不做全库批量补账。

## 发布流程

export.py 从已提交控制器封装单文件、单次执行发布包。release-entry.py 先只读核验当前服务器，再构建并核验镜像，使用服务器实际生成的原始回执固定镜像与运行时哈希，封存维护控制器，再执行 switch-quota.py。维护定时任务复用封存控制器，不重复构建。

切换复用已成功的发布逻辑：关闭入口并确认空闲、加密备份和隔离还原演练、停止、选择、启动一次、检查 API/Agent/0148 schema、移交留存维护、复核并开放。停止前失败可重新开放仍在运行且验证正常的旧版本；停止后失败保留证据并关闭入口，不自动重启旧版本或还原业务数据库。按实际失败阶段准备修复动作，不重复运行本包。

线上基线 API：`sha256:4722b8de471adff58637c3c913bfe7a6c5590721dc4f592e8d14580cc06a5869`。
目标目录：`/srv/ido-mobile-candidate-v1/ai-quota-accounts-20261110-v1`。
服务：`ido-ai-quota-release-20261110-v1.service`。
完成回执目录：`/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/ai-quota-switch-20261110-v1`。

当前众筹切换成功来自用户提供的真实输出；本包在服务器读取旧 complete.json 并核验，未从截图重建服务器回执。新 API 镜像 ID 来自服务器实际构建，不使用本机 Docker 镜像 ID。evidence/local-image-receipt.json 仅为本机验证证据。

## 本地证据与限制

- 业务回归记录见 docs/optimizations/2026-11-10/ai-quota-chain-verification.json：183 项业务测试及 53 项测试清单工具检查。宽泛 AI 文件曾超时，不计整文件通过。
- 真 API + Agent + edge，完整启动环境和已封存 0148 SQL：13 类路由检查、29 次 HTTP 请求通过。
- 真实 HTTP 合成身份：新建账、历史后台补账、设置保存、幂等重放、APP 读取、权限与身份域隔离；真实数据库创作/展示共享账户、并发限制通过。未调用真实外部 Provider。
- 230 表、181 行加密备份及隔离还原校验，源库未变，篡改密文被拒绝。
- 控制器成功及七个失败分支，35 个完整镜像标签变异、镜像/回执变异、前次完成记录及维护源码变异均验证。
- 实际 Linux UID 1000、只读运行时与回执权限检查通过。systemd 状态转换是本地模拟，服务器预检仍须执行。
- evidence 是本地测试产物，不代表服务器已上线，也不替代用户真机 AI 效果验收。

服务器操作由用户执行，遵守 docs/handoff/经验教训与规则.md 的 R3 及既有发布要求。最终文件与命令位于 deliverables/ai-quota-release-20261110-v1，压缩包与入口 SHA 见 handoff.json。

发布成功须同时看到退出码 0、quota-accounts-live 和 complete.json 中 aiQuotaAccountsLive/servicesHealthy/admissionOpen 为 true。随后后台刷新目标消费者账号、保存额度/有效期，APP 重进创作读取新额度，并继续验收创作和展示。

## 上线后记录

一次性发布任务的 inactive/dead 是执行成功后退出；以 Result=success、ExecMainStatus=0、完整切换状态及服务健康标志共同确认。用户无需重复发布。当前 API 的截图观察值为 `sha256:286bd20af11a88e49fadcbe7799bba903793de2d941cc0cede5afecc391e304b`，未拿到原始服务器 JSON，不将观察记录用作下一次发布的封存回执。handoff.json 和 deliverables 中的 ready-not-deployed 保留交付时的历史状态，当前状态以本节为准。

后台刷新原先没有额度的消费者账号，确认设置表单出现；保存额度和有效期后重新查询确认，再在现有 APP 中重进创作/展示页面验证。不要把已部署等同于真实 AI 效果已验收。
