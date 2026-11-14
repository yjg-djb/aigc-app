# 镜像最终可见树索引：本地组件与边界

此组件将通过内容寻址核验的镜像归档投影为私有 SQLite 索引。它不提取文件正文、不生成单层 tar、不生成压平镜像、不部署。实际验证对象是固定本地 24 层缓存镜像，不是服务器 167 层 Agent；`flattenReady/buildReady/deploymentReady/hostArchiveVerified` 始终为 false。

## 输入、输出与可信范围

`archive_tree.project_archive(source, binding, workspace, limits=None, archive_limits=None, cancelled=None)` 使用已打开的 seekable 归档、同进程得到的镜像绑定以及调用方独占的空工作目录。`archive_inspector.py` 增加私有 `event_sink`，复用 09 的摘要、大小、diffID 和文件身份检查。事件只含元数据、正文摘要与解压流偏移，不含正文和 Config。

成功产生 `tree.sqlite`、规范可见树摘要、数量及安全报告。私有数据库内有路径和链接目标，不能直接公开；`iter_records()` 也是私有验证接口。公开报告中的 `parserFilesWritten=0` 只描述解析器本体；外层明确 `privateIndexWritesAttempted=true`。SQLite 写入不是业务数据库写入。

只有整层 diffID 和扫描均通过、无不支持特征，才提交该层；只有全部归档身份和层数复验通过，才产生成功报告。数据库的 `finalized` 标记不是新权限。包括最后 COMMIT 成功而响应丢失在内，失败工作区不能自动复用；所有结果均标 `workspaceReusable=false`、`persistedFinalizedFlagIsAuthority=false`。

组件检查工作目录末端及文件身份，SQLite 按字符串路径重新打开文件；**它没有提供 dirfd 绑定的全路径安全能力**。调用方必须保证所有祖先安全、目录私有、独占且同进程持有。当前 Windows 本地 runner 用 Python tempfile 新建私有目录并只读核验 ACL；Linux 要求末端为当前 euid 的 0700 目录。未来固定宿主入口还需实现其自己的安全目录、固定镜像认证、系统资源及执行身份门禁，不可将本库当作该入口。

## 层与元数据语义

每层先将事件存入磁盘，再将 whiteout/opaque 只应用于下层树，最后按 tar 次序应用普通事件。目录覆盖目录保留子项并更新属性；其他覆盖解除旧路径，再建立新对象。删除使用 BLOB 字节区间，不用 SQL LIKE，因此 `%`、`_` 不产生通配符意义。

硬链接在建立时绑定 inode。覆盖或删除一个路径不会删除其余别名；两个内容相同的独立文件仍是两个 inode。首版仅支持本层已经出现的普通文件目标，并要求链接头与目标的权限、UID/GID、mtime 完全一致。前向、跨层、特殊类型或元数据不同的链接拒绝；不模拟未知引擎行为。`hardlinkCount` 仅计最终可见路径别名，并不等于 OverlayFS 的原生 `st_nlink`。

符号链接目标原样记录，不跟随。穿过符号链接祖先、缺少可确定目录、重复路径、未知 PAX、xattr/ACL、特殊节点、稀疏、非 UTF8 等形态仍拒绝；不把“不支持”改写成镜像损坏。UID/GID 严格解析；mtime 使用精确十进制到纳秒，超出范围或精度拒绝，不四舍五入。

