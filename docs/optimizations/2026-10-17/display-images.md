# 大图衍生版（display-v1）：首页信息流与详情页省流量

用户 2026-10-17 批准："那我就同意，然后该规避的都提前先规避"。范围：首页信息流封面、商品详情主图、作品详情封面三处 `RemoteImage` 增加 `usage="display"`，布局、样式、组件结构不变。

## 规则

`publicImageForDisplay`（`apps/mobile/src/shared/api/publicAssetUrl.ts`）：

| usage | 测得的原生像素框 ≤ 960 | > 960 |
| --- | --- | --- |
| `original` | 原图 | 原图 |
| `thumbnail` / `display` | `.mobile-v1.jpg`（960 px） | `.display-v1.jpg`（与原图同尺寸） |

只改写同源、无查询串、白名单内的 30 张体验商品图；商家上传图、视频封面、签名地址、其他主机一律原样。衍生图加载失败时 `RemoteImage` 自动回退原图一次。创作画布仍用 `original`。

## 衍生图

`scripts/experience-catalog/prepare-display-images.py`：

- 原图字节必须等于 `mobile-images-manifest.json` 中服务器核对过的 SHA；
- 原图有透明通道或调色板即拒绝（JPEG 会丢透明）；
- 输出与原图同尺寸，4:4:4 色度；质量从 90 起，PSNR < 43 dB 自动升到 93/95/97，仍不达标即拒绝；输出必须小于原图。

结果：28 张质量 90、2 张（tshirt-05、pants-02，布料纹理多）质量 93；最低 43.13 dB；合计 4,433,562 字节，原图 46,725,624 字节（9.5%）。清单 `scripts/experience-catalog/display-images-manifest.json`，归档 SHA-256 `ed8195b4…`。

## 部署（用户执行）

`deliverables/experience-display-images-20261017/install-experience-display-images-v1.py`（SHA-256 `0a4f241e…`），步骤见同目录 `大图上线步骤-v1.txt`。只向 `/etc/nginx/ido-mobile-candidate/experience-20260916-v1.conf` 追加 30 个精确 location；原图与 mobile-v1 的规则不变。预检只读；安装后逐张校验字节并比对首页、`/manage/`、健康检查、一张原图和一张小图；失败自动恢复；回滚只撤路由，拒绝覆盖并发修改。离线测试 `test_install_display_images.py` 7/7。

## 发布门槛

任何包含此改动的安装包，构建前必须先运行并通过：

```
node scripts/experience-catalog/verify-display-images.mjs
```

它公开读取 30 张大图并逐字节核对，通过后写 `delivery/display-images-verification.json`。部署前它返回 `display-images-not-ready`（30 张 404）。顺序：先部署大图 → 门槛通过 → 用户批准构建。

## 未覆盖

商家上传的商品图仍加载原图，需要服务端在上传时生成衍生图（后续任务，透明图将改用 WebP 或保留原图）。
