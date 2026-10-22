# 第11轮历史设计快照格式依据

本记录仅支持“从已保存命令提取工艺输入”的兼容检查，不证明具体数据库记录的创建年代、来源授权或引用完整性。线上最新回执的21条 unknown 均先停在 snapshot 必填字段检查：21条缺 `referenceMaterialIds`，其中9条也缺 `referenceCatalog`；不能据此声称之后的全部检查已经通过。

## 固定 Git 写入证据

以下均读取 `server/storage/postgres/designer-session-repository.ts` 的已提交 blob，未读取工作区版本。`source-evidence/manifest.json` 保存完整 commit、Git blob ID、字节数、SHA-256及精确写入行；同目录 `.ts` 是原始 blob。

|格式|固定提交|字节数|SHA-256|写入行|
|---|---|---:|---|---:|
|4字段|`579b7bbadc733c5f7602111e58d57b3f843f8ea9`|18149|`8ad28b78a657c56e49490530f97db94c0a7bd6542c549e8476f227d03a2dfc92`|182|
|5字段|`3a521f3a49aec76f208cc9a3505dc152221c37f2`|25033|`85c6c78cff083003cf0e7b27d5ffe62c1e2fccfbc2a73d628ae96639ac7e9fed`|251|
|6字段|`ed324e6d6ce15d7b6bf6e0983278e0a9b42d8805`|27123|`0ed73a0aba8914537beca1cc791a5bea5657df76da84cc8e5e6c8f649601a99c`|273|

三种准确根字段集合分别为：

- `{template, attributes, design, command}`。
- 上述4字段加 `referenceCatalog`。2026-09-24的 `3a521f3...` 新增该字段，其父提交为上述4字段证据。
- 上述5字段加 `referenceMaterialIds`。2026-10-07的 `ed324e6...` 新增该字段。

候选提交 `631f201c90eafcd9560931a756e0b5f4a7f4556c` 仍写入6字段；对应源码29758字节，SHA-256 `907b4622698f0bc8bd748b2f7cc96b2e0f3fa15382819408dff919c939c2698f`，写入行295。

## 读取规则及限制

同一候选提交的 `server/storage/postgres/designer-reference-repository.ts` 为5714字节，SHA-256 `7b8c364e6ddec7ad49f65c5d6b0baad0b10df71096fe74686cff0f5f625c9534`。

- 第14–16行通过 `materialIds(row?.ids??[])` 读取素材ID；历史记录缺字段时按空素材集合处理。
- 第26–45行读取 `referenceCatalog`；对存在商品且无先前设计任务的生成，缺少捕获的目录引用会触发 `REFERENCE_UNAVAILABLE`。因此不能把“允许历史快照根格式”解释为目录引用有效。
- 原 `compatibility-composition-paths.py` 的 `designer()` 仅对引用字段作外层类型检查，然后由 `command.input` 经 `wrapped()`、`production()` 提取可执行 composition；引用字段不参与该工艺提取。后续新旧schema及渲染工艺检查仍有独立责任。

## 最小修复与验证边界

仅识别上述3种精确根字段集合。4个核心字段保持必需；未知额外字段、仅有素材ID却没有目录字段的未经历史证实组合仍拒绝。引用字段存在时保留原类型检查，缺字段时不写默认值、不改命令、不修改数据库。已有命令结构、agent绑定及全部后续工艺检查继续执行。

验证三种格式均可完整提取同一合法命令；缺核心字段、额外字段、错误引用类型、错误命令仍阻断；输入对象与摘要不变。历史记录也可能得到“没有composition输入”的 absent，而非 compatible，不能预告21条一定变为兼容。`referenceIntegrityVerified`、完整兼容范围、正式预检和上线就绪均保持未验证状态。
