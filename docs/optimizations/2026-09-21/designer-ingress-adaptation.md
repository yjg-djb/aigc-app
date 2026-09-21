# 0138入口适配：固定现有代理拓扑

本步基于 `d9d117f98` 检查本地已固定运行模板，未连接或修改线上服务。

现有链路为宿主代理 → 宿主127.0.0.1:18443 → edge容器8443 → backend网络上的API容器8787。API无宿主端口发布，加入backend、app-data、ai-egress三个网络；edge仅加入edge和backend。Docker中的external网络标记是复用网络，不表示已核验网络实际成员或外网隔离。

因此不能把API_HOST直接改成127.0.0.1来修复部署：edge不在同一网络命名空间，会失去连接。也不采用共享网络命名空间或额外代理绕过本地候选入口限制。需要独立的受控部署profile及相应运行证据，保留默认本地profile限制。

已新增 `ops/designer-orders/check-ingress.mjs`，并在组装前调用，固定API无端口发布、edge仅宿主回环发布、网络集合、非root/只读/最小权限、原edge启动入口及只读admission挂载。实际固定模板返回topology_matched，同时明确liveNetworkVerified=false、releaseReady=false。

单元测试覆盖直接发布API端口、host网络、特权、增加权限、公网edge绑定、网络漂移、可写根目录、替换启动入口、admission挂载丢失或可写，以及错误回环监听造成代理不通的拒绝。此检查仅核对模板结构，不能证明挂载内容、Docker实际网络成员、TLS/宿主代理或访问鉴权正确；文件摘要仍由原清单校验负责。

下一实现步骤：定义独立部署profile，绑定固定端口与经过核验的运行清单；在隔离Docker多容器网络上验证edge→API可达、API无宿主直连、鉴权/停写admission有效，再更新组装器与镜像引用。当前仅完成入口边界检查，服务器入口适配尚未完成，旧候选仍不可部署。本步无安装包构建。

后续进展：独立部署模式及跨容器代理验收已完成，见 [部署模式验收](designer-deployment-profile.md)；正式交付组装与镜像更新仍待处理。

验证：入口检查2项与既有启动/资源/overlay检查15项；ESLint及差异检查。回退为审阅后revert本步提交，仅影响源代码与文档。
