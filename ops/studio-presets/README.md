# 系统模特素材导入（2026-10-08）

此包为已生成的 **2 位成年女模特、2 位成年男模特**建立系统素材记录。用户在 APP 里直接选择，选择不会调用生成或扣积分。3 个场景缩略图与预设描述随客户端交付，生成展示图时使用所选场景描述；缩略图不是保证逐像素复现的背景。

## 服务器操作

1. 上传 `studio-models-20261008-v1.py.gz` 到 `ido-staging-app-01` 的 `/home/ecs-user/`。
2. 整段执行 `01导入系统模特.txt` 一次。
3. 执行 `02查看导入结果.txt`，正常结果为 `studio-models-imported`、`modelCount:4`、`generationCalls:0`、`userCreditCharges:0`。

导入针对当前 publication-materials-20261008-v1 服务，核对运行目录、89 个文件清单、镜像、启动文件挂载和容器身份，并持有现有维护锁。它不检查未支付订单、不停止或切换服务、不更改数据库结构、不调用支付、不构建 APP。最多进行 4 次服务端图片内容审核；图片写入现有私有 OSS，审核通过后才原子发布 4 条模特记录。失败不会假装可选，也不会绕过审核。

若返回 `studio-model-import-unconfirmed` 或 `STUDIO_IMPORT_ALREADY_DISPATCHED`，保存输出交给维护人员检查，不要重复运行或删除 dispatch 记录。无确认的审核请求保留现有持久化记录。撤回素材须走现有审核资产/模特撤销流程；Git 回退不会撤销数据库和 OSS 内容。

## 代码与验证边界

- 预览页中的新素材要在服务器导入成功后才会出现在真实可选列表。
- “上传本人”使用已有 `/api/ai/try-on/person-photos` 创建、二进制上传、审核、状态、图片和撤销接口。24 小时有效，需本人照片使用确认；失去会话即清除内存状态；重试复用请求身份。客户端不保存照片到草稿或日志。
- 同一版本还修改了 `server/candidates/agent-app-resources.ts`：让旧版单作品展示分支也通过本人照片归属/有效期校验的统一 resolver。**此素材导入包不会更新 API 镜像；这条服务器源码修正需纳入后续服务更新。** 当前服装试穿接口原本已有本人照片支持。
- 新客户端源码与图像已完成本地类型、契约、交互和隔离 PostgreSQL 检查。尚未构建新 IPA/APK，未作相册真机验收，不代表已安装 APP 自动更新。
- 原始生成文件、图像摘要和稳定 ID 记录于 `ops/studio-presets/manifest.json`；交付源码提交和压缩包摘要记录于 `handoff.json`。

## 复现本地检查

使用仓库 Node 24 / Python 运行：

```text
node ops/studio-presets/import.mjs --check
node node_modules/vitest/vitest.mjs run ops/studio-presets/import.test.mjs
python -B ops/studio-presets/host_test.py
```
