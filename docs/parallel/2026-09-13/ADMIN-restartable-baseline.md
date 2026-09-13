# 管理升级前的审核续验与可重启基线

本轮完成了一次真实受管服务切换，解决了旧审核凭证过期造成的重启风险；随后将管理后台候选安装到独立目录。管理后台 0123 升级、独立账号创建和业务联调尚未执行。

## 发现的实际问题

切换前的只读检查显示：当前 APP 仍 ready，但固定审核验收已完成约 29.88 小时。业务 `assertAcceptance` 要求 24 小时内的真实 allow 结果，切换程序要求 23.5 小时内，以保留半小时启动余量。

不能把过期的成功记录用于新启动，也不能改写 completed_at 或延长判定。另一任务交接确认旧续验操作器只适用于历史 0119/revision 138，不能直接复用于当前 0121/revision 197；旧那次单独调用授权已执行完。

## 用户本次授权及实际调用

用户明确允许本次新增 1 次阿里云图片内容审核验收。已执行固定测试图和固定 probeId：

- probeId：`71cde990-3a06-431b-b13f-90690f2a5fc0`
- acceptanceId：`f6d938d899d14c6a68756f17777200070e8eb48ba3ff5588809f9b212fff9803`
- 实际结果 completed / allow；原 scope 上限仍为 18，已用从 10 变为 11。
- 原有两条未决审核记录及全部旧审核记录保留；旧记录摘要与预算表摘要均未改变。
- 仅新增 1 次 ImageModeration，未调用图像生成、文字模型、支付或退款。
- 私有凭据通过现有主机密封凭据在内存中传入短期辅助容器，没有写入命令行或输出。

`renew-startup-review.py` 的 check 为在线只读核查；renew 在载入凭据和调用前写入不可覆盖的意图。发生未知结果时不重新派发，不更换 probeId；只允许读取已完成的同一凭证进行核对。当前这次授权已用完。

## 已执行的受管切换

先将 **现有 0121 / 77dca4f 版本**接入新凭证，使它能实际正常启动，作为之后管理数据库升级的恢复基础。

运行目录：`/srv/ido-mobile-candidate-v1/management-restartable-20260913-v1`。

- 清单：`902d24743268e19712343bf7e79cad4b1cc678065115ce4498b7eaec5810d2ff`
- 安装器：`5a8357e322f467c64afc478c76cb12c588e4330c38ff0a5f8b373bb5690918ec`
- 控制目录：`/srv/ido-mobile-candidate-v1/management-restart-control-20260913-v1`
- 控制交付摘要：`3832b80020c7c9a8ca1b0fb193e3f82abf0cafacff9fabe21b2f31a0ee36a559`

控制流程实际经过 prepared → stopping → start-intent → started → verified → opened。使用同一部署 flock，保留原 journal 历史，进度由 197 推进到 **203 / opened**。六个服务的镜像、现有数据库卷、消费者身份目录及业务配置保持一致；只更新启动器里的审核引用和相应文件路径/摘要。

停机前检查队列和新凭证；关闭入口，停止旧受管服务，切换状态及 systemd 配置，启动一次，通过 API/agent/登录/签名与预算检查后开放入口。`start-intent` 后禁止再次 apply，未知启动结果应使用 finish 核对，不能反复启动或自动回退到使用过期凭证的旧目录。

当前进度完整规范摘要：`abdcc3ecdf036bc7fc3119dc1cda9cee9676a7347a0c6c20620aec6ebf24d718`。
当前 APP HTTPS 再次验证 ready / schemaCompatible，仍为 `77dca4f0c67999447dea45e1221564e50ef692ce` / `0121_display_try_on_v2_candidate`。本次重启没有执行数据库迁移或再次发起审核调用。

## 管理候选已同步准备

重新以以上可重启基线派生管理候选，复用服务器先前获准上传的 Web/身份资产和已经加载的 a510a52 API 镜像，没有重传 87 MB 镜像或构建安装包。

- 候选目录：`/srv/ido-mobile-candidate-v1/management-20260913-v1`
- 82 个公开候选文件已安装并逐项核验；入口保持关闭。
- 新清单：`ea48b99fc5937db9e67ec9046fd7a82af2f48d1ac00b866e7ef399a8add913a0`
- 新安装器：`a306e6f1d5d96423613f0781a55e6d031eeb61274a08832dbe71ad1bb26b94c9`
- API 源码仍为 `a510a52c08cd51b2e69dc367523cf200d86aea96`，包含 30 分钟订单过期调度和支付宝查询响应兼容修复。
- 首个平台账号计划文件摘要仍为 `e9b3dda6560c5cf8d31410398d6cd677fb27c83ae16859234a828ea57343ae2b`；username 为 ido-platform-admin，没有重新生成 subject 或写入密码。

第一次准备因把用户 SCP 暂存文件当作 root 安装文件校验，命中 AI_DEPLOY_UNSAFE_FILE；没有执行服务变更。随后使用固定归档字节数/哈希和同一普通文件快照校验用户暂存文件，再通过原严格 root 写入器安装派生文件。未放宽已安装运行文件的权限检查。

## 验证与剩余边界

22 项 Python 测试通过，包含真实公开运行配置的逐字段保留、父文件篡改拒绝、历史进度变更拒绝、未知启动不得重复 apply，以及续验预算/历史记录保护。真实重启、六服务检查、HTTPS 回读和服务器候选核验均已完成。脱敏回执见 [验收数据](./ADMIN-restart-and-preparation.json)。

还需完成针对 **revision 203** 的管理 schema 切换/恢复执行器、停止写入后的最终双库备份、0121→0123 迁移、独立店铺/平台 realm 和平台管理员启用，以及 APP 封禁/额度/审核等回读联调。原有一笔未付款测试记录仍 pending/query dead_letter，未直接更改其支付终态。

目前管理账号尚未创建，30 分钟未支付自动取消仍未在线启用。此前绑定 revision 197 的操作器和旧管理清单不能用于当前正式切换。新审核凭证同样只有 24 小时有效期，下一次真正停机前必须检查，而不是据本记录假定仍有效。
