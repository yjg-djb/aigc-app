# 本地单层镜像重建组件（15）

本组件将已认证归档投影中的存活文件收集到有界私有工作区，生成单层 tar 和 OCI 归档。已在固定本地 24 层镜像上完成 24 → 1 往返；这不是服务器构建器，也不授予部署或真实宿主压平权限。`hostReady`、`buildReady`、`deploymentReady` 与 `fullFilesystemEquivalenceVerified` 始终为 false。

## 接口与支持边界

`flatten_image.flatten_archive(source, binding, workspace, limits=None, index_limits=None, archive_limits=None, cancelled=None, *, tag=None)` 接收可定位的已打开归档、调用方认证的镜像绑定和全新空私有目录。同进程创建新索引，不接受先前 passed JSON 或外部索引作为权限。调用方必须认证 binding；纯库本身不认证 Docker daemon。库不调用 Docker、不提取 rootfs、不安装依赖。

第一遍复用 09 的完整内容寻址/diffID 检查与 12 的最终树索引，仅在原 scanner 增加 `image_config(raw)` 和 `layer_source(...)` 两个可选内部 sink 回调。完整 SQLite 文件字节与身份绑定 origin layer/offset，不能仅凭可见树摘要信任偏移。第二遍按原层偏移收集每个存活 inode 一次，逐文件核对 size/hash，并完整读完每个来源层，校验包括未引用尾部的 diffID 后才承认 payload。独立 inode 即使正文相同仍独立；硬链接别名不重复正文。最后输出单层 tar/OCI，再由 12 重新投影比较完整静态树摘要；原归档和索引首尾再次核验。

继承 scanner/tree 的拒绝边界：未支持的压缩、PAX/xattr/特殊文件、含歧义的条目、不能安全解释的链接/白化及缺少必要父目录 mtime header 等不静默忽略。目录 header 可以位于同层变更条目前后。须有显式 root header；否则拒绝。mtime 使用十进制纳秒和 PAX 精确输出，含负小数；UID/GID、mode、symlink target、可见硬链接拓扑按受支持投影重建。未知或未支持输入不等于原镜像损坏。

runtime `config` 字段的存在性和值完整保留，包含 `ArgsEscaped` 的 absent/false/true 区别；不填默认 false。未知 runtime 字段、非空 VOLUME/ONBUILD 等拒绝，不丢弃。源完整 config document 复制后，仅 `rootfs` 与 `history` 有意改为单层 diffID 与本地重建记录，报告列出两项变化。输出不披露 Env/Config 原文。OCI tag 使用规范 `docker.io/library/...` 注解，范围仍仅 `ido-flat-local:` 本轮唯一标签。

## 根目录与 native nlink

静态 root archive header 在往返中精确一致；容器运行时 root mountpoint 的元数据未比较，不能据此声称整个文件系统完全等价。原生 overlay `st_nlink` 可能包含被上层遮蔽的下层别名，不能直接用可见路径数量代替。12 的合成例曾观察到 visible=1/native=2；该事实不构成本阶段或宿主容许改变 nlink 的批准。

本次固定 24 层原像及重建像的实际观察集合中，native nlink 均等于可见别名数，且可见 alias groups 一致。此结论仅限本次观察集合。宿主 167 层仍须独立验证，出现差异要拒绝或重新设计，不能沿用本地通过结论。

## 有界资源与文件系统责任

默认库预算：payload 1 GiB、单层 tar 与 OCI 各 1.5 GiB、工作区列举文件 5 GiB、累计读取 12 GiB、累计解压 8 GiB、剩余空间保留 1 GiB、600 秒；按 64 KiB 分块读写，三次扫描共享累计解压预算。写入前估算 payload + 两份 tar 的空间。预算覆盖库过程，不包含调用方先行 save 的输入归档、Docker daemon 存储或运行探针日志。`actualOutputWriteBytes` 是受计数输出流的写入量，不是 SQLite/系统全部物理写入量；`scratchBytesHighWater` 是固定产物文件集合的观测值，不是操作系统磁盘峰值。SQLite cache 不是进程 RSS 硬限制。

本地库允许调用方显式覆盖预算；这些默认值不是不能调高的宿主硬上限。未来服务器入口须自行固定/收紧限制并基于现场磁盘、内存、实际归档测算。当前没有宿主入口。

工作区 leaf 及身份会核验，但 SQLite 按字符串路径打开，本组件不提供完整 dirfd 祖先能力。调用方负责私有祖先与同进程 owned 工作区；本地 runner 验证 Windows ACL，不修改 ACL。失败保留部分产物；`workspaceReusable=false`，不可依据遗留索引 finalized 标记、完整输出文件或丢失响应自动续用/批准。

## 本地结果与局限

固定输入 `sha256:65628631586afd191c189ac0477e3eebd592ba7cca2d18a224fc6c6899859c69`，本机 Docker Desktop Linux 29.6.2 / API 1.55 / linux amd64。宿主 Docker 29.1.3 / API 1.52 和实际 167 层镜像未执行此流程。

