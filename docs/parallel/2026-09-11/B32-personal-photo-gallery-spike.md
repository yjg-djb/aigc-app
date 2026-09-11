# 本人照片：相册 adapter 与独立验收方案

状态：候选方案；未安装 SDK、未修改 Expo 配置、未构建；`camera-gallery-upload` 仍为 `spike-required`。本文件不授权构建。

## 当前可用边界

- 主 APP 的 `src/platform/media/personalPhotoGallery.ts` 提供类型与明确的 `registry-not-approved` 返回。当前 0.1.0(5) 没有原生相册模块，不能把本地图、上传回调或系统模特冒充本人照片成功。
- 页面只能从已有“选择照片”动作调用 adapter，先检查已有隐私同意与当前账户。选择、取消、拒绝、格式/体积错误通过原有隐私面板处理；不新增入口或布局。
- 本地 URI、照片字节、EXIF 和完整相册信息不得进入路由、草稿、日志、埋点、AsyncStorage。gallery selection 不是服务端可用模特 ID。

## 独立 spike 的最小实现

在独立 `spikes/personal-photo-gallery` 工程验证，不向主 APP 添加依赖。采用与 Expo 57 基线一致的 image picker 候选；精确版本和传递依赖在该工程记录，完成证据后再申请 registry 审核。

1. 原生 driver 仅调用系统单图选择器，参数限定 images、单选、不裁剪、不索取 Base64/EXIF，不加入相机、麦克风或视频功能。系统选择器返回后再次执行账户/视图有效性检查。
2. 处理取消与拒绝；仅接受实际可读的设备本地资源。不要凭文件后缀推断格式或用缺失的 MIME/体积字段伪造有效结果。读取实际字节后验 JPEG/PNG/WebP，16–7,000,000 字节；超限或 HEIC/AVIF 明确失败。若要转码，再单独审查转码/文件读取依赖与性能，不能静默增加主 APP SDK。
3. 对最终上传字节计算 SHA-256；摘要、长度和类型必须与上传内容一致。原生文件读取和哈希均留在 platform 层。现有 API 上传为鉴权同源二进制端点；与 registry 的“signed direct upload”策略差异需在媒体能力审核中记录，不能自行改成第三方存储直传。
4. 现有 typed personalPhotos client 执行 begin → upload → complete；未知回执使用同一照片 ID 查询 status，不重复创建。只有服务端 `available` 才可作为本人照片；reviewing/review_unknown/rejected/publishing 不得显示成功。撤销、过期、退出与换号清掉内存引用，并按服务端 revoke/status 完成清理。
5. 系统相册打开造成的短暂失焦与真正换号/退出必须分别验证；迟到结果只能被原账户接收。取消和后台回收不改变已选服装，不产生生成任务。

## 需要补齐的证据

| 场景 | 必须记录的结果 |
| --- | --- |
| iOS / Android 真机 Development + 签名 Release | New Architecture 下选择器打开/返回，应用无崩溃；精确 OS、设备、依赖、构建 hash |
| 首次授权、限制授权、拒绝、不再询问、取消 | 只在主动选择时触发所需系统权限；不提前读整个相册；错误可恢复 |
| 大图、缺少 MIME、HEIC、损坏图、旋转元数据 | 实际字节校验与方向正确；没有裁切掉人物头脚；没有无声格式替换 |
| 上传超时、断网、重启、换号、撤销 | 同 ID 查询/恢复、过期处理、无重复上传计费/生成、无跨账户照片 |
| 50 次打开/关闭与大图上传 | 峰值内存、释放、临时文件清理；日志、备份、草稿和路由无照片内容 |
| 从原人物选择器到同模特多件服装 | 原 UI 的前后截图对照；任务采用服务端可用 person ID；结果原画框完整显示 |

所有安装包（包括 spike 包、失败后的新构建）在执行前单独取得用户允许。通过后才更新 SDK registry、接入主 APP adapter、生成新的已授权二进制；不能使用 JS OTA 给旧包补原生能力。

## 核对过的官方依据

2026-09-11 核对 [Expo 57 ImagePicker 文档](https://docs.expo.dev/versions/v57.0.0/sdk/imagepicker/)：支持系统图片选择、取消结果与可选资源字段；config plugin 的权限配置需要新二进制，默认 Android 音频权限可关闭。文档能说明候选 API，不能代替本项目真机证据。
