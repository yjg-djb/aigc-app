# 创作与社区修复：已构建镜像的服务切换

## 最新执行结果（2026-10-04）

用户回传终态 `creation-repair-live`，后置只读检查 `creation-repair-live-readonly-verified`。新两镜像、源码 `277bd84b02adfa2719cbadf9a448665c9f24b8bd`、manifest、scope 摘要均与本次交付一致；入口已重新开放，四套已有 schema 校验通过，作品长期保存及现有审核保持启用。

截图 SHA-256：`dcc5547ec4a55962a660ad96098c3e31c4ef7f250a9f2c7ba7446e41bb42c149`；可见回执转录在 [上线观察记录](creation-repair-live-observation.json)。本轮仅核对用户截图，没有独立连接主机。postcheck 的 `servicesRestarted=0` 仅指只读检查阶段，不能据此声称整个切换没有重启服务。

本次 `creation-repair-switch-20261004-v1` 已完成并消费，下面的命令和步骤仅保留作追溯，不再次执行。没有恢复旧失败任务或构建新移动包；`deviceAccepted=false`，真实出图效果和新客户端的收藏/主页数据仍待真机验收。

## 原构建证据

用户于 2026-10-04 提交了 `creation-repair-images-ready-not-deployed` 截图，两个角色的离线验证均通过。截图 SHA-256：`2a5b36fafd890b31b06391ee39fe0399f7a013079738af31ca2df44283d0bd8a`。这是用户提供的服务器结果；本地尚未独立连接主机验收。服务器激活命令会重新核对完整收据、构建输入、镜像 ID 和离线验证结果。

业务来源：`277bd84b02adfa2719cbadf9a448665c9f24b8bd`。

| 角色 | 切换前镜像 | 本次已上线镜像 |
| --- | --- | --- |
| API | `sha256:bedddee8eaeebc29679637c8c10bba99d122f7976b1d94105531f336291b7085` | `sha256:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43` |
| Agent | `sha256:5cfda3f9908f6cae1206e21b7af1fa556091fab51be692ef8957588cb09d5304` | `sha256:cd8589a5942f666f0bae55b1edc0fd29afa779503986d993126f1bd6456c4ab1` |

API 修复包括真实收藏数、创作者主页数据和 guide 构图约束；Agent 修复包括普通模板默认单图构图和使用可信候选图进行精修。未重新生成历史失败任务，真实模型效果仍需上线后的实际使用验收。

## 唯一的新操作

- 主机：`ido-staging-app-01`；deployment：`34bcd68236c945dcaa6c181b1d505867`。
- 新操作：`creation-repair-switch-20261004-v1`。旧 `restriction-switch-20261003-v1` 已消费，不重放。
- 切换前目录：`/srv/ido-mobile-candidate-v1/restriction-20261003-v1`。
- 新目录：`/srv/ido-mobile-candidate-v1/creation-repair-20261004-v1`。
- 父 manifest：`aebfffd38ce2cfc9aa8605f7d8691b99657fbabab1a2b3a855d3807ae591c8b9`。
- 派生 manifest：`6a8197ee5ffe86b9a425dbceee22da1bc205086dca739f948fb1c2906245f817`。
- 派生 template：`4cb1d0412351e957b7b6c5735eeb6d830d7c750271e98925fd000d8991f58f17`。
- 本地完整 scope SHA-256：`35a6093953e83a70640c04e86407c71c6c4a1fe1e7348a21f8b6e9302f41fd11`。

复用前次成功封装中经过校验的服务切换、备份、TLS 和健康检查模块；新入口、派生、维护及操作名独立。封装不包含旧 resume/activation 入口或镜像构建代码。全部 90 个公开运行文件中只有 7 个路径和镜像绑定文件改变；环境变量、启动器、价格和 `release_undelivered_v1` 保持原样。

## 执行顺序和回退

1. 核对当前版本、两张缓存镜像、完整构建收据及所有源码输入。派生并验证新的运行目录。
2. 仅检查现有 generation、workspace、saved-work、output-review 四套 schema；缺失或漂移直接拒绝。本次封装的 SQL 内容为空，维护命令只接受 `check`。
3. 核实新旧版本的 TLS 启动读取及证书有效期，关闭新任务入口，确认没有执行中任务，备份数据库，再次核验身份、空闲和 schema。
4. 切换两个服务，核实健康状态和匿名推荐模板访问，再打开入口。
5. 只读核对完成收据、实际容器、挂载、环境变量和 schema。只有全部通过才报告 `creation-repair-live`，且附带 `creation-repair-live-readonly-verified`。

新服务启动或健康检查失败时，既有流程只尝试一次恢复绑定的旧版本，不恢复旧数据库。旧版本也必须通过现有 schema 和健康检查才重新开放；恢复失败时保留关闭状态与收据。即使成功恢复旧版本，激活入口也不会冒充新版本上线成功。

`outputReviewEnabled=true` 和 `savedWorkRetentionEnabled=true` 在成功及回退路径均保留。长期保存仍由已存在的 saved-work schema 与保存逻辑保证，没有虚构新的开关。

命令会占用短暂服务切换窗口，不执行 DDL、历史补偿任务或模型调用，不构建镜像或移动安装包。不自动重复执行；返回非成功状态时保留输出和现场以定位失败阶段。

## 本地验证与交付

- 新派生/切换/维护/激活/封装检查：单批次 **195 项通过，0 跳过**，Ruff 通过。
- 首次整批运行因 Windows 公共 pytest 临时目录权限产生 52 个 fixture 错误；改用工作树内新的独立 `--basetemp` 后完整重跑通过，未改变测试或产品判断。
- 真实本地旧成功封装和新构建封装均按固定 SHA 解包，未执行其历史入口。实际组装 control → workspace → 新适配层 → trust，完整 scope 与持久化授权边界一致。
- 使用旧公开运行快照重现当前父 manifest/template 后派生新运行文件，复核仅 7 处文件变化，环境变量逐字保持。
- 新封装共 17 个模块，解压结果及每个模块摘要均复核，Python 语法和 heredoc 起止标记通过。
- 本地证据：`.tmp/creation-repair-activation-rehearsal-20261004/evidence.json`。这些是本地与合成生命周期检查，不是线上执行成功。
- 脚本：84,403 字节，SHA-256 `246aa5065a138a1e0280eeb85dd9665aa4f7cf04d5a9b837b04cbf4acf96a8db`。
- 完整执行命令：84,489 字节，SHA-256 `acd29b665dd376d3fd1b0b2ca40ea84d842ec93947bb37cb68377051d0a5552c`。

提交后运行 `ops/designer-workspace/prepare-creation-repair-activation.py`，输出 `.tmp/creation-repair-activation-<工具commit>/RUN-CREATION-REPAIR-ACTIVATE.txt`。本次已执行成功，该文件不再重放。prepare 本身只创建本地交付文件，不连接服务器。

当前旧移动安装包中的硬编码收藏/主页横杠，需要之后经用户授权的新安装包。此服务端操作不表示客户端升级或真机验收完成。
