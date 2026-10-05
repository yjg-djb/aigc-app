# 第六十批：当前运行资料与现场摘要对应完成

基线 `7b72b63d5b10be3e865ce50ec24c68e0f2db51eb`；检查点 `checkpoint/uiux-42-phase60-20261005`。继续 F03/F04/F07 创作购买主线，本批是部署范围绑定，没有新增 APP 功能或线上修改。

## 本次明确的结果

用户命令开始时间为 UTC 2026-10-05 06:07:39／上海 14:07:39；多条命令顺序执行，不能称为原子快照。截图及转录见 [现场回执](phase60-evidence/user-observation.json)。中间输出不完整，恢复服务 drop-in 尾部、签名服务 unit 属性、六个候选容器 inspect 行不据此补写。

1. manifest、runtime template、supervisor、runner 四个 SHA256 全部匹配本地重建结果。本地沿旧公开快照及两次既有派生，验证了全部 90 个文件和每项 manifest 摘要；服务器只有四项摘要可见，不能扩大为现场 90 文件全部已验。
2. app-data 为 internal 网络，当前可见成员恰好是 app-db、API、Agent，与模板一致。旧网关／旧后台位于另两组网络；签名容器 network=none。这有助于缩小范围，但不排除宿主或其他路径连接，不等于全部写入者已识别。
3. 主服务 active/running、Restart=no；恢复服务 inactive/dead、Restart=no。基础 linux-service.py 的 Restart=on-failure 被既有 90-ido-ai-experience.conf 覆盖；本地 session-review-unit-switch.py 已有明确 Restart=no 和 signer 依赖。无需修改为 on-failure，也不将此判为异常漂移。现场覆盖文件完整字节仍待最终只读预检。
4. 匹配摘要的实际 supervisor 停止顺序是 edge→API→Agent→identity→app-db→identity-db。停止主服务会涉及数据库生命周期和网络清理，须复用数据库卷接管／停写备份路径，不能保持“停 API 后直接在原 app-db 安装”的假设。
5. cron 只列出了文件名，/etc/anacrontab 不存在是该文件缺失，不是购买安装失败。未看到 IDO 命名文件不等于没有业务任务。旧基底的 agent-app-host.ts 自带轮询，alipay-server-runtime.ts 自带实物交易调度；几个 INLINE_WORKER=false 也不能作为无写入证据。

## 给后续交付固定的依据

[运行基线对应表](phase60-evidence/runtime-baseline-binding.json)记录 90 个公开文件的预期摘要、四个用户报告摘要、三成员网络、六角色停止顺序及本地渲染的两个预期 drop-in 摘要。预期 drop-in 未读现场原文，不标记为通过；完整环境配置、凭据注入／挂载及镜像全源码验证继续由最终宿主预检完成。它不是部署 manifest，也不能直接填入 PurchaseEvidence 的 environment=true。

购买候选继续使用已核验旧基底＋17 个购买补丁＋4 个计价管理后端补丁，店铺／平台 7 个 Web 功能源文件需封装完整站点交付。Agent 本批没有业务补丁，但仍属于停写范围；身份库不安装购买扩展。独立签名服务与旧栈不自动加入重启范围。保留相同私有保存和商家明确计价原则，不回填零价，不自动公开作品。

本批未请求重复执行两轮清单。下一步据此准备完整购买 API／管理端／维护源码交付和真正的宿主组合，再集中核验完整旧文件、生效配置、未决写入及新备份恢复；不能再把清单核对本身算成购买功能修复。部署前提交具体影响范围与回退方案，手机购买、支付另有实际验收。

## 检查与边界

[验证记录](phase60-evidence/validation-results.json)及 [离线重建脚本](phase60-evidence/inspect.py.evidence)保留本次对应方法。本批只改文档和证据，未重跑应用测试。截图摘要／JSON／Git 差异检查通过；无服务启动、停止、重启、数据库写入、镜像或 APP 安装包构建。现场购买三扩展的缺失旧证据没有被这份元数据报告更新，完整购买／支付／语音／视频验收仍未完成。
