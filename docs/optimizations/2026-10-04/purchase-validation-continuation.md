# 已选运行版本的校验修复接续（2026-10-06）

## 本次依据

用户 14:56:38 UTC 的一次只读快照确认：owner revision3235、stopped、无 pending、无容器/网络、两个数据卷；购买 Progress revision289，journal 为 purchase-intent/purchase-complete。edge-repair 的 switch/start/stop 记录存在，admission-intent/complete 不存在，原修复窗口已过期；main/recovery 均 inactive/dead、无进程。快照读取期间 owner/Progress 均未变。

owner SHA256：`15b1f8c68a14548961ffec11f8d06af8b1c56b3aac7237a1c69011ad1ea41a3c`。
已选模板：`b1b3b73a4ce04ef6ab748fbbe0426094c36f7e8b6348b74b392475229c27ac3a`。
原网关修复源码：`a0eace6f7b3ac3e5f918a54a5583ab30f15bfbfe`。
校验修复基线：`46eca97d35fbec8e7f7baa2aebd99db7cff98481`，checkpoint 为 `checkpoint/purchase-validation-continuation-20261006`。

八份上传文件摘要均与原交付一致。这证明上传字节完整，不能证明每个历史流程都成功，也不能让旧入口适用于当前状态。具体用途/保留规则见 [故障分析和历史文件清单](purchase-ready-validation-incident.md)。本次不删除或覆盖旧文件。

## 接续边界

新入口读取摘要固定的原 completion/edge-repair 代码作为库，不调用它们的旧执行入口。原445/447控制器仍逐文件校验。将两个完整修复模块装载到内存：启动模块，以及同时用于 completion/admission 的 PhaseBoundary；磁盘上的旧源码不改写。

在原锁下验证原 session、两套历史记录、安装已提交、成功退出的迁移 worker、原加密备份、维护数据库已释放、已选 runtime 的90个公开文件、镜像证明、实际 unit 和精确停止状态。全部通过后才创建独立的 `purchase-live-validation-20261006-v1` 记录及30分钟期限。新期限不覆盖、刷新或冒充旧期限。

已选 runtime 不再派生/复制，unit 不再切换，owner state 不作人为版本转换。新记录最多派发一次服务启动，实际监督器仍正常维护其 owner state。启动后使用验证过的 edge IP 渲染预期容器配置，再执行严格容器、健康和只读购买结构检查。开放访问前后仍检查；失败保留公共原因链，并执行原受控停止/关门路径，不重试。

不重新安装迁移，不回到旧数据库/旧服务，不构建服务器镜像或 APP，不改变商家价格，不发起支付。备份、原记录、数据卷均保留。任一前提变化时拒绝启动；不要手工改 revision、删 claims、改期限或重跑旧包。

## 本地验证与限制

6项新组合测试运行实际接续构造、session/journal、备份认证、阶段校验、健康/数据库归属探测、记录写入及开放访问代码；覆盖正常完成、健康失败停止、owner变化、旧记录变化、备份损坏、新期限过期/禁止续期。旧记录按字节保持，路径禁止调用运行目录选择或状态转换。

Docker/systemd、HTTP/SQL传输、HostInputs和凭据是明确的隔离测试输入；不是服务器验收。最终交付还须通过 `verify_purchase_validation_artifact.py`：读取最终gzip、加载实际原445/447源码链、确认completion和admission都使用新校验器、重建现场owner摘要、核验runtime及脚本摘要，并确认旧源码文件不变。此导入审计不运行加解密，只允许导入并对加解密调用明确失败。

成功仅以服务器最后输出 `purchase-service-live`、`admissionOpened=true` 及实际健康/结构检查为依据。`Result=success` 加 `active/running` 仅表示后台任务尚在运行。付款、完整业务流程和APP真机验收仍未完成。

## 回退与清理

代码可从checkpoint审阅回退，但Git不能撤销已提交数据库迁移。运行失败应保留所有本次/历史记录和备份，从新增的原因链定位；不要启动旧版服务。成功验收后再依赖清点并归档历史文件；本交付不含删除动作。

## 最终交付核验

代码提交：`058bd0cf8f00727c1d420069b295fa0a60eb60c2`。包名 `purchase-live-validation.py.gz`，13000字节，SHA256 `10e3fc264d8415f8cce64a8168dfe7428b465467213ba72597f7e73c6fcb4bc5`；解压源码 SHA256 `412729bd6298fae4fd3b9371125e9456eac0c689d6997278644ebf530c7f0a28`。

最终包审计已通过：原100个控制器源文件逐字节不变，现有90个runtime文件摘要匹配，owner revision3235的完整规范化内容重建摘要与截图一致；completion/admission均装入新PhaseBoundary。损坏的补丁会在装载前被拒绝。只读查询文件不含启动命令，启动文件包含压缩和解压两层摘要校验及唯一unit/目录，重复执行拒绝。

测试命令：`python3 -B -m unittest test_purchase_live_validation -v`（6/6）；`python3 -B tests/ops/verify_purchase_validation_artifact.py /delivery /completion /edge`（通过）。均运行于无网络、源码/交付目录只读的临时Linux容器。服务端执行和付款测试均为false，不因本地审计改变。
