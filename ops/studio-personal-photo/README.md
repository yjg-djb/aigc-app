# 本人照片单作品展示兼容更新

基线 `87ef4799a833d74cfaf08ee0375e9d75d9f644fe`，检查点 `checkpoint/studio-personal-photo-image-20261008`。

系统模特已由用户在服务器导入成功，不再重放该批次。当前素材服务镜像为 `sha256:432fbffe7d5fa16ceda838f61edb40d68abed8cf2549006b8395c9b50dcbcdf1`，源码 `7f751dc3d6814ea4025114981e0b8dea9e6a800c`。

## 范围

只移植 `b270e31eeae7b4c18a9d1752e68d2513517d336d` 中 `server/candidates/agent-app-resources.ts` 的一行 resolver 装配修改。配置试穿功能时，单作品展示复用既有 `tryOn.media.resolveModel`，支持系统模特与已审核、未过期、未撤销的本人照片；原服务继续负责用户归属与状态验证。未配置试穿时保留原分支。

重建并校验已交付的父镜像源码摘要，原来 545 个服务端文件仅 1 文件 1 行改变。保留其他 544 文件、依赖、运行配置、发布/素材和 checkout-v2 能力。不迁移 schema，不新增支付行为，不构建 APP。

## 验证

- Python 包装验证 9 项通过，覆盖父包一致性、唯一修改范围、漂移/重复拒绝、输入完整性、镜像层和配置继承、离线隔离及主机约束。
- 重建实际交付源码：完整 545 文件摘要检查和完整模块图、HTTP 启动、优雅退出通过；使用隔离开发环境、无数据库或外部服务凭据。
- 对重建源码运行 `try-on-runtime-configuration.test.ts`：3 项通过，包括 resolver 归属参数传递和撤销错误传播。结合上一阶段 104 项隔离 PostgreSQL 检查；此处不把本地检查视为已上线或真机验收。

## 交付与回退

`prepare-image.py <commit> <destination>` 仅从提交导出，交付摘要在 `image-handoff.json`。服务器 `build-image.py` 验证现有运行目录所有公共文件、父镜像、完整来源；在 `--network=none` 中构建/验证，镜像测试容器不挂载在线数据或密钥。生成的回执以 `photo-compat-image-built-not-deployed` 为成功，不意味着已切换。

此阶段不停止/重启任何在线服务，不修改数据库，不检查/处理订单，不重导模特。服务器镜像摘要只有实际构建后才能确认；收到回执后再准备绑定该摘要的服务切换流程。准备失败时保留线上旧镜像，先看回执，不盲目重跑。源代码回退用 reviewed revert，保留其他工作；后续服务切换仍需明确旧镜像和旧 runtime 恢复，Git 本身不能回退线上状态。

## 镜像回执及服务切换（2026-10-08）

用户终端截图确认镜像构建成功：`sha256:b6d7467e266a422397a23c32d677cac2c14c99b35df47547d015938ce62ea4f9`，状态 `photo-compat-image-built-not-deployed`，服务未切换、数据库写入 0。完整观察记录在 `observed-image-receipt.json`，为用户提供的终端证据，不是本机直接访问服务器。

切换基线 `6c5595b874eae462325f2157deb7666df7304b75`，检查点 `checkpoint/studio-personal-photo-switch-20261008`。新的切换操作只更换 API 镜像和受管理的 runtime 路径；其他服务镜像、环境开关、挂载、数据卷、89 个公共文件的业务内容保持继承。将与 `/var/tmp/ido-photo-compat-image-3504cb7ebf04/receipt.json` 重新核对，分别离线验证父/新镜像，确认当前素材服务完成记录及 readiness 后才关入口。

本机无网络的一次性 Linux 容器验证 16 项、0 跳过：完整父文件篡改拒绝、只改镜像/路径、真实服务用户 release 读取、状态向前/向后转换、锁争用、权限、部分 unit 切换恢复、成功/重复/忙碌/启动失败/健康失败/恢复失败/超时分支。额外复现入口 umask 077，显式设置新公共目录 0755，避免服务用户无法遍历。未连接线上数据或 Docker socket。

切换沿用维护锁和有限时间窗口；关闭入口后再检查空闲，前向启动一次，失败最多恢复旧服务一次。若恢复也失败，保持入口关闭并报告 recovery-required。没有 schema 安装、数据库恢复、订单作废、支付/审核/生成调用或新安装包构建。存在真实在途任务时先停止切换，不隐式清理业务。

服务切换完成以 `photo-compat-service-live` 为准；`photo-compat-restored-old` 表示恢复原服务，不能当作更新完成。用户尚未执行本次切换，APP 真机及新包仍未验收。源回退采用 reviewed revert；服务器回退使用这两个固定 runtime 及镜像的恢复路径，不依赖 Git 重置。


## 回执读取修复 v2（2026-10-08）

基线 `b1b8fd6fc`，检查点 `checkpoint/studio-photo-receipt-fix-20261008`。用户截图显示 v1 作业退出 1、`AI_DEPLOY_UNSAFE_DIRECTORY`。隔离 Linux 实测复现：旧入口第一处 `C.read` 读取 `/var/tmp/.../receipt.json` 时，公共部署目录检查遍历至正常的 root-owned 1777 `/var/tmp` 并拒绝。此调用位于维护锁、运行目录暂存、关闭入口和停服之前。该位置判断来自已交付源码及本地复现，未直接读取远程服务器当前状态。

