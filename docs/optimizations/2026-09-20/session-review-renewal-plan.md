# 当前管理版本的审核续验与启动绑定方案

状态：本地派生和校验完成，未批准执行、未调用审核、未上传或部署。这里的审核证明属于图片内容审核服务的启动准入，与支付宝 SDK 已到期的内部体验例外无关；后者保持原样。

## 新鲜只读事实

当前启动证明所属 scope 与既有公开范围 `3c7e4d1958aa685771ea9b448481a43c300eb5a790f82bc6f3eee207deeee528` 一致。数据库只读统计：maxCalls=18、used=12，其中 completed=10、uncertain=2，过去 24 小时有效 allow probe 数为 0。剩余 6 次仅是账本余额，不是本次调用批准；两条 uncertain 不删除、不重放、不返还额度。

计划至多新增 1 次阿里云内容审核 ImageModeration，沿用当前范围、18 次总上限、区域/策略和既有固定测试图片。输入来自当前已验真交付 operations/ai-digital-model-v1.png：1,839,859 字节，SHA256 `079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847`。此步骤可能产生审核费用及供应商临时上传；不调用创作模型或支付。真实调用仍待完整执行器和明确批准。

新 probeId 固定为 `00bcaab9-8079-455d-b817-ffe116cee3c7`，按现有 scope/probe 算法得 acceptanceId `eea063f154921f66f332061acf00c4487434d8877954fa18ba94a8949b3dd711`。这是拟定编号，不代表数据库已有记录；执行前须再次核对不存在，并核对完整原历史、预算、日志和当前绑定。任何并发变化均停止重新审查，不自调计数。调用结果不确定时保持原编号和意图，只读核对，不自动换号再发。

## 可审查的本地候选

新源码派生器：[derive-session-review-runtime.py](../../../ops/mobile-candidate/derive-session-review-runtime.py)。固定输入当前 management-20260913-v2 清单 `d814700ff464f393686a180b83a0bd6765cc3c3ee8230eef6f293a73909fb150` 和安装器摘要，逐项验真全部 80 个清单文件。连同清单和受限安装器共 82 个公开文件。

派生目标目录固定为 `/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1`，仅为将来受控部署的拟定路径，本轮未创建远程目录。两个 api-start.mjs 换用新 probeId；配套路径、启动器摘要、runtime 模板摘要和清单随之更新，共 11 个文件变化。保持镜像、0123 schema、全部业务开关/配额、管理集成及原 reviewAcceptanceRenewal 历史元数据；单独新增 sessionMaintenanceReviewPreparation 描述。派生 deploy.py 的 CLI 仍明确拒绝直接执行，不能以它运行历史迁移或启动。

固定派生结果：

| 文件 | SHA256 |
| --- | --- |
| ai-deployment-manifest.json | 8913f216239d98a23c3c7c8db24c7b7be0e9941f8956311b2ae9cfbf6a857378 |
| runtime/linux-runtime-template.json | fc57d69b9117afbd80619aa454311f470c9929302cec76158c0e63bd206ce484 |
| deploy.py | 342b183fcfd0b47b4d8a7fbdd8513bc8a1ed191e95df8979a47b17ed5b179d66 |

校验脚本：[check-session-review-derivation.py](../../../scripts/check-session-review-derivation.py)。对本次从服务器只读取得的公开快照运行：重复派生结果完全相同，82 个源文件分别被篡改均拒绝；核对镜像、schema、管理集成、历史审核描述和调用限额不变。派生 Python 文件全部编译检查通过，API 启动器 Node 语法检查通过。结果见 [离线证据](./session-review-derivation-evidence.json)。这些是实际当前源码的离线校验，不是 82 项线上验收或重启测试。

## 执行前仍须完成

1. 准备绑定当前管理控制链的续验执行器：复用已有部署锁，先写不可覆盖的持久意图再读取密封凭据或派发，严格限制一次审核；失败/未知结果只核对原意图。不得直接重放 9 月 13 日或 9 月 16 日的旧脚本。
2. 准备与演练当前版本到上述固定候选的切换和失败恢复。新证明必须与新启动器绑定，单独成功审核不会自动更新运行中的配置。旧绑定已过期，不能把启动旧版本当作可行回退；证明无效、额度变化或恢复路径不足时，不关闭服务。
3. 将审核证明的新鲜度、允许的维护时长及恢复余量纳入会话维护启动前提。完成上述准备后，才能向用户提交具体一次审核及维护窗口供批准。不要现在先消耗一次审核，再等准备工作导致它过期。

本轮没有解决完整操作层、隔离恢复演练或跨日验收；登录 30/90 天未应用。后续 0138 业务升级也不包含在这份同镜像、同 0123 的启动证明更新中。
