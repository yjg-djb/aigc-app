# 有界镜像归档核验组件（本地验证）

本组件为后续宿主 Agent 低层重建准备归档事实，不是压平器、镜像构建器或服务器执行入口。未修改既有发布器，未执行服务器操作。纯解析器不会提取文件、加载镜像、启动容器或访问 Docker；本地验证器的 `docker image save` 会写入私有临时目录，不能称为宿主无写操作。

## 接口与证据范围

`archive_inspector.inspect_archive(open_archive, binding, limits=None, cancelled=None)` 接收已打开的可寻址二进制文件与同进程提供的绑定。绑定包含 `imageId`、linux/amd64、按顺序的 diffIDs、完整运行 Config 的规范 JSON 摘要，以及 `ArgsEscaped` 是否存在和其布尔值。解析器不把外部 JSON 认证为当前部署来源；未来宿主入口必须在同一进程重新认证原发布链、实际容器及镜像，并安全持有自己的归档文件。

Docker 29.1.3 的 containerd 存储实现以目标 descriptor 摘要作为 inspect ID。因此 `daemonImageId` 可以是 index 或 manifest，必须与配置文件的 `configDigest` 分开。解析器从 OCI 导出索引中的固定 ID 根沿 descriptor 链选择唯一 linux/amd64 manifest，再核对 config 和各层；经典 Docker 归档则以 config 内容摘要绑定 ID。官方实现见 [image_inspect.go](https://github.com/moby/moby/blob/docker-v29.1.3/daemon/containerd/image_inspect.go)。

本地固定 ID 导出不使用 `--platform`：该版本 exporter 在只指定一个平台时会改用平台 manifest 作为导出根。选定平台在解析阶段核对；不声称验证了未选择平台的完整内容闭包。参见 [image_exporter.go](https://github.com/moby/moby/blob/docker-v29.1.3/daemon/containerd/image_exporter.go) 和 [Docker save 文档](https://docs.docker.com/reference/cli/docker/image/save/)。

支持经典 `manifest.json`、OCI layout，以及 OCI 与 Docker 兼容清单共存的导出。校验存在的 SHA256 blob 名称、descriptor 大小与摘要、完整 Config 摘要及字段存在性、层顺序和解压 tar 字节的 diffID。OCI 规范区分压缩 blob 摘要与解压后的 diffID，见 [config 规范](https://github.com/opencontainers/image-spec/blob/v1.1.1/config.md) 和 [layout 规范](https://github.com/opencontainers/image-spec/blob/v1.1.1/image-layout.md)。

`allDiffIdsVerified` 仅表示所选 manifest 的全部层已解码并匹配绑定，不代表文件树等价、依赖一致或可压平。所有结果保留 `fullFilesystemEquivalenceVerified`、`dependencyFilesVerified`、`flattenReady`、`buildReady`、`deploymentReady`、`hostArchiveVerified` 和 `serverImageEquivalenceVerified=false`。

## 流式与不支持形态

底层实际读取块不超过 64 KiB；gzip 请求更大块时返回短读。tar 扩展头在分配正文之前检查长度，不调用 `extract` / `extractall`。输出只含摘要、数目、固定分类及允许的布尔值，不含 Config、环境变量、文件名清单、链接目标或文件正文。

普通文件、目录、symlink、hardlink、whiteout、opaque、PAX/GNU 长名均作为扫描事实记录，不应用层。层内重复路径、xattr、特殊节点、未能确定的硬链接关系等明确标为尚不支持的特征；不把这些特征称为镜像内容不一致。外层重复路径、逃逸路径及链接造成的歧义拒绝处理。非 UTF8 名称与稀疏格式可能在继续解压摘要核对后保留“不支持完整扫描”；未知压缩算法不解码，也绝不报告 diffID 已验证。语义依据见 [OCI layer 规范](https://github.com/opencontainers/image-spec/blob/v1.1.1/layer.md)。

默认本地限额：归档 1 GiB、累计解压 4 GiB、512 层、外层 8192 个头、单层 250000 个头、单层路径总量 16 MiB、单路径 4096 B、JSON 4 MiB、扩展头及累计扩展映射 256 KiB、10 分钟。当前库调用者可以覆盖这些参数；它们不是不可调高的宿主安全门禁。未来 host 入口必须固定或收紧，不允许用户 JSON 调高，并另行设定进程资源与容量预留。这些默认值不证明宿主磁盘或内存足够。

## 本地验证与资源

- 23 项合成归档回归：经典/index/manifest 根、真实摘要破坏、descriptor 长度、Config/ArgsEscaped、diffID 顺序、白化与链接、重复、PAX、gzip CRC/截断/多成员、未知压缩、非 UTF8、上限与中断。
- 7 项真实子进程捕获回归：成功、超限、超时、取消、非零退出、flush 与 fsync 失败；验证子进程回收和读取线程停止，stderr 不返回。
- 4 项根代理独立回归：内容寻址正确但解压 diffID 错误、累计扩张、实际文件在读取期间更改，以及层内容调换。
- 真实缓存镜像 `sha256:65628631586afd191c189ac0477e3eebd592ba7cca2d18a224fc6c6899859c69`：24 层，归档 158096896 B，OCI index 根/兼容清单、Config、各层 diffID 和扫描通过。前后镜像绑定与源码 pins 一致，私有临时归档已删除。不是宿主 `d614...` 的 167 层证据。

`capture_local_archive.py` 固定本机 Docker Desktop Linux context 与上述不可变缓存镜像，不拉取镜像。它用有界队列收集 stdout、丢弃 stderr，在唯一临时目录中写入，输出真实写入字节数。Windows ACL 只读核对当前属主与 OWNER RIGHTS/SYSTEM/Administrators 权限，不修改 ACL；OWNER RIGHTS 的定义见 [Microsoft 文档](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/manage/understand-security-identifiers)。成功后只删除本次自己的归档与空目录；失败保留记录与本次 scratch，不删除既有实验资产。

开发中保留三类失败证据：`development-v1` 的 gzip 128 KiB 请求适配问题，以及 `real-validation-v1/v2` 的 ACL 检查包装器拒绝（均在 image save 之前、0 字节归档）。后者分别为缺少 OWNER RIGHTS 识别、PowerShell Get-Acl 模块加载失败；修正使用 .NET 只读 ACL 查询，没有放宽实际访问权限。真实成功证据在 `real-validation-v3`，最终测试与冻结摘要在 `validation-final`。

遵循 [经验教训与规则](../../docs/handoff/经验教训与规则.md) 的 R3：服务器操作由用户执行。本阶段没有生成服务器执行命令；本地通过不能替代服务器归档、容量、运行和发布验证。
