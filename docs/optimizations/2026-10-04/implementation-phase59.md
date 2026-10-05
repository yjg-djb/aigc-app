# 第五十九批：现场服务回执与购买更新范围对齐

基线 `329d74b1feeb88e00cd23732d2720d5ba9b7add1`；检查点 `checkpoint/uiux-42-phase59-20261005`。

## 大白话说明

用户已执行上一批的四条只读命令。本次把结果归档并对照已有部署源码，继续解决 F03/F04/F07 的创作购买问题。服务器不是只运行一套 APP：新候选服务、旧网关／后台和支付签名服务同时存在，不能按“所有 Docker 容器”统一停机。本批是现场信息核对，没有新增 APP 功能或部署修改。

## 已观察与不能据此推断的事实

截图见 [原图](phase59-evidence/user-service-inventory.png)，人工转录与摘要见 [回执](phase59-evidence/user-observation.json)。没有精确执行时间，不把定时器的相对时间当作 checkedAt。

| 现场对象 | 本次证据及更新边界 |
| --- | --- |
| 候选 API／Agent | 显示运行约 36 小时，镜像与第四十九批一致；列为优先核对的业务写入进程，完整来源／实际数据库连接仍待核实 |
| 候选 app-db | 健康状态正常，镜像一致；本次购买扩展只针对此前固定的业务数据库身份，容器健康不等于购买配套齐全 |
| identity／identity-db／edge | 同一候选栈的登录、身份库及入口；可能受统一启停影响，identity-db 不是购买扩展安装目标 |
| 旧 migration 容器 | 显示 13 天前正常退出；不能解释成购买三扩展已安装，也不能重启它代替购买执行器 |
| 独立支付宝签名服务与旧网关／后台 | 继续保持原状；仅凭名称不能证明与候选库无关，也不能自动纳入停止列表 |
| systemd 与 cron | 候选主服务、签名服务及 cron 正在运行；18 个可见 timer 中没有 IDO 命名项，不代表没有 cron／进程内任务或外部写入者 |

## 已有源码对实际更新步骤的影响

`ops/mobile-candidate/linux-service.py` 的主服务模板为 Restart=on-failure，并关联 recovery／ExecStopPost。`linux-supervisor.py` 的 stop 会停止并移除自己记录的容器和网络，范围包括两套数据库，保留卷；不能把停止单个 API 容器等同于完整停写。当前现场派生版含 Agent，本地基础模板不是现场六角色完整配置，须核对实际模板与启动归属后才能确定最终顺序。

既有 `ops/designer-orders/maintenance-flow.py` 已提供停止入口、数据库卷接管及备份恢复组合，可作为购买宿主接入的复用依据。本批没有直接调用旧流程：它的旧计划／迁移回执不能替代购买专用七字段计划与三扩展结构核验。`creation-repair-rollout.py` 明确为不改 schema 的旧双镜像更新，也不能原样用来安装购买配套。

由此收窄下一步：核对主／恢复 unit 的状态和配置位置、当前容器网络关系、现场模板与 supervisor 的摘要，以及 cron 文件位置。已准备 [只读元数据命令](RUN-PURCHASE-RUNTIME-METADATA-READONLY.txt)。不重复前一次数据库库存查询，不输出完整 docker inspect、环境变量、unit 命令、日志或 crontab 正文。任务文件列表仅是后续定向核对入口，不能当作任务内容已审核。

## 验证层级与剩余项

本批仅证据／文档变更：校验截图 SHA256、JSON 可解析、图片可读、Git diff；未修改业务代码，未重复执行应用测试。已人工检查命令只含 date、hostname、systemctl show、docker ps/inspect/network inspect、sha256sum 和 find；尚未在服务器运行这批新命令。

仍缺实际生效配置／完整来源绑定、完整写入者核验、完整新交付、真实停写后的新备份与恢复、购买宿主组合和现场业务验收。旧三个购买命名空间缺失的已观察结论没有被本图推翻。当前不可宣布购买、支付、语音或视频跑通。

没有改 APP UI、构建安装包／服务镜像、停服务、修改线上数据或新增自动提醒。文档可通过审查后的 revert 回退；Git 不恢复服务器状态。