仅修复入口中固定构建回执的读取。逐段持有目录描述符，禁止符号链接，验证 `/`、`/var` 所有权和权限；仅固定 `/var/tmp` 可在 root 所有且有 sticky bit 时共享可写。构建作业目录仍须 root 所有 0700，回执须 root 所有 0600、单硬链接、普通文件、最多 16 KiB；读取后复查文件和目录绑定，再与已固定的构建结果完整比较。公共部署及私有状态原有校验没有修改；不 chmod 服务器现有目录。

25 项隔离 Linux 检查通过、0 跳过。新增真实 sticky 临时目录复现、符号链接/硬链接/FIFO/错误归属/错误权限/超限/文件及目录替换拒绝、描述符关闭和完整入口至真实 runtime/服务用户校验的测试。前一版 16 项测试覆盖了切换组件，但没有覆盖入口读取临时回执的组合；此次补上该缺口。systemd 和在线服务仍为边界模拟，不能作为远程已切换证明。

v2 使用新的压缩文件名和按源码提交唯一命名的后台作业；保留 v1 日志和交付。运行目录、API 镜像、恢复算法、数据库和 schema 不变，不重新构建镜像、不导入模特、不构建 APP。历史操作目录若已被真正切换占用，仍会拒绝新运行，不删除进度或放开重复执行。最终结果仍须用户回传 `photo-compat-service-live`。


## systemd 回执权限收紧与继续（2026-10-08）

基线 `d8ef9d112`，检查点 `checkpoint/studio-photo-receipt-mode-20261008`。v2 用户截图显示 `PHOTO_COMPAT_RECEIPT_FILE_UNSAFE`；此处同样在暂存和关闭入口前。生成脚本只在调用 systemd-run 的父 shell 设置 umask 077，后台 build.sh 没有设置，Python 回执写入没有显式权限。用原交付 tar.gz 中的真实写入语句复现：在 umask 022 下生成 0644，在 077 下生成 0600。前次测试人为 chmod 为 0600，漏测了真实生产者与消费者的权限衔接。尚未读取远程文件元数据，因此恢复命令必须先检查实际权限，不能仅根据推测修改。

新入口保持默认严格要求 0600；独立恢复动作仅在完整构建回执与已固定内容一致、root-owned 普通文件、单链接、root-owned 0700 任务目录和原 inode 路径绑定均验证后，允许把这一个 0644 文件通过持有的 fd 收紧为 0600；已是 0600 时只核验。其他权限或内容一律拒绝，输出不含敏感内容的元数据。未修改目录权限或通用校验规则。未来构建显式 fchmod 0600，后台 build.sh 也设置 umask 077；这不会重新构建当前镜像。

`prepare-receipt-repair.py` 从提交导出无需上传的恢复命令：校验已上传 v2 压缩包及其解压脚本的完整 SHA，要求 v2 unit 明确 failed/exit 1、实际切换操作目录尚未被认领，创建独占的新恢复作业目录。修正后用原 v2 严格读取器复查，并启动逐字节未变的 v2 切换脚本；新作业按源码提交独立命名，禁止重复启动。原服务、schema、订单、模特、镜像和安装包均不另行修改。服务切换和失败恢复仍由原已验证流程负责。

29 项离线 Linux 检查通过、0 跳过：包括原回执写入在两种 umask 下的真实权限、固定内容匹配后收紧、其他权限/内容拒绝且不改动、无需上传的完整恢复入口、v2 脚本逐字节复用和禁止二次启动。systemd 调度仍为模拟，远程实际元数据与最终启用状态需用户回传。若不是预期的权限差异，停止并保留现场，不自动 chmod 其他对象或重放业务操作。


## 已收到服务启用成功回执（2026-10-08）

用户截图确认回执实际为 root-owned 0644、单链接、1097 字节；内容核验通过后已收紧至 0600。恢复作业 `ido-photo-compat-resume-e8c69a54b69d.service` 返回 success/exit 0/inactive/dead，最终 `photo-compat-service-live`，业务入口重新开放、本人照片 resolver 和素材服务启用，镜像为预定 `sha256:b6d7467e266a422397a23c32d677cac2c14c99b35df47547d015938ce62ea4f9`。数据库写入和 schema 变更均为 0，mobileBuilds 0。完整观察记录在 `observed-service-live.json`。

另于 `2026-10-08T14:19:17.537Z` 独立执行公开只读 `scripts/check-mobile-checkout-readiness.mjs`，health/ready 与 commerce-checkout-v2 检查 passed，公开 releaseSha `a203f32d46aaf85ff95cb9488507e09f2d0ac470`。该值是 API 对外 release 标识，不等同于此次 resolver 移植源码提交；实际镜像与源码由上面的切换回执记录。未执行认证下单、支付或本人照片真机验收，也未构建新安装包。

服务器切换步骤现已完成，不再执行任何旧准备、切换、修复命令。移动端界面和真实相册选择/上传/展示效果仍需包含本轮改动的安装包在真机验收。
