# B23：iPhone 复核后的页面导航与收起交互

用户本轮标注三项：钱包/全部功能按观看历史的路径进入和返回；创作输入态支持点击上方、页面内下滑退出；关联商品从首页底部组件上滑且保留主导航。

## 修改

- 将钱包、全部功能及其消息入口接入现有 ConsumerRoute 页面栈，使用观看历史相同的详情层与返回处理；不再另开全屏 Modal。保留登录保护、嵌套返回和“我的”当前作品/收藏页签。
- 创作键盘显示时，上方整片预览和空白区域可点击收起。页面内单指明确向下拖动也调用原生 Keyboard.dismiss；不抢普通点击、水平文字选择、轻微滑动及多指手势。收起后由原有键盘状态驱动画布恢复、会话内容及主导航重新显示，草稿不清空。工具弹层及独立工作区不启用这组手势。
- 关联商品面板改为 PublicDiscoverScreen 内的绝对定位覆盖层，由首页统一管理，不再放入每个列表项的全屏 Modal。覆盖层测量实际内容高度，在主导航上方裁切，只动画面板自身；背景不增加遮罩或阴影。支持半屏/展开、关闭、Android 返回、快速重开、尺寸变化与减少动态效果。
- 主导航保持可见且可点击；关联商品显示期间暂停背景分页，屏蔽背景内容的无障碍焦点，不屏蔽主导航。

## 验证

- `node apps/mobile/node_modules/typescript/bin/tsc --noEmit -p apps/mobile/tsconfig.json`：通过。
- `node scripts/check-mobile-guardrails.mjs`：通过。
- `node scripts/check-mobile-staging-build-binding.mjs`：通过；离线配置核对，不代表服务部署。
- Vitest 配置 `apps/mobile/tests/navigation-lifecycle.config.ts`：7 个相关文件共 52 项通过，覆盖 navigation-session、login-navigation、consumer-destinations、create-keyboard-dismiss、create-preview-layout、related-products-motion、content-subpages-presentation。
- 初次运行的两个测试环境问题（通知模块加载原生运行时、键盘 mock 初始化顺序）已修正后重跑通过；未修改产品检查或跳过测试。
- 本地 DOM 适配预览：创作、关联商品、钱包、全部功能，覆盖 375×667、390×844、430×932、390×844 双倍字号、844×390 横屏，共 20 个场景无错误。核对了输入框上方点击区、收起后草稿和比例恢复、关联商品半屏/展开边界、主导航实际点击、标题安全区与横向溢出。
- 预览使用明确的本地服务数据夹具及键盘占位，不是 iPhone 原生键盘/动画帧或服务全流程验收。原生 PanResponder 的方向判定和事件结果由交互测试覆盖；最终手感留待下次用户要求构建后的真机复核。
- 本地预览脚本和截图：`.tmp/b23-ui/`；检查结果见同目录 B23-ui-layout-verification.json。

## 发布状态

本轮仅源码和本地检查，没有上传 EAS、生成 APK/IPA 或消耗构建额度。已安装的 0.1.0(3) 不会自动获得这批修改。保留此前 B22 合并的登录开发状态，未改鉴权服务或宣称 AI/登录全流程通过。
