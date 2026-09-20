# 主机审核回执与额度适配组件

新增 `ops/mobile-candidate/session-review-evidence.py`，提供ReviewEvidence.verify(live/preserved)，用于Host.verify_review_and_budget。只读取既有renewal模块的intent.json、receipt.json和数据库，不调用renew、供应商、凭据接口或服务命令。

核对root只读0400文件及内容：原sourceSha256/progressSha256、固定probe、最多一次调用、原12条占用到13条、18次额度、保留2条uncertain、旧历史与预算摘要不变、modelCalls=0、serviceSwitches=0、budgetReset=false。回执必须与原意图before及after完整对应，不能只凭accepted字符串放行。

首次live检查只能发生在切换条目创建前，将意图/回执精确文件摘要、验真后的数据库快照与新审核行完整JSON摘要写入同一维护目录session-review-evidence.json，O_EXCL创建、0400、文件与目录fsync。已有记录不重新生成。live检查重查数据库并比较快照及新审核行摘要；preserved检查只核对受保护的回执/证据文件，不访问停止的数据库，也不声称证明离线数据库内容未变化。

统一SwitchOperator已补上启动后在线复核：候选应用就绪且数据库恢复后，再执行live审核/额度检查；失败保持入口关闭。complete状态的只读完成查询不重复要求历史维护证明仍新鲜。此组件与时效组件分工独立，不能以文件摘要替代时间、授权或应用健康检查。

## 隔离验证

scripts/rehearse-session-review-evidence.py 共20项Linux组合测试通过，包含既有10项统一入口场景，以及缺回执、额度变化、旧历史变化、回执源码绑定变化、停服后不查询数据库、缺少保全证据拒绝、离线回执字节变化、启动后新审核行变化、启动后额度变化、证据符号链接拒绝。

真实执行部署日志/锁、回执和证据0400文件操作、既有流程与单元文件切换。数据库、Host、systemctl及跨用户迁移仍为合成实现。首轮2项故障注入未能改写0400文件，说明无capabilities容器遵守只读权限；修正测试为显式chmod模拟受信任文件所有者篡改后恢复0400，20项全部通过，生产实现未放宽权限。

沿用固定Python镜像sha256:782412e85d0f0984994c290652577d4018aff08145c85b262bb63dc0c7522254，无网络、无宿主挂载或Docker socket、只读根、cap-drop ALL、no-new-privileges、128MB内存、64进程和32MB/work tmpfs。将13份公开源码传入/work/src后运行python -I -B /work/src/rehearse-session-review-evidence.py。临时容器已按ID/标签核对删除，标签查询无残留；不证明掉电耐久性。

实际数据库适配器仍须使用身份与版本已验真的连接、有限时的READ ONLY事务，不能传入测试查询。其他Host部分（主机/控制链/生效单元验真、入口归属、真实就绪检查、跨用户状态迁移协议）尚未完成；目前不是完整生产主机适配层。未生成真实审核、部署、停服或构建安装包；30/90天未上线。
