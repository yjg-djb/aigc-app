# A 第二轮：A3 新公开 Linux 运行工具包

2026-09-08，北京时间。本轮完成独立 v2 工具包、真实归档、独立接收和收到代码的 Linux 边界验证。没有安装宿主工具/凭据/服务、执行 Docker/nginx、访问目标服务器或更改旧 DW/DL 制品。

基线 `95c62c1227bc3ae1a92344e6472f736068531cce`，分支 `codex/parallel-a-round2-20260908`。切换前核对仅原50项WIP、完整字节数/SHA/Git状态一致且index为空，再按总控指定命令新建分支；原分支/提交保留。全程未 reset/stash/clean、改Git配置、编辑/暂存冻结WIP、改依赖/lock或复制env。

## 本轮文件与实现

- `ops/mobile-candidate/runtime-kit-v2.py`：新的版本入口、固定23个审定源码记录及包内 `OPERATIONS-v2.md` 文本。
- `tests/ops/test_mobile_candidate_runtime_kit_v2.py`：v2来源/引擎bootstrap专项，复用旧DW归档和文件边界测试。
- `tests/ops/verify_mobile_candidate_runtime_kit_v2.py`：显式新目录组装、独立副本接收、实际收到代码的验证入口。
- 本文 `docs/parallel/2026-09-08/A2-server.md`。

本轮以单个独立提交交总控，完整SHA随交付消息提供。没有公共API/schema、后端API源码/镜像或旧运行模块修改提案。

v2在执行旧 `runtime-kit.py` 接收引擎前，先用nofollow/单链接/有界fd读取和前后身份复核取得字节，仅允许CRLF→LF，再比对由审定Git blob产生的固定大小/SHA256。只执行已核验的内存字节，在新的私有module namespace中绑定v2清单/说明；旧工具、旧pins和旧归档不修改。直接调用包内v1工具仍代表DW，说明要求使用v2入口。

复用DW的精确文件集合、逐文件大小/SHA、规范USTAR、固定上限、不解压任意路径、不接受链接/PAX/重复/额外/特殊条目/非规范metadata/截断/尾随内容、仅创建新目录和xb归档机制。接收与验证不导入运行payload。发生写失败保留本次不完整新目录待审，不自动清理或覆盖恢复。

23个payload条目分别记录 `sourcePath`、Git blob SHA1、正规化LF字节数和SHA256，来源均为 **95c62c1 的实际 `git show` 原blob**；测试独立重新读取该commit并计算Git blob identity核对。没有把冻结WIP的当前字节当作源码。新v2包装器和说明是本轮新增打包支持，其自身精确字节由清单与独立回执绑定，明确不声称它们已存在于95c62c1。

## 包内范围和使用边界

25个公开文件＋`manifest.json` 共26条目：15个 `linux-*.py`（包含seal/receive/activation及原依赖）、`linux-runtime-template.json`、3个固定 `runtime-public` launcher、3份 `nginx-candidate.*.conf.example`、固定v1接收引擎、新v2入口及说明。

只有上述白名单公开源码/模板/说明，无密码、真实CA或私钥、host key、密文credential、env、数据库、镜像包、后端API源码或真实realm。测试helper不进入可移交归档。模板中三个launcher的名称集合、大小/SHA另与实际收到文件交叉验证。

nginx三份example是固定staging域名/路径的审查草案，不能直接作为任意目标配置；仍需核对目标生效配置、legacy日志条件、candidate CA及error_log策略。包内明确标记example，不安装、include、启用或验证真实nginx。

默认 `python3 -I -B runtime-kit-v2.py` 为无文件访问预览。显式操作：

```text
python3 -I -B runtime-kit-v2.py --assemble RUNTIME_DIR PUBLIC_LAUNCHER_DIR NEW_DIR
python3 -I -B runtime-kit-v2.py --receive ARCHIVE INDEPENDENT_MANIFEST_SHA NEW_DIR
python3 -I -B runtime-kit-v2.py --verify RECEIVED_DIR INDEPENDENT_MANIFEST_SHA
```

执行转移来的v2入口之前，必须经独立可信渠道验证其SHA；bootstrap同时携带固定v1引擎，v2会在exec前核对该引擎摘要。独立清单摘要须来自外部可信回执，不信任归档内自报SHA。源码含明确高权限运行模式不等于已授权执行它们；接收/默认预览本身不触发安装或启动。

## 实际交付及独立摘要

