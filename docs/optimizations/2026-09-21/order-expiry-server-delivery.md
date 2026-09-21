# 订单半小时取消：服务器交付验收

主线位置：固定交付物上传 → 专用目录安装 → 既有镜像加载 → 服务器只读检查通过。修复尚未上线，线上服务未切换。

用户明确授权本次约 87 MB 工具、运行包及 API 镜像上传、安装、加载和只读检查，不包含服务切换或手机安装包构建。首次上传被自动审批拒绝后已取得该明确授权。

目标 ecs-user@47.115.73.81，主机 ido-staging-app-01。上传目录 /home/ecs-user/order-expiry-delivery-20260921-v1。

- public.tar.gz：3452374 字节，SHA256 8af40d14eefc129ea7f5eb5248158db6bfd5fb6759e53a3e47324a5aedab949b。
- api-image.tar.gz：83604097 字节，SHA256 6da78a6f277f03b89089334b6c743340062b18355b5754a19b028d4602349491。
- 113 个公开文件分别安装至 /srv/ido-mobile-candidate-v1/order-expiry-tools-20260921-v1 与 /srv/ido-mobile-candidate-v1/order-expiry-20260921-v1。
- 镜像归档保存于 /srv/ido-mobile-candidate-v1/order-expiry-image-20260921-v1/api-image.tar.gz。

安装前验证可信父目录、目标不存在、归档摘要、条目路径、精确清单和逐文件摘要。使用独占创建，不覆盖既有文件；文件 root 所有、0444。初次检查因读取导致访问时间变化而在写入前退出；随后使用设备、inode、权限、所有者、链接数、大小、修改时间、元数据变更时间核对稳定文件身份，保留内容摘要校验，安装成功。

docker load 加载既有镜像成功，实际 ID 为 sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e，运行用户 1000:1000。没有重新构建镜像。

独立验证 entry/verifier 固定摘要后执行 check，返回：

```json
{"status":"order-expiry-readonly-check-passed","schema":"0123_management_account_domains","maintenanceAuthorized":false,"leaseAcquired":false,"serviceSwitches":0,"moderationPosts":0}
```

该检查覆盖工具精确清单、当前部署基线 225、候选运行包及实际加载镜像、有效服务配置、状态模块、0123 数据库账本及业务空闲、审核剩余时间，并在结束时再次比对状态。通过结论仅对本次检查时点有效，未来切换前必须重新核验时效和状态。

尚待 Linux 密钥保护及完整身份库核验、经过验证的维护入口、获授权的实际切换与上线后验收。当前只读入口不提供 apply/recover/finish，不能据此宣称线上订单取消已修复或整个 APP 已完整跑通。没有新增审核费用调用、变更登录期限或构建手机安装包。
