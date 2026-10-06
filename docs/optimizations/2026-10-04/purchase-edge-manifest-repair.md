# 购买版本网关清单兼容修复（2026-10-06）

## 远端证据

用户回传 20:56:15–20:56:20 CST 的 systemd 日志：新版 runtime 启动时只完成 edge 的 startup-input-sent（42 个挂载文件已验证），随即出现 DOCKER_INSPECT_INVALID；edge exitCode=1、oomKilled=false。readyWasAnnounced=false、errors=[startup]；stopConfirmed=true、persistentVolumesVerified=[app-db,identity-db]、volumeDeletionExecuted=false。不能把停止确认当作服务恢复。

此前完成迁移的 Progress revision 289 与 owner state revision 3181 属于不同文件。已切换新版 owner state 后，原通信确认失败；补充入口 88ef096c49b4898f3f9967d135ac5a7a6f7a7f2f 观察到了这一状态，随后实际启动失败并记录停止。不能再用该入口的 revision=3181、无 start/stop 记录前提启动。

## 可复现的交付缺陷

确切已交付 timing 包 SHA-256：457c12b049b8b72848fed71b8472788a4a695f3077159e6d35c5b2972e369db9。

运行 manifest：53f8afbdb84a2102a0a58e40b29608f72afe8310196fc6c88663256a6f25f49c。

包中网关仍固定旧网页清单 debb1b4e747c81bd40ef6318322a7c23fd4b91b6d140b0990a8eb89c57ef6c5e，实际清单却是 0d73769ddc68a37ba29452465c73d7b48892953f0d201fc30d47138abcdedc8d。实际清单 format=ido-purchase-management-web-v1、没有 origin；原网关要求 ido-management-web-v1 和 https://staging.fcztcx.com。

这说明旧导出器只更新了 linux-start.py 的挂载文件清单，漏掉网关自己的清单契约及摘要。固定镜像中的真实网关脚本可重现启动失败；远端已移除失败容器，没有其 stdout/stderr，不能声称从远端原始错误栈确认唯一原因。

## 修复

purchase-runtime-derive.py 保留输入购买清单的固定 SHA/source 认证。输出用于网关的清单显式转换为现有 serving contract，补齐固定 origin，不改变 HTML/JS/CSS 等资源。网关脚本仅替换唯一旧清单 SHA，并同步 remote-edge launcher、linux-start 的文件清单、运行 template、runtime template SHA 和总 manifest。purchaseDelivery 同时记录原购买清单与 serving 清单 SHA；不修改网关鉴权、TLS、路径或文件校验算法。

对实际 timing 输入生成的 serving 清单 SHA 为 432671b084b21573309f68030c5b7fa2a98cd65100c05e8216219dce36f9c39e。改变六类文件：总 manifest、网页 manifest、remote-edge、runtime template、linux-runtime、linux-start。没有镜像重建、APP 构建、数据库迁移、支付或 UI 布局修改。

## 验证和交付边界

9 项 runtime derive 检查通过，覆盖文件篡改、mount 检查、运行模板重载及摘要一致性。另有 41 项 purchase switch、selected resume 和 completion 回归测试通过；包含 Linux 非 root 状态切换检查，Docker/systemd 操作使用测试替身。

本地 Docker 使用服务器相同的 node 镜像 a9f5f7c91a43；network=none、rootfs readonly、uid/gid=1000、drop all capabilities。使用随机生成的短效本地测试证书，无真实密钥。确切旧包的边缘脚本 + 原包网页：MANAGEMENT_EDGE_START_FAILED；只纠正哈希仍保留购买格式：同样失败；完整修复后的实际脚本：CANDIDATE_EDGE_READY，TLS 验证通过，/manage/、/manage/store/orders、/manage/platform/users 为200且正文摘要匹配；网页 manifest 路径404，关闭的APP订单路由503；SIGTERM 正常退出0。

本地夹具在名义工作区 .tmp/purchase-edge-repair/v1/。fixed/ 是回归测试输出，不是已批准部署入口；不得复制覆盖服务器已有 runtime。远端尚未部署此修复。下一次接续要先核对停止后的 owner state、原 grant、start/stop/admission claims 与实际文件摘要，使用独立可审阅的恢复记录，不删除或刷新原记录，不回滚已提交购买数据库，也不因本地测试通过宣称支付通过。
