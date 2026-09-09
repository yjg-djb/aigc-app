# 安卓第二轮真机反馈修复

对应用户 2026-09-09 15:45–15:46 的七张截图。

- 图1：输入框最小高度 52 → 32，去掉上下多余留白；横向尺寸保持。发送图形 20 → 16，圆形底 32 → 28，按钮仍保留 Android 48 / iOS 44 的触控范围。
- 图2：模板弹层保留“样式参考”标题，去掉重复本地说明及卡片标签。资源仍是本机样式，不伪装为账号作品或店铺商品。
- 图3：商品小卡归入左下角按钮的布局坐标，在按钮右侧向右展开，底边对齐；原生 Animated 仅改变透明度和水平位置，支持减少动态效果、快速开关、点击空白和 Android 返回关闭。大字号可在卡片内滚动。
- 图4/5：移除对普通用户无条件显示的管理形状入口及其“品牌与店铺”误跳。当前移动端账户契约没有可验证的店铺管理权限，不能用登录状态/昵称代替授权；现有 Web 商品管理路由 `/merchant/products` 在当前 staging 站点返回 404。本轮不声称已接通商家管理；有权限账号的入口还需要可用的管理地址及权限契约，或另行实现原生管理页。
- 图2/6/7及其他弹层：主窗口和所有原生 Modal 统一使用 RN-core 兼容安全区域。Android 按实际 StatusBar.currentHeight 留白，Modal 明确绘制到状态栏后由内容边界避让；iOS 由核心 SafeAreaView 处理，页面内不重复嵌套。涵盖全部功能、钱包、消息、模板、作者、评论、分享、属性、人物、照片说明、购物规格、搜索、历史清除和设置。

## 验证

- TypeScript 和 mobile guardrails 通过，未添加或升级依赖。
- 106 项真实 TSX/交互回归通过，包括 Android 24/32/44 状态栏高度、Modal 返回回调、iOS 兼容路径及全量弹层入口检查。
- 892 项既有移动端契约通过。
- 72 组布局检查通过：12 类页面 × 375/390/430 宽 × 普通/双倍字号，双倍字号使用 667 短屏。
- [布局矩阵](layout-matrix.json)及截图是实际 TSX 的 DOM 边界预览，不是 Android 真机或原生动画逐帧证据。
- 最终补充：商品卡挂在展示图的完整父容器内，避免原生触控被 48/44 点小按钮父边界截断；商品交互 2 项及 [6 组边界复核](studio-final-layout.json)再次通过。
- `react-native-safe-area-context` / 全新原生 inset provider 仍未批准。本轮复用原有核心兼容方案，不改 SDK registry、不宣称完整 edge-to-edge 原生能力验收。Android 底部导航模式、键盘与真实回跳仍须新包真机验证。

官方依据：[RN SafeAreaView](https://reactnative.dev/docs/safeareaview)、[Modal statusBarTranslucent](https://reactnative.dev/docs/modal#statusbartranslucent)。
