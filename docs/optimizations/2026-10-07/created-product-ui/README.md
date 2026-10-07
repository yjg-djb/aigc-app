# 作品卡片与商品详情优化（2026-10-07）

## 授权与版本

用户明确要求：展示页作品卡片补齐产品名称、店铺名称和价格；点击作品进入市场商品形式的详情页，使用生成后的作品图片；“定制同款”仍以原始商品模板开始定制。

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`
- 分支：`codex/mobile-ux-3-20260919`
- 修改前基线：`311049a3639db272a6b2a8d51d5e1a2250fe6d3b`
- 检查点：`checkpoint/created-product-ui-before-20261007-v1`
- 已验证源码：`4c490e86966d59d86060788972ac9b30c1dbb45a`
- 未构建 IPA/APK/EAS 安装包，未上传构建源码，未发布服务或更新数据库。

## 实现

1. 展示页服装作品卡片与场景作品卡片使用相同的信息区：产品名、店铺名、价格；选择按钮独立保留，点击卡片查看详情。
2. 已保存作品通过现有确认记录、定制商品和报价 API 取得信息。卡片价格为默认规格一件的后台定制单价；进入详情后改变规格或数量会重新报价。异常时保留真实元数据与重试入口，不编造价格。
3. 收藏商品卡片同步补齐公开商品的店铺和价格，继续保留不支持服装试穿商品的可查看状态。
4. 展示页不再在画布内部直接渲染缺失图片参数的简化购买页。作品点击、已选作品入口、搭配浮层和场景作品统一通过 App 的 confirmed-product 路由，读取对应私有作品图。
5. 作品详情使用与市场商品一致的首屏层级、右上角收藏/分享图标和底部店铺/客服/加购/定制同款/立即购买组件。规格和数量收进规格弹层。购买继续使用原来的定制报价、购物车、订单恢复和幂等流程。
6. “定制同款”根据后台购买上下文中的原始 productId 读取公开商品，复用市场商品的创建模板回调；只传原始商品封面，生成后的私有图片不会成为新模板。
7. 详情的分享沿用现有分享面板，客服沿用现有可用性提示；本次没有新增原生分享 SDK，也不会将私有作品自动发布。收藏沿用原商品的收藏能力。
8. 规格弹层在大字体下将缩略图与文字改为上下排布，避免价格断行。报价异常、图片失败和原款信息读取失败仍保留恢复操作。

## 验证结果

- 移动端 TypeScript：通过。
- 完整移动端组件/生命周期回归：93 个文件，1232 项通过。
- 移动端契约测试：941 项通过。
- ESLint：0 错误；2 项已有告警（App 的状态 effect、StudioSceneSources 的辅助函数导出）。
- mobile guardrails：通过；保留已有文件规模和 Alipay 准入告警。App 文件规模检查已人工复核，本次仅复用模板回调并连通作品路由。
- staging build binding：通过（离线验证）。
- git diff --check：通过。

执行的是现有脚本入口，未安装/升级依赖：

```text
node node_modules/typescript/bin/tsc --noEmit -p apps/mobile/tsconfig.json
node node_modules/vitest/vitest.mjs run --config apps/mobile/tests/navigation-lifecycle.config.ts
node --test apps/mobile/scripts/mobile-contracts.test.mjs
node node_modules/eslint/bin/eslint.js <changed files>
node scripts/check-mobile-guardrails.mjs
node scripts/check-mobile-staging-build-binding.mjs
```

回归覆盖：作品元数据及报价绑定、报价失败重试、账户/焦点切换后丢弃迟到响应、原始模板读取、生成主图与原款定制参数分离、购买规格弹层，以及已有订单/购物车不确定回执恢复。首次全套运行发现收藏预览测试缺少新增 hook 的原生边界夹具；补齐后重新执行全套，结果全部通过。

## 界面预览

以下为实际 TSX 组件经本地 DOM 边界渲染的模拟数据预览，不是安装包截图，也不是真机、在线商家价格或真实购买验收。预览使用仓库现有图片。390×844 常规布局及 320×740、2 倍字体均已检查；通过界面点击验证了作品卡片进入详情、规格数量变化，以及“定制同款”传回原款图片。

![作品卡片与商品详情](created-product-overview.jpg)

- [规格弹层](created-product-specifications.jpg)
- [窄屏大字体](created-product-large-text.jpg)
- [单页详情](created-product-detail.jpg)
- [作品卡片](created-product-card.jpg)
- 图片 SHA-256 见 `image-sha256.txt`。

仍需在后续获准构建的 Development Build 中验证实际图片加载、原生手势/弹层、真实商品报价与交易链路。本次不将本地测试等同于真实设备验收。

## 回退

如需撤销，评审后 revert 源码提交 `4c490e86966d59d86060788972ac9b30c1dbb45a`；检查点记录修改前状态。不要 reset/clean，不要清除已有的未跟踪 Python 缓存目录。此次没有数据库/远程状态变更，回退仅针对源码。