v2 独立回执记录：输入归档 158,096,896 字节；静态 14,801 路径往返一致；运行时观察 14,796 路径，和静态可比较的 14,795 路径匹配受选字段。静态六项排除为 root、dev、etc/hostname、etc/resolv.conf、proc、sys，分别对应 root mountpoint/虚拟挂载/Docker 注入挂载；运行探针还明确排除 /etc/hosts、/.dockerenv，且不走 /proc、/sys、/dev 子树。

`runtimeRawTreeEqual=false`：差异只有 `/etc` 与 `/etc/mtab` 的 mtime。原镜像重复创建容器也在相同两处出现此变化，单独报告，没有扩大忽略名单；/etc/mtab 为运行时增加的观察条目。`fullLstatMetadataEquivalenceVerified=false`，未证明 inode 数字、ctime、所有内核/挂载元数据等价。

加载后 runtime Config 精确一致。该真实本地镜像的 `ArgsEscaped` 字段 absent；absent/false/true 的库测试不能替代真实宿主 `ArgsEscaped=true` 往返验证。50 个已安装包、10 项声明依赖、Python 3.12.14、三份依赖文件 pin、既有模块和能力探针在原像/重建像一致。能力探针核对的是已有镜像中的源码与政策，不是新候选应用；未执行默认应用 Cmd，也不表示完整应用启动或线上验证。

v2 库计数：读取 2,511,971,059 字节、解压 1,278,860,288 字节、输出流写入 1,271,539,499 字节、列举 scratch 高水位 1,289,025,323 字节。输入 save 归档及探针日志另计。所有容器断网、无业务卷、无支付/AI 调用；没有新依赖、移动构建、服务器变更。

## 失败、版本与清理

保留 v1 的真实失败：产物生成及 load 成功后，短 OCI 名称注解导致 Docker 29.6.2 的短 tag inspect 查找失败。随后仅在不可变 image ID、完整唯一自有 tag 与 layer 均匹配时按 ID 清理；原失败回执未改写。修正采用规范 OCI 名称注解和 ID inspect，未放宽标签范围。

peer 审查补充了 load 响应丢失边界：load 前登记预期 ID/tag；清理按 absent / exact-owned / conflicting 分别处理。响应不明时即使当时移除了自有镜像，也不声称 daemon 最终已清理。冲突镜像绝不删除。

v2 真往返执行使用了 v1 已完整保存且重新核对 SHA、size 与当前 inspect 绑定的输入归档，索引/payload 全新。执行时 runner SHA 为 `19dd48f8c1787a98e85e1b562e96f1f76573db5b164969eca929e94ee3ff2b6d`，原文快照随 v2 证据保存。最终正式 runner SHA 为 `f5c36b8484ff1a448a6b0001aee46979548688445ec760b65dc56a69a7d7cf1e`，改为每次 UUID 目录、默认 fresh save，无旧私有归档依赖。最终 runner 已实际执行 `--prepare-only`（exit 0），fresh-save 成功/失败接口有纯测试；没有用最终 runner pin 冒充 v2 完整执行版本。

最终 100 项测试：archive 23、capture 8、archive 独立 4、tree 21、tree 独立 14、flatten 16、cleanup/fresh-save 7、flatten 独立 7。每套保留 stdout/stderr/exit code；无跳过。历史 85 项回执保留，不与最终 100 项累加。真实往返和 prepare-only 另列，不计作 100 项。

## 正式目录复跑

所有下列文件位于同一 `ops/launch-release-20261112` 目录；使用已安装 Python。纯测试不访问 Docker：

```powershell
$py = 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'
$ops = 'C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112'
$tests = @('test_archive_inspector.py','test_capture_local_archive.py','test_archive_independent.py','test_archive_tree.py','test_archive_tree_independent.py','test_flatten_image.py','test_local_flatten_cleanup.py','test_flatten_independent.py')
foreach ($test in $tests) { & $py -I -B (Join-Path $ops $test); if ($LASTEXITCODE -ne 0) { throw 'test failed' } }
& $py -I -B (Join-Path $ops 'run_local_flatten.py') --prepare-only
```

不带参数的 `run_local_flatten.py` 才执行新 save、重建、load、受限探针及 owned Docker 清理，会写本轮私有 scratch；不能称无写只读。固定源镜像必须已在缓存，缺失即失败，禁止 pull。该 runner 仅 Windows 本地固定 Docker Desktop endpoint，不接受服务器/任意镜像/任意路径参数。输出日志在脚本同目录新 `local-roundtrip-stage15-<uuid>`，旧证据不会覆盖；成功后仍保留私有文件供核对，清理须校验本轮归属与路径边界。未清理/失败 scratch 不可自动重用。

遵守 [经验教训与规则](../../docs/handoff/经验教训与规则.md)，尤其 R3：服务器操作由用户执行。本阶段不生成或执行服务器命令。
