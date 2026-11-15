# 0149 API 宿主镜像装配

本段补齐 C 执行包里的 API 构建入口：同进程重新认证原发布来源，读取原 API 及其父镜像，从同一父镜像生成 0149 候选，保持原层数和启动配置，并执行原自检和完整迁移账本读取。尚未在服务器运行，也不是完整执行包或 D 整包验收。

## 固定输入与执行行为

- 服务源码固定为 `5b8f22741c25ff07b4ed0a75aa5667d47695ba01`，原版本为 `3b34e5c7dfa5665bcf90ba42358bad9dc510f546`。`export_host_api_inputs.py` 只读取提交中的普通 Git blob；三个依赖文件与原版逐字节相同。713 个输入文件封存在 `api-image-inputs/api-candidate.json.gz`，压缩包 SHA256 为 `c25a8dca403944565563b6f11534602b638b9e89e8cdcd7c7a5211d0533c11a1`。
- `host_api_image.py` 仅接受 `build-api`，要求隔离模式 Python、Linux root、固定主机名、本机 Docker socket。它先从 root 所有且不可被组/其他用户写入的普通文件加载固定摘要源码，再调用原 `host-baseline.py.authenticate_details()`；不接受粘贴的 JSON、其他主机或测试夹具参数。
- `api_image_context.py` 保留原发布嵌入的全部 COPY 文件，覆盖新提交中变化的服务器源码、完整 shared、原 scripts 及四个迁移/政策操作文件。仅调整原校验器里的 0149 格式及 daily30 断言，原业务回归继续执行。没有依赖安装命令。
- 新候选仍从原父镜像构建。构建后严格检查父层前缀、与原镜像相同的层数、Linux/amd64 和完整 Docker Config；Config 只允许两项源码标签更新。实际服务器若不满足同层数条件，必须拒绝，不能用本地结果豁免。
- `api_image_build.py` 重新核对来源、当前 API 容器绑定和 Docker engine ID；使用唯一 tag、禁拉取/禁网络构建及限时限量日志。两次离线探针使用只读根文件系统、非 root、无网络、无 capabilities、禁 healthcheck；原镜像不能隐式创建 Volume 或触发 OnBuild。
- 原镜像综合自检包含 `verifyExtensions`、鉴权和 checkout 等原校验。另一个探针读取完整 137 项账本，最后一项必须为 `0149_ai_experience_admission`。没有连接业务数据库或执行迁移。

## 回执与失败边界

每次构建在 `/var/lib/ido-launch0149-api-build-<uuid>` 新建私有作业目录；tag、build、探针均先记意图。成功保留候选镜像、父 tag、账本和回执，供后续完整装配器绑定。探针容器在确认归属与退出状态后删除。

失败保留作业与未知结果，不自动重试构建，也不推断 Docker daemon 已撤销工作。超时只终止并回收前台客户端；可能遗留的 daemon 结果需按原意图核查。当前没有声明断电恢复、连续锁保护或自动失败恢复已完成。

构建前后的来源认证属于多次快照检查，后续完整控制器仍必须在维护阶段重新认证并绑定这些输入。此入口不会停旧服务、改 systemd、写数据库、发布 daily30 或开放流量。`deploymentReady` 始终为 false。

## 实际验证及限制

证据入口为 [api-image-validation.json](api-image-validation.json)，原始日志在 `api-image-evidence/`。

1. 正式目录 Linux 测试 39/39、零跳过，覆盖来源漂移、远程 builder、层数/Config 改变、隐式 Volume、未知构建结果、探针失败、账本缺失、输出/超时上限及 root 文件的链接、权限、大小和摘要边界。
2. 正式目录真实 Docker 构建通过：本地父镜像 41 层，旧/新候选均 43 层；完整 Config 仅源码标签变化，原综合自检及 137 项账本通过。候选/旧夹具镜像、临时 tags 和容器均按本轮归属清理，原父镜像保留。
3. 本地演练显式替换了宿主认证、运行中 API 容器和原父镜像。其旧容器只运行无业务定时器。它不证明真实服务器 API 的 3→4 层构建、服务器依赖内容、完整 writer 控制或生产主机认证已运行。
4. 首轮真实构建在整份 image inspect 相等比较处拒绝，原失败和后续人工归属清理记录保留。该轮未保存逐字段旧 inspect，不能声称已定位具体变化字段。最终改为比较内容寻址 ID、完整 Config、RootFS 和平台；其他 Docker 管理字段单独记录，相关不可变字段篡改仍拒绝。两次后续实际构建通过，失败未改写为自动恢复成功。

本轮 Git 基线为 `c655bd6dfa5bfbe3c3c13c3b576cb652e548d234`，检查点 `codex/launch0149-host-images-before-20261115-v1`。回退仅针对本轮选定源码；不能据 Git 回退声称已撤销宿主镜像或任何数据库状态。服务器命令继续由用户执行（仓库 R3），当前没有提供单独上线指令。

下一步只接 Agent 受控归档、已有单层重建组件和候选构建，然后再与生产来源、写入方及独立恢复材料汇总到完整 C/D。已通过且未改变的业务发布长时演练本轮没有重复执行。
