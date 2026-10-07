# 发布与创作素材：服务器启用准备

本文件为开发交接，尚未部署；不能直接在当前旧镜像中运行以下命令。先按现有受控服务更新流程准备含本轮源码的新镜像、核验当前部署、备份数据库并做恢复演练。本轮没有申请或执行服务器切换，没有修改旧部署脚本的摘要约束。

## 依赖

- 普通内容 API 与 managed Agent runtime 都需要本轮代码。前者绑定草稿资产/强制审核，后者提供素材预留、完成、预览、IP、导入作品和 AI 引用。
- 使用已有 DATABASE_URL、私有 OSS 与 private-result 配置，不新增客户端密钥。IAM 要显式允许现有私有桶下 creation-materials/* 的 PutObject/GetObject；保留私有 ACL、AES256、禁止覆盖及桶隐私校验。不要打开整个桶或修改已有生成结果权限。
- CREATIVE_MATERIALS_ENABLED 缺省/false 时上传素材端口返回未配置。必须先安装 schema；运行时只验证，不自动迁移。

## 数据迁移

新增 creative_materials、platform_ip_materials、creative_material_previews 和版本/校验记录；扩展 guard_agent_routed_submission，使原基底图与最多三张用户参考图必须匹配服务器签发的引用。安装器检查已部署 designer generation 基线，在单事务内执行，具有锁超时和摘要漂移拒绝。不要把两个 SQL 文件单独粘贴到数据库控制台。

在已核验新代码、已有可信数据库环境注入的维护执行环境内：

```sh
node scripts/creative-material-schema.mjs install --database ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867
node scripts/creative-material-schema.mjs verify --database ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867
```

实际 current_database 与参数必须一致。脚本不自动读取 .env，不输出连接串；verify 只读，install 幂等。成功只说明 schema 匹配，不表示服务切换或上传成功。

在现有受控部署配置中加入 CREATIVE_MATERIALS_ENABLED=true，再执行既有受控启动/健康检查流程。需要同时核对 ingress 路由、外部 HTTPS、图片 GET/HEAD、单范围视频请求和 OSS 上传大小/超时。不能直接修改固定摘要的运行时模板。

## 平台 IP 目录

先通过内测上传端口用平台账号上传图片并完成核验，再将对应 ready 的图片素材登记到 platform_ip_materials：

| 字段 | 来源 |
| --- | --- |
| material_id | 服务端返回的素材 UUID |
| title / category | 面向用户的元素名/分类 |
| rights_ref | 平台内部素材来源/授权记录标识 |
| rights_expires_at | 真实授权期限 |
| enabled | 平台审核通过后设为 true |

普通消费者没有 IP 登记写入口。仅登记经过平台审核的图片，不填造假版权来源，不把用户私有图自动加入平台库。空库时 APP 显示“暂无可用 IP 素材”。停用用 enabled=false，保留记录，已有预览和后续 AI 引用会重新鉴权。

## 部署后检查

使用已批准的测试账号和素材逐步验收：相册上传/取消/超限 → 服务端完成确认 → 私有预览 → 保存草稿 → 主动发布进入审核 → 平台审核 → 首页读取/播放。另测三张参考图和平台 IP → AI 输入 → 实际生成 → 确认保存 → 选择作品发布。

不得把本地受控 AI/OSS 测试当作真实服务验收。设备安装包仍需用户后续单独批准；当前已安装旧包不会自动获得新原生相册组件。
