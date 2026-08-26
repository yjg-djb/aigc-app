# IDO 消费者移动端 P0/P1 本地交互、导航与 Safe Area 收敛

日期：2026-08-25

## 本轮代码范围

- 发现流的点赞、关注、收藏和评论继续由 React 局部状态持有，但页面、评论面板和读屏提示都明确标记为“本地设计预览”；这些动作不会被描述为已同步或已发布。
- 发现流快捷购买改为“进入结算预览”，并明确不会创建真实订单或发起支付。
- 关联商品卡改为“商品详情 / 购买 / 定制”三个兄弟触控区；内容详情创作者卡改为“创作者详情 / 本地关注”两个兄弟触控区，不再依赖事件冒泡阻止嵌套按钮误触。
- Android 系统返回只在存在二级路由时消费并弹出一层；主入口根页面返回 `false`，继续交给系统处理退出语义。push / pop / replace / system-back 已由 typed 纯函数约束，嵌套详情返回保留父级栈；Modal / Sheet 由各自的 `onRequestClose` 优先关闭，创作模板与工具面板也补齐模态读屏边界。
- 主 App 只接受 `fcztcx:///...` 或 `fcztcx://app/...` 的白名单 Deep Link。当前开放五个主入口、公开商品和公开作品；公开资源进入页面后重新读取 typed repository。未知 host/path、查询参数、锚点、凭证、订单与其他受保护路由不会被主业务路由消费，并会显示可见失败提示；OIDC 的 `fcztcx://oauth/callback`（包括认证返回所需的 `code/state` 参数）静默保留给身份平台适配器。
- 连续 1.5 秒内的同一 Deep Link 重放会被去重；去重不改变订单、AI 或其他业务状态。

## Deep Link 合同

| 目标 | 规范路径 | 当前行为 |
| --- | --- | --- |
| 五个主入口 | `/discover`、`/create`、`/studio`、`/market`、`/profile` | 切换入口并清空本地二级栈 |
| 公开商品 | `/product/:id` | 打开真实只读商品详情并重新请求服务端 |
| 公开作品 | `/content/:id` | 打开真实只读作品详情并重新请求服务端 |
| 订单/受保护状态 | `/orders`、`/order/:id` | 正式 Session Provider 已接入；未登录目标经 SecureStore、10 分钟 TTL 与会话绑定保护，验号后直达真实订单列表/详情并重新读取服务端 |
| OIDC 回调 | `fcztcx://oauth/callback` | 保留给身份平台适配器，不由主业务路由消费，也不误报非法链接 |
| 非法或未知链接 | 非白名单 scheme / host / path / 参数 | 安全拒绝并显示可关闭、读屏可播报的失败提示 |

公开资源 ID 只接受 1–128 位 ASCII 字母、数字、下划线和连字符；受保护订单 ID 进一步收紧为 UUID。链接参数不能携带“已支付”“AI 已完成”等客户端真值；受保护 Deep Link 必须登录校验并重新读取服务端权威状态。

## Safe Area 当前边界

主 App 仍使用 React Native 核心 `SafeAreaView`，Android 顶部仍以 `StatusBar.currentHeight` 补偿。此实现只作为当前无新增原生依赖阶段的兼容边界，不构成现代 edge-to-edge、挖孔屏、底部手势区或 Release 真机验收证据。

本轮不把候选 `react-native-safe-area-context` 移入主 App，也不修改原生工程或安装依赖。该包及 `safe-area-insets` 能力卡已在 SDK registry 登记为 `spike-required`；只有隔离 Development/Release 真机证据通过并改为 `approved` 后才能安装。依赖变化必须生成新二进制，不能作为 JS-only OTA 发布。

同样，`@react-navigation/native`、`react-native-screens` 与 `consumer-navigation-runtime` 能力卡已登记为 `spike-required`。当前 typed 内存栈只服务受控预览，不冒充进程恢复、标准焦点生命周期或 Release 导航验收。

## Safe Area 后续落地顺序

1. 在不改主 App 的隔离 Development Build 中验证候选 inset provider 与当前 Expo / React Native / New Architecture / CNG 基线兼容。
2. 覆盖 iOS 刘海/灵动岛、Android 挖孔、手势导航和三键导航；记录 top/bottom inset、状态栏模式、键盘打开/关闭与横竖屏策略。
3. registry 审批后，由根 Provider 提供唯一 inset 来源；页面不得继续各自读取状态栏高度或复制设备常量。
4. 普通页面由根壳拥有顶部 inset；沉浸式内容只让背景延伸到系统栏，标题、搜索和轨道操作仍留在安全区域内。
5. 底部主导航、固定购买/提交栏和 Sheet 操作区消费 bottom inset；滚动内容增加对应 content inset，不能被固定控件或手势条遮挡。
6. 键盘出现时先保持输入焦点可见，再按页面语义关闭键盘、Sheet 或路由；不得把底部 inset 与键盘高度重复相加。
7. 通过 375 / 390 / 430 pt、Android 360–432 dp、100% / 135% / 200% 字体、Reduce Motion、VoiceOver / TalkBack 和 Release 真机矩阵后，才移除当前核心 `SafeAreaView` / `StatusBar.currentHeight` 兼容实现。

## 明确未完成

- 没有新增、升级或批准新的 native-like 依赖；只新增了 `spike-required` 治理卡，主 App 依赖未变化。
- 没有运行 EAS，也没有新增 Build ID、APK 或真机证据。
- 正式 Session Provider、真实只读账号与受保护 Deep Link 恢复已接入；账号写入、订单权威读取/写入、互动和 AI 写链路仍未开放。
- Safe Area 仍是迁移方案，不应标记为生产验收完成。
