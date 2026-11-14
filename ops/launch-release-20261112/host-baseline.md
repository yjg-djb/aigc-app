# 0149 宿主基线只读认证

此模块解决的问题是：0149 的后续构建不能把一份用户回传 JSON、截图、镜像标签或本地演练镜像当作生产基线。`host-baseline.py` 从已经交付的 creation v2 发布入口开始，重建它当时应当生成的绑定、维护脚本、完成回执和运行目录，再与宿主保留文件核对。

它只认证历史发布来源和当前磁盘快照。不会构建镜像、启动旧发布入口、切换服务、读取数据库、读取凭据、修改文件或连接网络。成功也始终输出 `liveImagesVerified: false` 和 `deploymentReady: false`。

## 信任起点

固定起点来自仓库原始发布物，而不是本次服务器观察记录：

| 原始发布物 | 固定 SHA-256 |
| --- | --- |
| `deliverables/creation-display-release-20261111-v2/sealed-entry-v2.py.gz` 解压后的入口，4,763,495 字节 | `55e6aed0720b8f7998bf08b6efa0bb4c9effe47ca4718e403f77cfb081f01c7b` |
| 原 quota 发布入口 | `90ff63d76e4e8f3df526246e3b3788fb56599251c46bf5b33e0cdde4933111af` |
| 原 unified 镜像回执，3,075 字节 | `0e789e656d863b67a31e69f05d42479f31638504fe96ccf16615f9a4abc8282f` |
| creation v2 包内完整 API source manifest | `ff5716e814a538decc73d388fe02e57e98a56531ff4173e231b84d67e5462b25` |

当前 API 的 source commit 必须由固定原发布物得出，为 `3b34e5c7dfa5665bcf90ba42358bad9dc510f546`。当前 API ID、运行目录 manifest/template 哈希和回执哈希由真正读取的宿主文件与重建结果共同确定，代码没有硬编码用户观察中的这些值，也没有使用 `LOCAL_PINS`。

## 认证过程

1. 限制为 Linux、root、固定宿主名 `ido-staging-app-01`。读取固定路径的 v2 入口，先检查长度和 SHA，之后才加载其函数。
2. 检查包内代码的编码长度、压缩长度、解压上限、SHA 和资源数量。嵌套 plan、recovery、unified 入口全部从已认证的内嵌字节加载，宿主上的 `switch.py` / `maintenance.py` 从不作为可执行代码输入。
3. 认证原 quota 入口、原 unified 回执和 quota 回执；调用原 `trusted_previous()` 重建 quota 绑定、维护脚本与运行目录 pins。保留原始 `U.prepare()`，不注入替代 prepare。它仍会通过原始安全读取器验证固定 unified 回执。
4. 读取 creation API 回执，检查原发布器声明的 parent/failed lineage、source、labels、proof、ledger、改动路径和操作范围。层数仅为回执记录值，不是当前 Docker 实测值。
5. 使用原 `seal_switch()` 重建 creation v2 的绑定和两份维护脚本。绑定使用原 main 的 `sort_keys=True` 加换行格式，维护脚本逐字节相等。
6. 用原默认 prepare 和纯 derive 路径重建 110 个运行文件，包含 manifest 本身；检查全部字节、文件集合、root 属主、0444 权限、单硬链接和非符号链接。检查所有路径祖先的身份、属主和访问权限。
7. 从已认证的原 `Host.complete_record` 方法重建完整完成记录，再加 creation v2 的固定增量；按原 `Host.record` 的 canonical JSON 格式核对完整字节。不会仅凭“历史成功”的若干字段放行。
8. 再读已观察的文件并复核目录身份，重新枚举运行目录，拒绝期间出现的替换或额外文件。整个结果仍是瞬时快照，不提供持续锁或发布许可。

整个流程不调用旧 `main()`、`build()`、`C.target()` 或只适用于旧发布前的 `verify_previous_refusal()`。没有 SSH、Docker、systemctl、数据库调用或自动重试。

### 两层回执顺序不能混用

quota 旧发布器封存的是 `build()` 返回的插入顺序字典，而磁盘回执使用排序 JSON，因此必须通过原入口的安全 AST 字面量恢复方法保留嵌套字典顺序，再重建完整旧维护脚本。

creation **v2** 已明确修复此问题：原 main 在封存前执行 `receipt = json.loads(receipt_raw)`，所以当前层必须使用磁盘 JSON 顺序。将 quota 的顺序恢复规则直接应用到当前层，会偏离真实 v2 发布算法。回归同时覆盖这两层的不同顺序，以及错误顺序拒绝。

