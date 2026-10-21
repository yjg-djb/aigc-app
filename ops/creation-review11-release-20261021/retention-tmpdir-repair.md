# 第10轮定时清理：临时目录修复准备

## 已有证据

- 用户日志截图只有一条 `OSError`：UTC `2026-10-20T20:22:06.468412+00:00`，即北京时间10月21日04:22:06。原日志没有 errno、失败路径或堆栈；见 `observed-retention-journal.json`。这不是第11轮发布失败，也不能仅凭退出1断言历史清理是否删除了数据。
- 已发布第10轮封装的原脚本 SHA-256 为 `f7f11637eac493efae0b4ce069423479252d707a3f3df7fa07f263cae6deac4b`，其中公共 `deployment-common.py` 为 `087c757c62e93992b041b44af16ebe4730d073e9900d6f4d0dd48fb1972c7e07`。
- 真实公共 `docker()` 在调用 Docker CLI 前，先执行 `TemporaryDirectory(prefix='ido-ai-docker-', dir='/run')`。定时服务采用 `ProtectSystem=strict`，仅允许写入 `/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867`。
- 在本地缓存Linux镜像、只读根文件系统、禁网及禁止拉取条件下，真实函数复现 `OSError / errno=30 / EROFS`，尚未到达合成命令传输层。将临时目录定向可写的私有目录后，能到达合成传输层，目录为0700，成功及异常路径均清理临时目录并保留父目录。这里没有执行真实Docker命令或清理SQL。

## 最小候选修复

只把维护封装中公共 `docker()` 的临时目录参数从 `'/run'` 改为 `PRIVATE`。不放开整个 `/run`，不修改systemd unit及权限限制，不改运行目录、镜像、数据库结构、清理SQL或30/90天保留期。临时目录是Docker CLI的配置目录，不是容器挂载。原helper并不创建config.json，测试不宣称已验证真实CLI创建的配置文件。

`prepare-retention-tmpdir-repair.py` 从已提交且摘要固定的第10轮公开封装读取代码，校验外层脚本及全部内部文件摘要；仅变更该表达式及相应封装摘要、修复来源提交。输出候选 `maintenance.py` 和公开 `repair-manifest.json`。候选只用于维护入口，不覆盖已发布公开运行目录中的common或旧 `run.py`。

检查点 `codex/checkpoint-retention-tmpdir-20261021` 指向 `ef9462de5f0c2ef0fb96efc13b83dfaa1ecfcdc7`。本轮仅完成本地准备，`installed=false`、`rolloutReady=false`。

## 本地验证

21项定向测试全部通过，无跳过；Ruff `E,F,I,UP,B`（100列）通过。覆盖真实EROFS复现、合成传输下0700私有临时目录及正常/异常清理、其余22份封装文件不变、内部摘要、外层字节变更范围、已提交输入与不同输出拒绝覆盖。根代理复验仅只读挂载本轮工具目录和第10轮公开父归档；缓存镜像禁网/拉取、只读根目录，容器 `/tmp` 为临时可写。没有进行真实Docker CLI或数据库清理验收。

诊断命令经Bash语法检查、内层Python编译及独立只读审查通过。它只读取维护文件，不执行其中代码。

## 固定候选产物

工具提交 `39b09227d344c52cfb43e08d7da7980337dfce3c`；候选位于 [交付目录说明](../../deliverables/creation-review11-release-20261021-retention-repair-v1/README.md)。`maintenance.py` 共127444字节，SHA-256 `c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2`；公开manifest SHA-256 `019b0c6606d97658092c28579630da105a96baff9db5e4352b86ff12668d3ad8`。

已执行真实Git输入导出及第二次相同输出核验，独立解封确认其余22份内部文件逐字节保持，外层及全部内部Python编译通过；没有执行候选代码。这些仅是本地产物证据。

## 线上诊断已收到

用户新截图记录于 `observed-retention-filesystem.json`：固定原维护脚本摘要匹配、`matchesOriginal=true`、`runReadOnly=true`、`privateReadOnly=false`。这证实同等关键隔离条件与离线复现相符；不是历史errno追溯或清理恢复验收。临时诊断未执行维护。

## 安装工具及恢复范围（服务器尚未执行）

`install-retention-tmpdir-repair.py` 在固定主机、root、原PRIVATE 0700约束下，共用已有root/0600/单链接/空文件维护锁，以非阻塞独占flock持有。两次替换前观测要求清理服务inactive或failed、MainPID=0，service/timer字节固定、无dropin/待reload，timer仍active/enabled。它只调用 `systemctl show`，不停止或启动timer，不重启应用服务、不触发清理。

安装仅接受原脚本或已验证候选摘要。在内存由固定原脚本重新封装，一定要得到相同候选SHA才可写入；gzip或zlib差异导致摘要不符时直接拒绝，不按“内容等价”放行。Python 3.12.14 / zlib 1.2.13缓存Linux镜像已独立验证与候选完全相同。

原脚本备份为同目录 `maintenance.before-tmpdir-repair-20261021.py`（root、0400、单链接），不同已有备份拒绝覆盖。候选经fsync后同目录原子替换，复读核对；生成0400公开操作收据，先记prepared，替换核验后记installed。故障中断可能保留prepared收据或已经完成替换，不能以命令非零推定目标未变；应先核对固定新旧摘要。重复执行按固定内容核验，不覆盖异物。

只读审查修正了读取后atime正常变化引发误拒绝的问题，并保留mode/uid/gid/nlink/size/mtime_ns/ctime_ns及inode校验。锁通过NOFOLLOW描述符持有，不替换锁、progress、complete、runtime、unit或清理SQL。

原维护入口在取锁前已有读取阶段。自然timer若恰好在安装短窗口内启动，可能因锁忙或入口自检而跳过/拒绝当次维护；安装器不保证当次定时成功，也不为消除此窗口停启timer（Persistent可能立即补跑清理）。后续以自然定时结果验收；如需要主动验收，须明确会按已有30/90天规则删除过期数据。

`restore`操作只在同样门禁下用固定旧摘要备份恢复维护文件，保留安装收据和备份；不会恢复已被正常定时清理删除的数据库行，也不回滚应用或数据库。安装/恢复命令均由用户执行。当前没有安装成功回执，`rolloutReady=false`。

## 安装器离线验证

独立审查及根代理复验：新增23项测试全部通过，无skip；安装器及测试Ruff `E,F,I,UP,B` /100列通过。覆盖真实转换与候选逐字节一致、真实flock、原子替换/备份0400单链接、安装/重复/恢复、prepared/installed/restored收据JSON、错误主机/锁忙/任务运行/摘要变化/符号链接/硬链接/所有权/权限/atime变化等边界。

测试仅使用固定公开父归档及候选、`/tmp`内合成目录和systemctl-show合成响应；缓存Linux镜像禁网/拉取、根目录只读，`/tmp`临时0700。测试没有使用真实systemd、数据库或运行维护入口。没有服务器安装证据。
