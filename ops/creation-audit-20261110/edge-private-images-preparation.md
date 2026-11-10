# 展示作品私图网关补丁：仅本地准备

此候选只补齐 wearable / vehicle-product 两组图片读取路径的分类：每组包括 work / favorite / cart 图片与 source-media 授权图片。适用于 API 的 GET 请求，采用既有私有图片规则 `private, no-store`、8 MiB、30 秒。

这是候选文件与核验材料，**不是已发布版本，也不是可直接覆盖运行目录的安装包**。没有执行服务器命令、重启服务、构建镜像或安装包，没有付费模型调用。发布前必须由用户读取当前线上网关文件的 SHA-256；哈希不符时重新调查，不能覆盖。

## 输入与变更边界

- 基线：本地上一次 quota 发布运行包的 `remote-edge.mjs`，15863 字节。
- 基线 SHA-256：`4ca7b67c967a9dc5af86ca9b097cc5646678535a7ffa5b55e9ea57f897c9efb7`。
- 候选：`remote-edge-private-images-v1.mjs`，15975 字节。
- 候选 SHA-256：`91c557035f044f8006062e42512064371177f0cf1cf225081438c16f7376c9b0`。
- 只在纯图片分类函数 B 中插入一个 112 字节的正则分支；插入点前后字节保持完全相同。原基线文件没有被覆盖。
- 已部署包内的商品封面取图、素材流式传输、入口控制、TLS、代理请求头及其他函数均原样保留。
- 普通 JSON、非 GET、其他服务及非法路径保持 1 MiB / 8 秒；没有修改后端鉴权、权限、图片过期与撤回判断。

## 本地工具

在仓库根目录，使用已安装 Node：

```text
node ops/creation-audit-20261110/edge-private-image-patch.mjs
node ops/creation-audit-20261110/verify-edge-private-images.mjs
node --test ops/creation-audit-20261110/edge-private-image-patch.test.mjs
node --check deliverables/creation-audit-20261110/remote-edge-private-images-v1.mjs
```

派生工具硬性核验基线哈希；只创建指定的新候选与核验清单。已存在的输出若字节不同则拒绝覆盖。验证器只读核对文件和清单，提取 B/G/U 纯函数进行策略比较，不导入/运行网关入口。测试覆盖不同基线、重复打补丁、候选外部篡改和原文件保持不变。

`edge-private-images-v1-verification.json` 保存 260 组旧/新策略对比；只有预期的 8 条 GET 图片路径发生变化。`edge-private-images-v1-manifest.json` 保存输入、输出、工具和验证结果的 SHA-256 以及精确插入范围。

## 发布前尚需工作

1. 用户只读核对线上实际文件路径、SHA、当前运行清单和网关状态；本地发布包哈希不能冒充新取得的线上证据。
2. 按现有发布控制器生成新的完整运行清单及校验关系，不能手工覆盖旧运行目录内单个文件而留下旧校验值。
3. 在真实入口程序和完整运行模板下做本地 HTTP 演练，覆盖小图、大于 1 MiB 图片、过期/撤回/无权限、商品封面及素材视频；纯函数验证不等同完整部署演练。
4. 用户执行正式切换后，核验正在服务的网关、响应头与成功记录，再用现有 iOS 34 / 安卓 26 验证两条长期保存作品。