## 固定读取范围

部署 ID：`34bcd68236c945dcaa6c181b1d505867`。

- `/var/lib/ido-ai-deployment-<ID>/ido-creation-display-release-20261111-v2/`：`run.py`、`binding.json`、`switch.py`。
- 同一私有目录的 `creation-display-switch-20261111-v1/`：`maintenance.py`、`complete.json`。
- 同一私有目录的原 quota job/operation：原入口、绑定、两份维护脚本和完成回执。
- `/var/tmp/ido-creation-display-api-20261111-v1/receipt.json`。
- `/var/tmp/ido-ai-quota-api-20261110-v1/receipt.json`。
- `/var/tmp/ido-unified-images-e6a90734c394-r2/receipt.json`。
- `/srv/ido-mobile-candidate-v1/creation-review32-20261106-v1/`：原纯推导器所需公开文件。
- `/srv/ido-mobile-candidate-v1/ai-quota-accounts-20261110-v1/`：manifest 和 template。
- `/srv/ido-mobile-candidate-v1/creation-display-20261111-v1/`：完整 110 文件。

私有目录必须 root:root、0700；私有入口/绑定/脚本/完成记录为 0400；三份镜像回执为 0600；公开运行文件为 0444。路径祖先不得被组或其他用户写入；`/var/tmp` 仅允许其原有 1777 sticky 形式。使用持有的目录描述符和 `O_NOFOLLOW`，拒绝链接、特殊文件和越界路径。

运行目录允许单独的 `admission/` 目录和可选 `admission/open.json`。它是原运行机制允许变化的门禁，不算入 110 个不可变文件；本模块只核验其文件类型和权限，不把它解释为“当前准入已开启”的证据。其他多余文件或目录均拒绝。准入、服务健康、定时任务、备份、磁盘空间由独立预检负责。

## 调用与报告

单独在目标宿主执行的接口为：

```sh
python3 -I -B host-baseline.py authenticate
```

退出码 0 表示历史来源和当前磁盘快照匹配；任何失败退出码 1。失败输出仅包含固定代码或异常类名，不打印原始异常文本、文件内容、回执正文或凭据。

下游同进程接口：

```python
report = baseline.authenticate()
# 或：同一次认证同时取得原完整 API 构建输入
verified = baseline.authenticate_details()
report = verified['report']
original_context = verified['context']  # dict[str, bytes]，154 个原包内文件
```

`authenticate_details()` 的 context 是固定原发布包中的完整旧单 COPY 输入，供后续受约束构建器复用；不包括宿主凭据。它不会写出 context，也不会触发构建。不能把用户提交的 JSON 替代这次同进程认证调用。

报告包括：API/Agent 镜像 ID、API parent、回执记录的 API 层数、原 Agent parent、source commit/source manifest、运行 manifest/template、各发布记录哈希，以及 `observedAt`、`evidenceScope` 和 `continuouslyProtected: false`。公开报告不输出回执正文或内嵌源码。

后续构建器仍须独立确认实际容器 Image、镜像元数据、完整 RootFS 层序列、依赖与源码文件，并在有意义的操作边界重新认证。这里的 root 属主检查与原始包哈希认证，不能代替对实际 Docker 镜像的检查。

## 本地回归

从仓库根运行：

```sh
python -B ops/launch-release-20261112/test_host_baseline.py
```

测试显式使用本地 Docker `desktop-linux` context 和已经缓存的 `python:3.12-slim`，禁止拉取、网络、宿主端口、宿主业务卷。容器 root filesystem 只读，所有模拟宿主文件写入私有 tmpfs；仅为真实 UID/GID 负例增加 `CHOWN` capability。

输入使用两份原始已交付入口，以及现有 `.tmp/live-runtime/live-review32` 的原始公开字节；review32 manifest 和逐文件 pins 必须先匹配。原 unified 回执从原始绑定与封存期望恢复，必须精确匹配历史 SHA。quota/creation 镜像 ID 和发布回执是明确的合成夹具，绝不是服务器认证证据。

覆盖真实默认 prepare/seal/derive 链、110 文件、入口/回执/绑定/双维护脚本/完成回执/历史链/运行字节篡改和缺失、两种回执顺序、实际 Linux 属主权限、符号链接/硬链接、额外目录/文件、读后 inode 更换、压缩炸弹上限和 JSON 重复键。认证期间审计 hook 拒绝所有文件写入和进程启动。

回归成功不代表线上认证已执行；真实宿主仍须由用户运行封存后的只读工具并返回结果。