真实引擎发现并修复了目录时间缺口：普通子项新增/覆盖/删除、whiteout、opaque、类型替换和链接操作会改变父目录 mtime。若受影响的非根父目录在该层没有显式目录 header，就返回 `TREE_PARENT_MTIME_UNRESOLVED`，不能沿用旧时间。header 可在 tar 后部；目录对目录的纯属性更新不要求其父目录 header。根目录记录仅代表归档 header，不代表运行时根挂载点属性。[OCI 层语义](https://github.com/opencontainers/image-spec/blob/v1.1.1/layer.md#applying-changesets)、[Docker 29.1.3 中目录时间延后恢复](https://github.com/moby/moby/blob/docker-v29.1.3/vendor/github.com/containerd/containerd/v2/pkg/archive/tar.go#L287)

## 资源限制

默认跨层 100 万事件、128 MiB 路径与链接字节、25 万最终路径、SQLite 主文件 512 MiB、rollback journal 520 MiB、600 秒；单独继承 09 的归档、解压、头部和 JSON 限额。SQLite 使用固定索引、禁用 mmap/automatic index，以避免不受控的临时排序。

`cacheKiB=32768` 只是 SQLite 页缓存预算，**不是进程 RSS 硬上限**。解析器集合、JSON、Python 对象、SQLite `temp_store=MEMORY` 等仍会分配内存；当前库没有 OS 级 RSS/cgroup 硬限制。磁盘和时间是各自的检查边界，不能概称“硬内存上限”。本地库参数可覆盖；未来宿主入口必须固定或收紧，不能接受用户 JSON 任意调高。归档、索引、日志、未来 payload/tar 和 daemon 导入占用必须分别测算。

取消、超时、预算耗尽及 I/O 错误会拒绝完成。旧归档和源码 pin 的身份核验不能替代实时宿主容量检查。

## 独立验证与已知差异

真实本地缓存镜像为 `sha256:65628631586afd191c189ac0477e3eebd592ba7cca2d18a224fc6c6899859c69`。24 层、归档 158096896 B、累计展开 423181824 B、15261 个事件、最终 14801 路径。最终源码还须在冻结证据中重放确认；旧版本成功证据原样保留。

运行时独立探针对照 14795 个静态路径；少的 6 个固定静态项是根、`dev`、`etc/hostname`、`etc/resolv.conf`、`proc`、`sys`，分别受根挂载、设备/虚拟文件系统或 Docker bind mount 接管。探针还先验排除 Docker 的 hosts、`.dockerenv` 等注入项，不根据读取失败动态扩充排除名单。运行时新增 `etc/mtab`，且 `etc`/`etc/mtab` 时间由容器创建改变；同一原镜像两次独立运行验证该差异。故 `rawTreeEqual=false`，只能称限定范围内归档字段、内容和可见别名拓扑匹配，不能称全部 lstat 或全文件系统等价。

纯合成后续层使用独立引擎验证 late opaque、硬链接别名覆盖、SQL 通配符路径隔离、目录/文件替换、symlink、相同内容独立 inode，以及实际 load 后 `ArgsEscaped=true` 和完整 runtime Config 摘要保持一致。原 fixture 缺目录 header 的两个 mtime 不匹配已保留，并增加七类原输入拒绝红绿回归；没有为通过而忽略此差异。

另有一个精确记录的合成现象：下层 a/b 为硬链接，上层替换 a 后，b 保留旧内容且只有一个可见别名，原生 `st_nlink` 仍为 2。oracle 按可见 `(dev,ino)` 分组验证拓扑，并单独严格记录此预定义差异；任何其他未解释差异仍拒绝。该现象与 [OverlayFS 的上下层遮蔽](https://docs.kernel.org/filesystems/overlayfs.html#upper-and-lower) 一致，但未核本机所有 kernel/mount options，不把机制推断当作宿主证明，也未批准未来压平改变原生 nlink。

本地 runner 禁止拉取，固定 Docker Desktop Linux context，缓存镜像 ID；临时容器断网、无宿主挂载、只读根文件系统、明确资源限制。只加载有本轮标签的合成 fixture，结束核对归属后删除本轮容器及 fixture 镜像。归档/index 会写私有 scratch，不能称整项无写入。实际清理结果、进程退出码、源码 pins 和失败版本见 12 证据。

## 可复跑入口

在这组源码的同一目录运行：

```text
python -I -B test_archive_inspector.py
python -I -B test_capture_local_archive.py
python -I -B test_archive_independent.py
python -I -B test_archive_tree.py
python -I -B test_archive_tree_independent.py
```

前三个归档/捕获相关入口包含 09 原 34 项回归；新增 stdin 文件捕获用例另计。独立树测试不依赖本实现的 fixture 构造器；引擎证据与这些期望值测试分开报告。固定 Windows 本地真实验证 harness 是 `run_real_projection.py` 和 `run_engine_validation.py`，使用独占新目录、不可覆盖旧证据；不是宿主命令，也不能直接复用旧失败目录做自动续跑。

遵循 [经验教训与规则](../../docs/handoff/经验教训与规则.md) R3：服务器操作由用户执行。本轮没有服务器入口、压平器或正式 builder。
