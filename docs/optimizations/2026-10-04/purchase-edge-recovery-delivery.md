# 网关修复接续交付证据（2026-10-06）

本记录对应用户 2026-10-06 13:22:32 UTC 的停止现场（owner revision 3196、Progress revision 289、两个数据卷、无容器/网络、原接续期限耗尽）。实现及边界见 `purchase-edge-recovery-handoff.md`。

## 交付绑定

- 源码 commit：`a0eace6f7b3ac3e5f918a54a5583ab30f15bfbfe`。
- 网关派生 commit：`af2ffb8fd0e23d23be04834556e12540ee27afd1`。
- 包名：`purchase-edge-repair.py.gz`，3,779,701 字节。
- 包 SHA-256：`456b4b526b25da552190a33b81365118ce2add040b706280061146ee63989ee9`。
- 解压脚本 SHA-256：`061014b35a7e927c2c8496e4d98ca64b7e936b9706d683edfda151c3a989844a`。
- 新 runtime manifest SHA-256：`50823ab84ffb1b6ab7701294303d164896aafe39283fb74524ad17d314dc781b`。
- 新 runtime template SHA-256：`b1b3b73a4ce04ef6ab748fbbe0426094c36f7e8b6348b74b392475229c27ac3a`。
- 运行目录：`/srv/ido-mobile-candidate-v1/purchase-edge-repair-20261006-v1`，90 个公开运行文件。
- 后台 unit：`ido-purchase-edge-repair-a0eace6f7b3a.service`。
- 日志：`/var/tmp/ido-purchase-edge-repair-a0eace6f7b3a/progress.log`。

本地交付目录：`C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.tmp/purchase-edge-recovery/v1/`。包含修复包、`执行网关修复接续.txt`、`查看修复进度.txt` 和 `handoff.json`。只上传修复包到 `/home/ecs-user/`；启动命令文件供用户在目标主机粘贴执行一次。包中不包含测试 TLS 私钥，测试 fixture 位于独立目录。

## 已执行验证

1. Linux 隔离容器运行 `test_purchase_edge_repair`，12 项通过。覆盖独立期限和旧记录保留、状态漂移/PID/篡改拒绝、一次启动和失败停止、真实非 root 状态子进程，以及完整原备份读取和损坏/写入者/安装 worker 拒绝。
2. `test_purchase_phase_boundary`、`test_purchase_successor_probes`、`test_purchase_admission` 共18项既有检查通过。上述测试中的 Docker/systemd、HTTP/SQL 就绪和加密使用明确的测试替身，不能视作远端业务验证。
3. 从已提交源码导出，逐文件核验90个运行文件及 manifest；重新导出字节相同。实际运行计划构建、编码和验证通过，镜像仍为既有购买镜像。启动 here-doc Python 语法、压缩包/脚本摘要通过。
4. 使用最终包实际 `remote-edge.mjs` 和管理网页资源，在已缓存的实际 edge 镜像中运行 `purchase_edge_bundle_probe.mjs`。容器禁网、只读文件系统、非 root、无额外能力、无宿主端口发布。测试 TLS 通过；`/manage/`、`/manage/store/orders`、`/manage/platform/users` 返回200且内容摘要一致、缓存策略为 no-store；公开 manifest 路径返回404；关闭 admission 时订单 API 返回503；SIGTERM 正常退出0。

实际网关探测输出：

```json
{"case":"/fixtures/release/34bcd68236c945dcaa6c181b1d505867/remote-edge.mjs","status":"tls-and-management-pass","closedAdmission":503}
```

## 待远端确认

尚未执行远端修复；未确认服务上线或 admission 开放。没有重跑购买迁移、构建镜像或手机安装包、执行真实支付/业务验收。用户执行后须读取该 unit 的最终日志；只有 `purchase-service-live`、`admissionOpened=true`、`stage=complete` 的完成结果及对应服务检查才支持恢复结论。若失败或回复不确定，保留现场、读取日志，不重复启动或删除记录。
