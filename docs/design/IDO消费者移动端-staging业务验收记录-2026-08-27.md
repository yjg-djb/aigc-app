# IDO 消费者移动端 staging 业务验收记录

日期：2026-08-27

## 结论

App API Gateway 提交 `b2b4c00e132dc374b3c27021161b7279e19e21ab` 已部署到阿里云 staging，并完成公开入口、账户写入、商业写入和消费者内容互动的分域验收。当前运行镜像为 `ido-app-gateway-staging:20260827-b2b4c00e132d`，公开 Base URL 为 `https://staging.fcztcx.com/app-api`。

本记录只证明服务端 staging 和保留测试账号链路通过，不等于当前主 App Development/Release-evidence 二进制或双平台真机通过。支付、退款、推送、Internal Release、分享/举报以及真实 AI 用户流量均未执行；`AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED` 保持 `false`。

## 发布与回滚证据

- 源提交：`b2b4c00e132dc374b3c27021161b7279e19e21ab`。
- 发布归档：`app-gateway-staging-b2b4c00e132d.tar.gz`，210936 bytes，SHA-256 `73335863a385856461a25d5dbb9bd4d25fd0104ff57bb2074f13faf3424227cb`。
- 验收脚本：`verify-staging-b2b4c00e132d.mjs`，69622 bytes，SHA-256 `ca8b575dee30d821783edce7c397ce01ec53361885fe1e5501d847860e5d3f5e`。
- 发布目录：`/srv/ido/releases/app-gateway-staging-20260827-b2b4c00e132d`；非敏感 Compose 变量保存在相邻 `release.env`，业务凭据不进入发布目录。
- 切换前 PostgreSQL 自定义格式备份：`/srv/ido/backups/app-gateway-staging-20260827T145550Z-before-b2b4c00e132d/app-postgres.dump`，681 个可恢复条目，332929 bytes，SHA-256 `47e10154a1f68bffe890bf27ae73223ec43946f69df5c50092a0cc9544330626`。
- 直接回滚镜像：`ido-app-gateway-staging:20260827-7ec8b92e6a39`，镜像 ID `sha256:2816048101bea2651c060f9e3b9be737da86110ed4f258e90f5401213d100453`。
- 隔离候选先在同一数据库网络、无宿主机端口、无后台 AI/观测 Worker 的条件下通过 readiness、release、schema、PostgreSQL、OIDC、匿名 401、AI 503 和支付未配置检查；候选随后自动移除，未影响公开 staging。
- 第一次切换因验收命令误写不存在的 `staging.fczcxc.com` 而触发自动回滚；新容器本地门禁当时已经通过。自动回滚恢复并验证旧镜像后，使用仓库权威地址 `staging.fcztcx.com/app-api` 重新执行，切换与公网检查通过。该事件同时构成自动回滚演练证据，不应归类为新版本运行故障。

## 最终验收结果

三个写域按脚本硬门禁分别运行，未合并扩大写入范围：

1. 账户域：资料与偏好写入、UUID 幂等重放、异载荷冲突、版本冲突、写后权威重读、双账号隔离与原值恢复通过。
2. 商业域：地址与购物车写入、回执、冲突、结算预检、`pending_payment / unpaid` 订单、双账号隔离与清理通过；没有发起支付。
3. 内容域：真实 feed、详情、评论、关注、点赞、收藏、评论创建/本人删除、回执、同键重放、异载荷冲突、权威重读、匿名状态、双账号隔离与互动恢复通过。

内容域在没有跨账号公开作品时，通过独立的 `STAGING_PROVISION_CONTENT_FIXTURE=true` 门禁创建或复用一个明确标记、由保留 buyer B 拥有的公开 fixture。该 fixture 保留给后续真机验收；临时评论和互动状态已恢复。普通账号未参与验收。

切换后的运行门禁结果：

- 本机 readiness 与公网 HTTPS readiness 通过，release SHA 精确匹配。
- PostgreSQL reachable，`0011_legacy_data_continuity` schema compatible。
- OIDC configured，匿名 account/orders 均为 HTTP 401。
- 公开商品接口通过，验收时返回 2 件商品。
- App Gateway AI Provider 保持关闭，真实用户 AI 路由显式 HTTP 503。
- Payment 保持 unconfigured；推送、退款和 Internal Release 未执行。

## 后续门禁

1. 主 App 当前仍没有包含本批 JS/TS 成果的兼容二进制，现有身份 Spike 包不能替代主 App 验收。
2. 在不新增 native-like 依赖的前提下，可继续接移动端结算预检与仅创建 `pending_payment / unpaid` 订单的 UI；成功必须依赖幂等回执和服务端重读，支付入口继续关闭。
3. 2026-08-28 后续审计修正：Expo CLI 当前完整候选要到北京时间 2026-09-03 04:02:58 才满足仓库 `minimumReleaseAge=10080`，且候选漂移会继续顺延。执行前重新核对精确候选和 registry 时间，再按单变量方式对齐并争取 Expo Doctor 21/21；不能直接追 `latest`。
4. 依赖稳定后，只有在用户明确授权时才生成新的主 App Android/iOS Development 与 Release-evidence 二进制。原生依赖或配置变化必须使用新二进制，不能用 OTA 替代。
5. 双平台真机统一覆盖登录、401、断网、同键重试、冲突、换账号、杀进程/重启、受保护 Deep Link、账户、购物车/订单、内容互动、Safe Area、键盘、100%/135%/200% 字体、TalkBack/VoiceOver。
6. 分享/举报、内容发布、真实 AI、支付、退款、推送和 Internal Release 继续分别立项，不从本次 staging 结果推断为已开放。
