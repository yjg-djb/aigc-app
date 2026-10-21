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

## 当前下一步

用户在服务器执行 [文件摘要及隔离环境诊断](../../deliverables/creation-review11-release-20261021-diagnostics-v1/02确认维护文件和文件系统限制.txt)。该命令创建并回收一次性systemd诊断unit，使用与清理服务相同的关键文件系统保护；只读取原维护文件摘要及 `/run`、私有目录的只读标志，不运行维护脚本、不创建临时配置、不调用Docker或数据库。会有临时unit元数据，因此不称整个宿主完全只读。

待核对的结果：`matchesOriginal=true`、`runReadOnly=true`、`privateReadOnly=false`。这证明当前文件和同等隔离条件与离线复现相符；不是历史errno的追溯记录，也不是清理恢复验收。若不符，应先解释差异。

## 安装和恢复前置条件（尚未执行）

收到上述结果后才准备可审查的安装操作：固定新旧文件摘要；复核root所有权、权限、单链接与无符号链接路径；持有现有维护锁并核验服务没有运行；保留原脚本和修复记录，再原子替换固定maintenance.py。不得只改内部源码而忽略封装摘要，也不得先执行候选文件来绕开固定入口自检。

替换脚本本身不应触发清理。任何主动清理验收需要明确说明会按既有30/90天规则删除过期记录，并由用户执行。不能用重跑prune获取堆栈或用reset-failed掩盖错误。恢复仅针对已验证的维护脚本，保留证据和业务数据，不自动回滚数据库或运行服务。