本线工作树根目录：`C:/Users/pp/.codex/worktrees/1e87/app-ui-opt`。

最终目录 `.tmp/a3-kit-v2-03/`：

| 制品/证据 | 路径或SHA256 |
| --- | --- |
| 原归档 | `sent-v2.tar`，266240字节 |
| 归档传输副本 | `transfer-v2.tar`，与原归档精确相同 |
| 两份归档SHA | `7513371ae142168516572deed9a8e1ceb1e09f54448b773039ecf53212683e1e` |
| 独立清单SHA | `7213a7330656231efa2830adef2b00dfef54a07aa358ab1d4a0a43fad0035443` |
| v2校验器SHA | `47b55c14588e69722efaa6c54c18ec62b63ae75507356f674524b97a50f78af8` |
| 固定v1接收引擎SHA | `4cfcd107265301d5d430bbe9fa0e0f964a1c194e1a6cbbb81c484060906a7f3b` |
| 独立发送回执 | `independent-sender-receipt.json`，SHA `3893195da3567bf52e9adb533f807a29a7b65fa6678d2fd4dfcb774134582431` |
| 独立接收目录 | `received-code/ops/mobile-candidate/` |
| 最终实际报告 | `report.json`，SHA `f138bcfd1c153ffb9fd447100b0178ee19d0bdc54fd4cda114652709c8b55a33` |

这些SHA绑定原始LF归档字节，不与Windows checkout的CRLF文件直接混用。包可重复生成：测试中的两个输出与实际01/02/03轮归档完全一致。新归档位于本轮新路径，不改旧DW包。

## 已运行验证

1. v2专项 **Linux20项全部通过，无跳过**；Windows19项通过、实际Linux symlink/FIFO项跳过。复用归档/文件边界，额外验证23条Git来源、无效输入在引擎读取前拒绝、篡改引擎不会exec、伪清单/额外env或cred/缺seal拒绝、独立接收入口及确定性输出。
2. 独立bootstrap副本核对v2/v1摘要后，以单独Python进程执行 `--receive`；再从收到目录执行 `--verify`，全部26条目逐文件一致。
3. 对收到代码执行 **16个CLI默认预览**；`linux-health.py`是库模块，另确认正常静默加载。没有把它伪计成JSON CLI。两个unit渲染、runtime模板渲染与原字节摘要 `--check` 通过；模板三份launcher与收到文件匹配。
4. 五个测试helper从95c62c1原blob复制到证据目录旁的 `received-code/tests/ops`，源码SHA记录在报告，依赖路径自然指向实际收到的runtime。通过已审定receiver fixture的公开 `--run` 入口，**16项实际Linux接收边界通过**（含外层安装CLI、错名称/篡改/权限/无覆盖与故障）；只有私有mount/net/UTS/tmpfs内合成安装，没有宿主凭据安装。没有直接调用内部 `--inside` 或systemd controller。
5. 收到seal入口3项、activation入口3项合计 **6项CLI边界通过**。测试后再次逐文件验证payload与独立清单不变。无服务启动、Docker、nginx、网络访问或host key读取。

验证脚本入口为 `tests/ops/verify_mobile_candidate_runtime_kit_v2.py --run <本工作树.tmp下新的绝对目录>`；默认仅预览。Linux既有Python/cryptography复用，无依赖安装。WSL读取Windows worktree元数据通过每次Git命令显式映射 `/mnt/c` git-dir解决，不改全局或仓库配置。

保留记录：首次Linux专项因Windows `.git` 指针在WSL不识别而来源子项失败，路径映射后20项全过；`.tmp/a3-kit-v2-01/report.json`在已成功接收后因health库无JSON输出失败；02修正库模块分类后通过；03补三launcher依赖交叉核对后最终通过。失败没有覆盖成成功，旧路径保留。

报告固定 `servicesStarted=false`、`hostCredentialsInstalled=false`、`remoteExecuted=false`、`target255Verified=false`、`deploymentReady=false`。本轮没有复跑全量根套件或五服务集成，交总控统一集成回归。

## 仍未验

目标systemd255、真实远端接收/安装、实际CA/材料提供方与轮换、host-key恢复、nginx接入、默认Linux Docker socket、完整五服务启动、真实机器重启/断电、异地恢复和当前App双平台设备验收仍待完成。第一轮systemd259合成激活证据保留其原范围，本轮公开包接收不能升级这些结论。后端API源码/镜像仍由总控单独组装审定。
