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
